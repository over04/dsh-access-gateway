import { createInterface } from 'node:readline';
import { outputFile, readListener, storeListener, transitionFile } from './listener-state.js';
function clean(raw) {
    return raw
        .replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|$))/g, '')
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
        .replace(/\b(?:devtools|wss?):\/\/\S+/gi, '[address hidden]')
        .replace(/((?:[?&](?:token|key|secret|password|code)=|(?:authorization|cookie|set-cookie|api[-_ ]?key|token|password|secret)\s*[:=]\s*))(?:.*)$/gi, '$1[redacted]')
        .slice(0, 1800);
}
export async function launchFailed(trace, error) {
    if (!trace || (await readListener(trace.directory, transitionFile))?.id !== trace.id)
        return;
    await storeListener(trace.directory, outputFile, { restartId: trace.id, phase: 'failed', lines: [], error });
}
export function captureRestart(child, trace) {
    if (!trace)
        return;
    let seq = 0;
    let phase = 'starting';
    let error;
    let timer;
    let stopped = false;
    let writes = Promise.resolve();
    const lines = [];
    const flush = () => {
        timer = undefined;
        writes = writes.then(async () => {
            if (stopped)
                return;
            if ((await readListener(trace.directory, transitionFile))?.id !== trace.id) {
                stopped = true;
                lines.length = 0;
                return;
            }
            await storeListener(trace.directory, outputFile, { restartId: trace.id, phase, lines, error });
        }).catch(() => { });
    };
    const schedule = () => { if (!stopped && !timer)
        timer = setTimeout(flush, 100); };
    for (const [kind, stream] of [['stdout', child.stdout], ['stderr', child.stderr]]) {
        if (!stream)
            continue;
        createInterface({ input: stream, crlfDelay: Infinity }).on('line', (raw) => {
            if (stopped)
                return;
            if (/^\s*dsh web:/i.test(raw))
                phase = 'checking';
            const text = clean(raw);
            if (!text.trim())
                return;
            lines.push({ id: ++seq, kind, text });
            if (lines.length > 240)
                lines.shift();
            schedule();
        });
    }
    child.once('error', () => {
        phase = 'failed';
        error = 'DSH could not be launched.';
        schedule();
    });
    child.once('close', (code, signal) => {
        if (phase !== 'failed') {
            phase = 'failed';
            error = signal ? 'DSH exited before becoming ready.' :
                'DSH exited before becoming ready (exit code ' + (code ?? '?') + ').';
        }
        schedule();
    });
    schedule();
}
