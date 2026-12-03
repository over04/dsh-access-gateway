import { readTrace } from './gateway/listener-state.js';
import { captureRestart, launchFailed } from './gateway/restart-output.js';
import { spawn } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
function isLaunch(input) {
    if (typeof input !== 'object' || input === null)
        return false;
    const value = input;
    return typeof value.pid === 'number' && value.pid === process.ppid &&
        typeof value.cwd === 'string' && isAbsolute(value.cwd) &&
        Array.isArray(value.argv) && value.argv.length > 0 && value.argv.every(arg => typeof arg === 'string');
}
async function launch(request) {
    const trace = readTrace(request.trace);
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
        try {
            process.kill(request.pid, 0);
        }
        catch (error) {
            if (error.code !== 'ESRCH')
                return;
            const child = spawn(process.execPath, request.argv, {
                cwd: request.cwd, detached: true, windowsHide: true, stdio: trace ? ['ignore', 'pipe', 'pipe'] : 'ignore', shell: false,
            });
            captureRestart(child, trace);
            child.once('error', () => { process.exitCode = 1; });
            child.once('spawn', () => child.unref());
            return;
        }
        await delay(125);
    }
    await launchFailed(trace, 'The previous DSH process did not stop.');
}
if (process.send)
    process.once('message', (message) => {
        if (!isLaunch(message)) {
            process.send?.('rejected');
            return;
        }
        process.send?.('ready');
        void launch(message).catch(async () => {
            process.exitCode = 1;
            await launchFailed(readTrace(message.trace), 'DSH could not be restarted.').catch(() => { });
        });
    });
