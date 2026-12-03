import { execFile } from 'node:child_process';
import { dirname, isAbsolute, resolve, win32 } from 'node:path';
import { promisify } from 'node:util';
const run = promisify(execFile);
const samePath = (os, a, b) => os === 'win32' ? win32.normalize(a).toLowerCase() === win32.normalize(b).toLowerCase() : a === b;
export function desktopExecutable(os, executable) {
    if (os === 'win32')
        return win32.isAbsolute(executable) && /^deepseek harness\.exe$/i.test(win32.basename(executable));
    return isAbsolute(executable) && /\/DeepSeek Harness\.app\/Contents\/MacOS\/DeepSeek Harness$/.test(executable);
}
export function looksLikeDesktopHost() {
    return process.env.ELECTRON_RUN_AS_NODE === '1' || process.versions.electron !== undefined;
}
export function ownDesktop() {
    const { platform, execPath: executable, pid: hostPid, ppid: appPid } = process;
    return (platform === 'win32' || platform === 'darwin') && looksLikeDesktopHost() &&
        desktopExecutable(platform, executable) && /[\\/]dsh-desktop-host[\\/]lib[\\/]index\.js$/i.test(process.argv[1] ?? '') &&
        appPid > 1 ? { platform, appPid, hostPid, executable } : null;
}
export async function desktopSnapshot(target) {
    const { platform, appPid, hostPid, executable } = target;
    if (![appPid, hostPid].every(x => Number.isSafeInteger(x) && x > 1))
        return [];
    if (platform === 'win32') {
        const exe = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        const filter = "ProcessId = " + appPid + " OR ProcessId = " + hostPid;
        const query = "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " +
            "$rows=@(Get-CimInstance Win32_Process -Filter '" + filter + "' | ForEach-Object {" +
            "[pscustomobject]@{ProcessId=$_.ProcessId;ParentProcessId=$_.ParentProcessId;Creation=$_.CreationDate.ToString('o');Path=$_.ExecutablePath;Command=$_.CommandLine}}); " +
            "ConvertTo-Json -InputObject $rows -Compress";
        const { stdout } = await run(exe, ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true, timeout: 3500 });
        const rows = JSON.parse(stdout.trim());
        return rows.filter(row => row.Path && row.Command).map(row => ({
            pid: row.ProcessId, parent: row.ParentProcessId, start: row.Creation, image: row.Path, command: row.Command,
        }));
    }
    let stdout;
    try {
        const result = await run('/bin/ps', ['-ww', '-p', appPid + ',' + hostPid, '-o', 'pid=', '-o', 'ppid=', '-o', 'lstart=', '-o', 'command='], { env: { ...process.env, LC_ALL: 'C' }, timeout: 2500 });
        stdout = result.stdout;
    }
    catch (error) {
        if (error.code === 1)
            return [];
        throw error;
    }
    return stdout.split('\n').flatMap(line => {
        const match = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+\d\d:\d\d:\d\d\s+\d{4})\s+(.*)$/.exec(line);
        if (!match)
            return [];
        const command = match[4];
        const image = command === executable || command.startsWith(executable + ' ') ? executable : '';
        return [{ pid: Number(match[1]), parent: Number(match[2]), start: match[3], image, command }];
    });
}
/** Keep only the instance-selecting flags, never shell fragments or credentials. */
export function desktopArgs(command, env, platform = 'darwin') {
    const argv = [];
    // Win32 may quote an entire argv element rather than only its value.
    const flag = /(?:^|\s)(?:"--user-data-dir=([^"]+)"|--user-data-dir="([^"]+)"|--user-data-dir=([^\s"]+))(?=\s|$)/.exec(command);
    const userData = env.DSH_DESKTOP_USER_DATA_DIR || flag?.[1] || flag?.[2] || flag?.[3];
    if (userData && (isAbsolute(userData) || win32.isAbsolute(userData)))
        argv.push('--user-data-dir=' + userData);
    const devtools = /(?:^|\s)"?--remote-debugging-port="?(\d{1,5})"?(?=\s|$)/.exec(command)?.[1];
    if (devtools && (Number(devtools) > 0 || platform === 'win32') && Number(devtools) <= 65535) {
        argv.push('--remote-debugging-port=' + devtools, '--remote-debugging-address=127.0.0.1');
    }
    return argv;
}
export function matchDesktop(target, rows, env) {
    if (!desktopExecutable(target.platform, target.executable))
        return null;
    const app = rows.find(row => row.pid === target.appPid);
    const host = rows.find(row => row.pid === target.hostPid);
    if (!app || !host || app.pid === host.pid || host.parent !== app.pid || !app.start || !host.start ||
        !samePath(target.platform, app.image, target.executable) || !samePath(target.platform, host.image, target.executable) ||
        /(?:^|\s)--type=/.test(app.command) || /[\\/]dsh-desktop-host[\\/]lib[\\/]index\.js(?:["\s]|$)/i.test(app.command) ||
        !/[\\/]dsh-desktop-host[\\/]lib[\\/]index\.js(?:["\s]|$)/i.test(host.command))
        return null;
    return { app, host, argv: desktopArgs(app.command, env, target.platform) };
}
export function sameIdentity(os, a, b) {
    return a.pid === b.pid && a.start === b.start && samePath(os, a.image, b.image);
}
export function desktopLaunchEnvironment(env) {
    const next = { ...env };
    for (const key of Object.keys(next)) {
        if (['ELECTRON_RUN_AS_NODE', 'NODE_CHANNEL_FD', 'NODE_CHANNEL_SERIALIZATION_MODE', 'DSH_DESKTOP_NODE_EXECUTABLE'].includes(key.toUpperCase()))
            delete next[key];
    }
    return next;
}
export function desktopLaunchDirectory(executable) {
    return process.platform === 'win32' ? win32.dirname(executable) : resolve(dirname(executable), '..');
}
