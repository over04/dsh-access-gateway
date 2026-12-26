import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { removeFixture } from './fixtures/remove-fixture.ts'

async function port() {
  return new Promise<number>((resolve,reject)=>{
    const server=createServer().once('error',reject).listen(0,'127.0.0.1',()=>{
      const address=server.address()
      assert.ok(address && typeof address!=='string')
      server.close(()=>resolve(address.port))
    })
  })
}
test('stock Web stays on its original HTTP listener; explicit sharing uses a second port and requires pairing', { timeout: 140000 }, async () => {
  const root=await mkdtemp(join(tmpdir(),'dsh-independent-e2e-'))
  const cli=resolve(process.env.DSH_CLI ?? '')
  const env: NodeJS.ProcessEnv={...process.env, HOME:root, USERPROFILE:root, DSH_HOME:join(root,'dsh'), PNPM_HOME:join(root,'pnpm'),
    DEEPSEEK_API_KEY:'fixture', DEEPSEEK_BASE_URL:'http://127.0.0.1:1'}
  // The test directly owns DSH, not the CI runner's service manager.
  for (const key of ['INVOCATION_ID','JOURNAL_STREAM','LAUNCH_JOBKEY_LABEL','PM2_HOME',
    'WINSW_EXECUTABLE','NSSM_SERVICE_NAME','DOTNET_RUNNING_IN_CONTAINER','container','DSH_ACCESS_GATEWAY_MODE']) delete env[key]
  let app: ReturnType<typeof spawn> | undefined
  const pids = join(root,'pids'), observer = join(root,'pid-observer.mjs')
  await writeFile(observer, `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(pids)}, String(process.pid)+'\\n')`)
  async function knownPids() {
    return (await readFile(pids,'utf8').catch(()=> '')).trim().split('\n').map(Number).filter(pid=>pid>1)
  }
  try {
    const spec=process.env.DSH_PLUGIN_SPEC ?? process.cwd()
    // A disposable HOME may not have a system Documents directory. Use the
    // stock workspace controller with an explicit fixture directory on both hosts.
    const patch=join(root,'fixture.patch.yml')
    await writeFile(patch, ['- id: workspace-controller', '  config:', '    documentsDirectory: '+JSON.stringify(root), ''].join('\n'))
    const install=spawn(process.execPath,[cli,'plugin','--profile','web','add',spec,'--store-dir',process.env.DSH_PNPM_STORE ?? join(root,'store')],{ cwd:root,env,stdio:'inherit' })
    assert.equal(await new Promise(resolve=>install.once('exit',resolve)),0)
    const native=await port(), shared=await port()
    const origin='http://127.0.0.1:'+native, sharedOrigin='http://127.0.0.1:'+shared
    app=spawn(process.execPath,['--import',pathToFileURL(observer).href,cli,'web','--patch',patch,'--port',String(native),'--no-open'],{ cwd:root,env,stdio:['ignore','pipe','pipe'] })
    let output=''
    for(const stream of [app.stdout,app.stderr])stream?.on('data',data=>output+=data)
    let entry: string | undefined
    for(let i=0;i<160&&!entry;i++){
      entry=output.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0]
      if(!entry)await sleep(150)
    }
    assert.ok(entry?.startsWith(origin),output.replace(/token=[\w-]+/g,'token=[redacted]'))
    assert.equal(app.exitCode,null)
    const login=await fetch(entry!,{redirect:'manual'})
    const Cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ')
    assert.ok(Cookie)
    const endpoint=origin+'/api/dsh-access-gateway/settings'
    const get=()=>fetch(endpoint,{headers:{Cookie}})
    const set=(body:object)=>fetch(endpoint,{method:'POST',headers:{Cookie,Origin:origin,'Sec-Fetch-Site':'same-origin','Content-Type':'application/json','X-DSH-Restart-Confirm':'1'},body:JSON.stringify(body)})
    const initial=await get()
    assert.equal(initial.status,200,await initial.clone().text())
    const settings=await initial.json()
    assert.equal(settings.nativePort,native)
    assert.equal(settings.preferences.sharing,false)
    assert.equal(await fetch(sharedOrigin).then(()=>false).catch(()=>true),true)
    const enabled=await set({revision:settings.revision,preferences:{sharing:true,port:shared,allowedHosts:['127.0.0.1','pair.example.test']}})
    assert.equal(enabled.status,200,await enabled.clone().text())
    const code=await set({action:'pair-code'})
    assert.equal(code.status,200,await code.clone().text())
    const pair=await code.json()
    assert.match(pair.code, /^[A-Za-z0-9_-]{43}$/)
    assert.equal(pair.url, undefined)
    const state=sharedOrigin+'/'
    assert.equal((await fetch(state)).status,401)
    assert.equal((await fetch(sharedOrigin+'/dsh-gateway/manifest.webmanifest')).status,401)
    assert.equal((await fetch(sharedOrigin+'/dsh-gateway/app.js')).status,200,'pairing page script is public')
    const redeem=await fetch(sharedOrigin+'/dsh-gateway/pair',{method:'POST',headers:{Origin:sharedOrigin,'X-DSH-Gateway-Intent':'1','Content-Type':'application/json'},body:JSON.stringify({invitation:pair.code,name:'Fixture'})})
    assert.equal(redeem.status,200)
    const device=redeem.headers.getSetCookie()[0]!.split(';')[0]!
    const nativePage=await fetch(state,{headers:{Cookie:device}})
    assert.equal(nativePage.status,200,await nativePage.clone().text())
    const nativeHtml=await nativePage.text()
    assert.match(nativeHtml,/<script/i)
    assert.doesNotMatch(nativeHtml,/id="pair"|id="send"/)
    assert.deepEqual(nativePage.headers.getSetCookie(),[],'never forward the native DSH auth cookie')
    if (process.env.DSH_VERIFY_GATEWAY_UI === '1') {
      const {webkit} = await import('playwright')
      const b = await webkit.launch()
      try {
        const context=await b.newContext({locale:'en-US'})
        const [name,value]=device.split('=')
        await context.addCookies([{name,value,url:sharedOrigin}])
        const ui = await context.newPage()
        ui.on('pageerror',e=>console.log('browser error',e.message))
        ui.on('response',r=>{if(r.status()>=400)console.log('browser',r.status(),new URL(r.url()).pathname)})
        ui.on('console',m=>{if(m.type()==='error'||m.type()==='warning')console.log('browser log',m.text().slice(0,280))})
        await ui.goto(sharedOrigin)
        const notice=ui.getByRole('button',{name:/^(Continue|继续)$/})
        await notice.first().click({timeout:6000}).catch(()=>{})
        const chooser=ui.getByRole('button',{name:/^(Choose workspace|选择工作区)$/}).first()
        const editor=ui.locator('[data-composer-input][contenteditable="true"]').first()
        await Promise.race([chooser.waitFor({timeout:12000}),editor.waitFor({timeout:12000})])
        assert.equal(await ui.locator('#pair, #send, #choose-session').count(),0)
        if(!await editor.isVisible()){
          await chooser.click()
          await ui.getByRole('menuitem',{name:/^(Default workspace|默认工作区)$/i}).click({timeout:10000})
        }
        await editor.waitFor({timeout:10000})
        console.log('Native composer rendered via the paired gateway')
        await editor.fill('Native gateway UI fixture')
        await editor.press('Enter')
        await ui.locator('[data-conversation-scroll]').getByText('Native gateway UI fixture',{exact:true}).waitFor({timeout:10000})
        console.log('Message sent using the native DSH composer via the paired gateway')
        await ui.locator('button[data-signed-out][aria-haspopup="menu"]').click()
        await ui.getByRole('menuitem', { name: /^(Restart|重启)$/ }).click()
        const dialog = ui.getByRole('dialog', { name: /Restart DSH|重启 DSH/ })
        await dialog.waitFor()
        await dialog.getByRole('button', { name: /^(Cancel|取消)$/ }).click()
        await dialog.waitFor({ state: 'hidden' })
        console.log('Restart entry and cancel dialog rendered via the paired gateway')
      } finally { await b.close() }
    }
    assert.equal((await get()).status,200)
    const restartPath = origin+'/api/dsh-access-gateway'
    const sharedRestartPath = sharedOrigin+'/api/dsh-access-gateway'
    const sharedSettings = sharedRestartPath+'/settings'
    const pairedHeaders = {Cookie:device,Origin:sharedOrigin,'Sec-Fetch-Site':'same-origin'}
    assert.equal((await fetch(sharedSettings)).status,401)
    const pairedSettings = await fetch(sharedSettings,{headers:pairedHeaders})
    assert.equal(pairedSettings.status,200)
    const sharedPrefs = await pairedSettings.json()
    assert.equal((await fetch(sharedSettings,{method:'POST',headers:{...pairedHeaders,'Content-Type':'application/json','X-DSH-Restart-Confirm':'1'},
      body:JSON.stringify({revision:sharedPrefs.revision,preferences:sharedPrefs.preferences})})).status,200)
    const before = await fetch(restartPath,{headers:{Cookie}}).then(r=>r.json())
    const delegated = await fetch(sharedRestartPath,{headers:pairedHeaders})
    assert.equal(delegated.status,200)
    assert.equal((await delegated.json()).supported,true)
    assert.equal((await fetch(sharedRestartPath,{method:'POST',headers:pairedHeaders})).status,403)
    const restart = await fetch(sharedRestartPath,{method:'POST',headers:{...pairedHeaders,'X-DSH-Restart-Confirm':'1'}})
    assert.equal(restart.status,202,await restart.clone().text())
    let restarted = false
    for(let i=0;i<90&&!restarted;i++) {
      const next = await fetch(restartPath,{headers:{Cookie},signal:AbortSignal.timeout(500)}).then(r=>r.ok?r.json():null).catch(()=>null)
      const paired = await fetch(state,{headers:{Cookie:device},signal:AbortSignal.timeout(500)}).then(r=>r.ok).catch(()=>false)
      restarted = Boolean(next?.instance && next.instance !== before.instance && paired)
      if(!restarted) await sleep(180)
    }
    assert.ok(restarted,'manual restart must keep the shared device paired')
    // Kill the replacement after its transition lease has cleared.
    const seen = await knownPids()
    assert.ok(seen.length >= 2)
    process.kill(seen.at(-1)!,'SIGKILL')
    for(let i=0;i<40;i++){
      if(await fetch(state,{signal:AbortSignal.timeout(450)}).then(()=>false).catch(()=>true))return
      await sleep(100)
    }
    assert.fail('sharing port is still open after DSH died')
  } finally {
    const pids = new Set(await knownPids())
    if (app?.pid && app.exitCode === null && app.signalCode === null) pids.add(app.pid)
    const remaining = new Set<number>()
    for (const pid of pids) {
      try { process.kill(pid, 'SIGTERM'); remaining.add(pid) } catch {}
    }
    const deadline = Date.now() + 4000
    while (remaining.size && Date.now() < deadline) {
      for (const pid of remaining) {
        try { process.kill(pid, 0) }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ESRCH') remaining.delete(pid)
        }
      }
      if (remaining.size) await sleep(100)
    }
    await removeFixture(root)
  }
})
