import { readTrace } from './gateway/listener-state.js';
import { captureRestart, launchFailed } from './gateway/restart-output.js';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { desktopExecutable, desktopSnapshot, matchDesktop, sameIdentity, desktopLaunchEnvironment, desktopLaunchDirectory } from './desktop-processes.js';
function targetFrom(input) {
    if (typeof input !== 'object' || input === null || !('hostPid' in input) || !('appPid' in input))
        return null;
    const { hostPid, appPid } = input;
    if (typeof hostPid !== 'number' || typeof appPid !== 'number' || !Number.isSafeInteger(hostPid) || !Number.isSafeInteger(appPid) ||
        hostPid !== process.ppid || appPid <= 1 || appPid === hostPid)
        return null;
    const { platform, execPath: executable } = process;
    if ((platform !== 'win32' && platform !== 'darwin') || !desktopExecutable(platform, executable))
        return null;
    return { appPid, hostPid, platform, executable };
}
function killOwned(pid) {
    try {
        process.kill(pid, 'SIGKILL');
    }
    catch (error) {
        if (error.code !== 'ESRCH')
            throw error;
    }
}
function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        if (error.code === 'ESRCH')
            return false;
        throw error;
    }
}
async function forceAndStart(target, plan, trace) {
    const latest = matchDesktop(target, await desktopSnapshot(target), process.env);
    if (!latest || !sameIdentity(target.platform, plan.app, latest.app) || !sameIdentity(target.platform, plan.host, latest.host))
        return;
    // End only these two identified processes. An OS tree-kill would include this helper.
    killOwned(plan.app.pid);
    killOwned(plan.host.pid);
    const deadline = Date.now() + 12000;
    while (alive(plan.app.pid) || alive(plan.host.pid)) {
        if (Date.now() >= deadline) {
            await launchFailed(trace, 'The previous DSH process did not stop.');
            return;
        }
        await delay(100);
    }
    const next = spawn(target.executable, plan.argv, {
        cwd: desktopLaunchDirectory(target.executable), env: desktopLaunchEnvironment(process.env),
        detached: true, windowsHide: false, stdio: trace ? ['ignore', 'pipe', 'pipe'] : 'ignore', shell: false,
    });
    captureRestart(next, trace);
    next.once('spawn', () => next.unref());
    next.once('error', () => { process.exitCode = 1; });
}
if (process.send)
    process.once('message', (input) => {
        void (async () => {
            const target = targetFrom(input);
            if (!target) {
                process.send?.('rejected');
                return;
            }
            const plan = matchDesktop(target, await desktopSnapshot(target), process.env);
            if (!plan) {
                process.send?.('rejected');
                return;
            }
            const expiry = setTimeout(() => { if (process.connected)
                process.disconnect?.(); }, 5000);
            process.once('message', (signal) => {
                clearTimeout(expiry);
                if (signal !== 'force')
                    return;
                if (process.connected)
                    process.disconnect?.();
                const trace = input && typeof input === 'object' && 'trace' in input ? readTrace(input.trace) : undefined;
                void forceAndStart(target, plan, trace).catch(async () => {
                    process.exitCode = 1;
                    await launchFailed(trace, 'DSH could not be restarted.').catch(() => { });
                });
            });
            process.send?.('ready');
        })().catch(() => { if (process.connected)
            process.send?.('rejected'); });
    });
