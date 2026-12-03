import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
export async function stageDesktopRestart(target, trace) {
    const helper = spawn(target.executable, [fileURLToPath(new URL('./force-desktop-helper.js', import.meta.url))], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, detached: true, windowsHide: true, shell: false,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    await new Promise((resolve, reject) => {
        const failed = (error) => { clearTimeout(timeout); reject(error); };
        const timeout = setTimeout(() => {
            helper.kill();
            failed(new Error('Desktop helper did not validate the application'));
        }, 6000);
        helper.once('error', failed);
        helper.once('exit', () => failed(new Error('Desktop helper exited during preflight')));
        helper.once('message', (message) => {
            clearTimeout(timeout);
            if (message === 'ready')
                resolve();
            else {
                if (helper.connected)
                    helper.disconnect();
                failed(new Error('Desktop installation did not match its Host'));
            }
        });
        helper.send({ appPid: target.appPid, hostPid: target.hostPid, trace }, error => { if (error)
            failed(error); });
    });
    return () => {
        if (!helper.connected)
            return;
        helper.send('force', error => { if (error && helper.connected)
            helper.disconnect(); });
        helper.unref();
    };
}
