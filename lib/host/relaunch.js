import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const shutdownEvent = 'SIGTERM';
export function webMode(env, supported) {
    if (!supported)
        return null;
    const mode = env.DSH_ACCESS_GATEWAY_MODE;
    if (mode === 'supervised')
        return 'supervised';
    if (mode !== undefined && mode !== 'foreground')
        return null;
    // Do not start a second host when the service manager already owns the process.
    if (env.INVOCATION_ID || env.JOURNAL_STREAM || env.LAUNCH_JOBKEY_LABEL ||
        env.PM2_HOME || env.WINSW_EXECUTABLE || env.NSSM_SERVICE_NAME ||
        env.DOTNET_RUNNING_IN_CONTAINER || env.container || process.pid === 1)
        return null;
    return 'foreground';
}
export function canSignal() {
    return process.listenerCount(shutdownEvent) > 0;
}
export function scheduleGracefulExit() {
    setTimeout(() => {
        // Windows cannot send a POSIX SIGTERM to another process gracefully.
        // Invoke the shutdown handler DSH already installed in this process.
        if (canSignal())
            process.emit(shutdownEvent);
    }, 250);
}
export async function stageWebRestart(mode, trace) {
    if (mode === 'supervised')
        return;
    const helper = spawn(process.execPath, [fileURLToPath(new URL("./wait-and-launch.js", import.meta.url))], {
        detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    await new Promise((resolve, reject) => {
        const end = (error) => {
            clearTimeout(timeout);
            if (error) {
                helper.kill();
                reject(error);
            }
            else {
                helper.disconnect();
                helper.unref();
                resolve();
            }
        };
        const timeout = setTimeout(() => end(new Error('Restart launcher did not become ready')), 4000);
        helper.once('error', end);
        helper.once('exit', () => end(new Error('Restart launcher stopped')));
        helper.once('message', message => {
            if (message === 'ready')
                end();
            else
                end(new Error('Restart launcher rejected the process configuration'));
        });
        helper.send({ pid: process.pid, argv: [...process.execArgv, ...process.argv.slice(1)], cwd: process.cwd(), trace });
    });
}
