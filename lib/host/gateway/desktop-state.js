import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
export const desktopBackendFile = 'desktop-backend.json';
export const desktopListenerFile = 'desktop-listener.json';
export const desktopTransitionFile = 'desktop-transition.json';
export async function storeDesktop(directory, file, data) {
    const path = join(directory, file);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temp = path + '.' + randomUUID();
    try {
        await writeFile(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
        await rename(temp, path);
    }
    finally {
        await rm(temp, { force: true });
    }
}
export async function readDesktop(directory, file) {
    try {
        return JSON.parse(await readFile(join(directory, file), 'utf8'));
    }
    catch (error) {
        if (error.code !== 'ENOENT')
            throw error;
    }
}
export function pidAlive(pid) {
    if (!Number.isSafeInteger(pid) || pid < 2)
        return false;
    try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    }
}
