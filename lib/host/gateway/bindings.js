import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const random = () => randomBytes(32).toString('base64url');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const valid = (value) => /^[A-Za-z0-9_-]{43}$/.test(value);
const idPattern = /^[a-z0-9](?:[a-z0-9_.:-]{0,127})$/i;
export function validSessionId(value) {
    return typeof value === 'string' && idPattern.test(value);
}
function missing(error) { return error.code === 'ENOENT'; }
async function readJson(path) {
    try {
        return JSON.parse(await readFile(path, 'utf8'));
    }
    catch (error) {
        if (!missing(error))
            throw error;
    }
}
function label(raw, limit) { return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit); }
export class DeviceBindings {
    directory;
    now;
    constructor(directory, now = Date.now) {
        this.directory = directory;
        this.now = now;
    }
    #invites() { return join(this.directory, 'invites'); }
    #devices() { return join(this.directory, 'devices'); }
    async #paths() {
        for (const dir of [this.#invites(), this.#devices()])
            await mkdir(dir, { recursive: true, mode: 0o700 });
    }
    async issue(session) {
        if (!validSessionId(session.id))
            throw new Error('invalid-session');
        await this.#paths();
        const now = this.now();
        const rows = (await readdir(this.#invites())).filter(file => /^[a-f0-9]{64}\.json$/.test(file));
        let open = 0;
        for (const file of rows) {
            const path = join(this.#invites(), file);
            const invite = await readJson(path);
            if (invite && invite.expiresAt > now)
                open++;
            else
                await rm(path, { force: true });
        }
        if (open >= 12)
            throw new Error('too-many-pending-invitations');
        const invitation = random(), expiresAt = now + 5 * 60_000;
        await writeFile(join(this.#invites(), digest(invitation) + '.json'), JSON.stringify({ session: { id: session.id, title: label(session.title, 120) }, expiresAt }), { mode: 0o600, flag: 'wx' });
        return { invitation, expiresAt };
    }
    async redeem(invitation, name) {
        if (!valid(invitation))
            return;
        await this.#paths();
        const file = join(this.#invites(), digest(invitation) + '.json');
        const claimed = join(this.#invites(), '.' + randomUUID());
        try {
            await rename(file, claimed);
        }
        catch (error) {
            if (missing(error))
                return;
            throw error;
        }
        try {
            const value = await readJson(claimed), now = this.now();
            if (!value || value.expiresAt <= now)
                return;
            const token = random();
            const device = {
                id: randomUUID(), name: label(name, 80) || 'Mobile', session: value.session,
                pairedAt: now, expiresAt: now + 30 * 24 * 60 * 60_000,
            };
            const key = digest(token);
            await writeFile(join(this.#devices(), key + '.json'), JSON.stringify({ ...device, key }), { mode: 0o600, flag: 'wx' });
            return { device, token };
        }
        finally {
            await rm(claimed, { force: true });
        }
    }
    async admit(token) {
        if (!token || !valid(token))
            return;
        const saved = await readJson(join(this.#devices(), digest(token) + '.json'));
        if (!saved || saved.expiresAt <= this.now())
            return;
        const { key: _, ...device } = saved;
        return device;
    }
    async list() {
        return (await this.#list()).map(({ key: _, ...device }) => device);
    }
    async revoke(id) {
        const row = (await this.#list()).find(item => item.id === id);
        if (row)
            await rm(join(this.#devices(), row.key + '.json'), { force: true });
    }
    async #list() {
        await this.#paths();
        const now = this.now(), ret = [];
        for (const file of (await readdir(this.#devices())).filter(file => /^[a-f0-9]{64}\.json$/.test(file))) {
            const path = join(this.#devices(), file), data = await readJson(path);
            if (data?.key + '.json' !== file)
                continue;
            if (data && data.expiresAt > now)
                ret.push(data);
            else
                await rm(path, { force: true });
        }
        return ret.sort((a, b) => b.pairedAt - a.pairedAt);
    }
}
