import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { dirname } from 'node:path';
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
function parseAddresses(raw) {
    if (!Array.isArray(raw) || raw.length > 32)
        throw new UnusableSettings('invalid-settings');
    const allowed = new Set();
    for (const value of raw) {
        if (typeof value !== 'string')
            throw new UnusableSettings('invalid-host');
        const input = value.trim();
        const host = canonicalHost(input);
        const addr = host ? (isIP(host) === 6 ? '[' + host + ']' : host) : canonicalAuthority(input)?.authority;
        if (!addr)
            throw new UnusableSettings('invalid-host');
        allowed.add(addr);
    }
    return [...allowed];
}
export function parsePreferences(value) {
    const data = object(value);
    if (!data || typeof data.sharing !== 'boolean' || typeof data.port !== 'number' ||
        !Number.isInteger(data.port) || data.port < 1024 || data.port > 65535) {
        throw new UnusableSettings('invalid-settings');
    }
    return { sharing: data.sharing, port: data.port, allowedHosts: parseAddresses(data.allowedHosts) };
}
export function permitsHost(rawAuthority, prefs, defaultPort) {
    if (!rawAuthority || !prefs.sharing)
        return false;
    const target = canonicalAuthority(rawAuthority);
    if (!target)
        return false;
    const address = isIP(target.hostname) === 6 ? '[' + target.hostname + ']' : target.hostname;
    return prefs.allowedHosts.some(rule => {
        const allowed = canonicalAuthority(rule);
        return allowed?.hostname === target.hostname && (allowed.authority === address ||
            allowed.authority === target.authority ||
            target.authority === address && defaultPort !== undefined && allowed.authority === address + ':' + defaultPort);
    });
}
export class SettingsStore {
    filename;
    #writing = Promise.resolve();
    constructor(filename) {
        this.filename = filename;
    }
    async #raw() {
        let raw;
        try {
            raw = await readFile(this.filename, 'utf8');
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return;
            throw error;
        }
        const row = object(JSON.parse(raw));
        if (!row || typeof row.revision !== 'number' || !Number.isSafeInteger(row.revision) || row.revision < 1) {
            throw new UnusableSettings('invalid-saved-settings');
        }
        return row;
    }
    async load() {
        const row = await this.#raw();
        if (!row)
            return { revision: 0, preferences: { ...defaultPreferences, allowedHosts: [] } };
        return { revision: Number(row.revision), preferences: parsePreferences(row.preferences) };
    }
    #queue(action) {
        const task = this.#writing.then(action);
        this.#writing = task.then(() => { }, () => { });
        return task;
    }
    async #persist(result) {
        await mkdir(dirname(this.filename), { recursive: true, mode: 0o700 });
        const temp = this.filename + '.' + randomUUID();
        try {
            await writeFile(temp, JSON.stringify(result) + '\n', { mode: 0o600, flag: 'wx' });
            await rename(temp, this.filename);
        }
        finally {
            await rm(temp, { force: true });
        }
    }
    save(previous, value) {
        return this.#queue(async () => {
            const preferences = parsePreferences(value);
            const current = await this.load();
            if (previous !== current.revision)
                throw new SettingsConflict('settings-conflict');
            const result = { revision: current.revision + 1, preferences };
            await this.#persist(result);
            return result;
        });
    }
}
