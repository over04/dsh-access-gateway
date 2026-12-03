import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { dirname, isAbsolute } from 'node:path';
import { domainToASCII } from 'node:url';
import { defaultPreferences } from '../../shared/gateway-config.js';
export class SettingsConflict extends Error {
}
export class UnusableSettings extends Error {
}
const object = (value) => typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;
/** Host allowlist entries are exact DNS names or IP literals, not URLs,
 * CIDRs, suffix patterns, rewritten proxy headers or client source IPs. */
export function canonicalHost(input) {
    let text = input.trim().toLowerCase();
    if (!text || text.length > 253 || /[\s/*@?#\\%]/.test(text))
        return;
    if (text.startsWith('[') && text.endsWith(']'))
        text = text.slice(1, -1);
    if (isIP(text) === 6)
        return new URL('http://[' + text + ']').hostname.slice(1, -1);
    if (isIP(text) === 4)
        return text;
    if (text.includes(':') || /^\d[.\d]*$/.test(text))
        return;
    const ascii = domainToASCII(text.replace(/\.$/, ''));
    const labels = ascii.split('.');
    if (!ascii || ascii.length > 253 || isIP(ascii) ||
        !labels.every(x => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x)))
        return;
    return ascii;
}
export function canonicalAuthority(raw) {
    if (!raw || /[\s/@?#\\%,]/.test(raw))
        return;
    const match = /^(\[[^\]]+\]|[^:]+)(?::([0-9]{1,5}))?$/.exec(raw);
    if (!match?.[1])
        return;
    const hostname = canonicalHost(match[1]);
    if (!hostname)
        return;
    const port = match[2] === undefined ? undefined : Number(match[2]);
    if (port !== undefined && (port < 1 || port > 65535))
        return;
    const address = isIP(hostname) === 6 ? '[' + hostname + ']' : hostname;
    return { hostname, authority: address + (port === undefined ? '' : ':' + port) };
}
export function parsePreferences(value) {
    const data = object(value);
    if (!data || typeof data.sharing !== 'boolean' || !Array.isArray(data.allowedHosts) ||
        data.allowedHosts.length > 32 || typeof data.desktopPort !== 'number' ||
        !Number.isInteger(data.desktopPort) || data.desktopPort < 1024 || data.desktopPort > 65535 ||
        typeof data.bindAddress !== 'string' || !isIP(data.bindAddress) ||
        ['0.0.0.0', '::'].includes(data.bindAddress) || data.bindAddress.includes('%')) {
        throw new UnusableSettings('invalid-settings');
    }
    const allowed = new Set();
    for (const item of data.allowedHosts) {
        const host = typeof item === 'string' ? canonicalHost(item) : undefined;
        if (!host)
            throw new UnusableSettings('invalid-host');
        allowed.add(host);
    }
    if (data.sharing && allowed.size === 0)
        throw new UnusableSettings('missing-allowed-host');
    const cert = data.tlsCertificate, key = data.tlsKey;
    const noCert = cert === undefined || cert === '';
    const noKey = key === undefined || key === '';
    if (noCert !== noKey || (!noCert && (typeof cert !== 'string' || typeof key !== 'string' ||
        !isAbsolute(cert) || !isAbsolute(key) || cert.length > 1000 || key.length > 1000))) {
        throw new UnusableSettings('invalid-tls-paths');
    }
    return { sharing: data.sharing, desktopPort: data.desktopPort, bindAddress: data.bindAddress, allowedHosts: [...allowed],
        ...(typeof cert === 'string' && typeof key === 'string' && cert && key ? { tlsCertificate: cert, tlsKey: key } : {}) };
}
export function permitsHost(rawAuthority, prefs) {
    if (!prefs.sharing || !rawAuthority)
        return false;
    const authority = canonicalAuthority(rawAuthority);
    return authority !== undefined && prefs.allowedHosts.includes(authority.hostname);
}
export class SettingsStore {
    filename;
    #writing = Promise.resolve();
    constructor(filename) {
        this.filename = filename;
    }
    async load() {
        let raw;
        try {
            raw = await readFile(this.filename, 'utf8');
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return {
                    revision: 0, preferences: { ...defaultPreferences, allowedHosts: [] },
                };
            throw error;
        }
        const row = object(JSON.parse(raw));
        if (!row || typeof row.revision !== 'number' || !Number.isSafeInteger(row.revision) || row.revision < 1) {
            throw new UnusableSettings('invalid-saved-settings');
        }
        return { revision: row.revision, preferences: parsePreferences(row.preferences) };
    }
    save(previous, value) {
        const task = this.#writing.then(async () => {
            const preferences = parsePreferences(value);
            const current = await this.load();
            if (previous !== current.revision)
                throw new SettingsConflict('settings-conflict');
            const result = { revision: current.revision + 1, preferences };
            await mkdir(dirname(this.filename), { recursive: true, mode: 0o700 });
            const temp = this.filename + '.' + randomUUID();
            try {
                await writeFile(temp, JSON.stringify(result) + '\n', { mode: 0o600, flag: 'wx' });
                await rename(temp, this.filename);
            }
            finally {
                await rm(temp, { force: true });
            }
            return result;
        });
        this.#writing = task.then(() => { }, () => { });
        return task;
    }
}
