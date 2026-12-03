import type { ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { outputFile, readListener, storeListener, transitionFile,
  type ListenerTransition, type RestartLog, type RestartOutput, type RestartTrace } from './listener-state.js'

function clean(raw: string): string {
  return raw
    .replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|$))/g, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/\b(?:devtools|wss?):\/\/\S+/gi, '[address hidden]')
    .replace(/((?:[?&](?:token|key|secret|password|code)=|(?:authorization|cookie|set-cookie|api[-_ ]?key|token|password|secret)\s*[:=]\s*))(?:.*)$/gi, '$1[redacted]')
    .slice(0, 1800)
}

export async function launchFailed(trace: RestartTrace | undefined, error: string): Promise<void> {
  if (!trace || (await readListener<ListenerTransition>(trace.directory,transitionFile))?.id!==trace.id) return
  await storeListener(trace.directory,outputFile,{restartId:trace.id,phase:'failed',lines:[],error})
}

export function captureRestart(child: ChildProcess, trace: RestartTrace | undefined): void {
  if (!trace) return
  let seq = 0
  let phase: RestartOutput['phase'] = 'starting'
  let error: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let writes: Promise<void> = Promise.resolve()
  const lines: RestartLog[] = []
  const flush = () => {
    timer = undefined
    writes = writes.then(async () => {
      if (stopped) return
      if ((await readListener<ListenerTransition>(trace.directory,transitionFile))?.id!==trace.id) {
        stopped = true; lines.length = 0; return
      }
      await storeListener(trace.directory,outputFile,{restartId:trace.id,phase,lines,error})
    }).catch(() => {})
  }
  const schedule = () => { if (!stopped && !timer) timer = setTimeout(flush,100) }
  for (const [kind,stream] of [['stdout',child.stdout],['stderr',child.stderr]] as const) {
    if (!stream) continue
    createInterface({input:stream,crlfDelay:Infinity}).on('line',(raw:string)=>{
      if (stopped) return
      if (/^\s*dsh web:/i.test(raw)) phase = 'checking'
      const text = clean(raw)
      if (!text.trim()) return
      lines.push({id:++seq,kind,text})
      if (lines.length > 240) lines.shift()
      schedule()
    })
  }
  child.once('error',()=>{
    phase='failed'; error='DSH could not be launched.'; schedule()
  })
  child.once('close',(code,signal)=>{
    if (phase!=='failed') { phase='failed'; error=signal ? 'DSH exited before becoming ready.' :
      'DSH exited before becoming ready (exit code ' + (code ?? '?') + ').' }
    schedule()
  })
  schedule()
}
