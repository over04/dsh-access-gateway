import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer, request, type IncomingHttpHeaders } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { mobileHandler } from '../lib/host/gateway/mobile.js'
import { DeviceBindings } from '../lib/host/gateway/bindings.js'
import { SettingsStore, parsePreferences, permitsHost } from '../lib/host/gateway/settings.js'
import { backendFile, storeListener } from '../lib/host/gateway/listener-state.js'

function rawCall(url: string, headers: Record<string,string>, body?: string) {
  return new Promise<{ status: number | undefined; headers: IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const call = request(url, { method: body ? 'POST' : 'GET', headers }, reply => {
      let text = ''
      reply.setEncoding('utf8')
      reply.on('data', chunk => text += chunk)
      reply.on('end', () => resolve({status:reply.statusCode,headers:reply.headers,text}))
    })
    call.setTimeout(3500, () => call.destroy(new Error('probe timeout')))
    call.on('error', reject)
    call.end(body)
  })
}
async function freePort() {
  const probe = createServer()
  await new Promise<void>((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve))
  const address = probe.address()
  assert.ok(address && typeof address !== 'string')
  await new Promise<void>(resolve => probe.close(() => resolve()))
  return address.port
}
test('address rules compare only normalized hostnames and reject disguised hostnames', () => {
  const config = parsePreferences({sharing:true,port:3443,allowedHosts:['EXAMPLE.test','192.0.2.1:4443','[2001:db8::1]:5443']})
  assert.ok(permitsHost('example.test:5555',config))
  assert.ok(permitsHost('192.0.2.1:4443',config))
  assert.ok(permitsHost('192.0.2.1:8443',config))
  assert.deepEqual(config.allowedHosts, ['example.test', '192.0.2.1', '[2001:db8::1]'])
  assert.ok(permitsHost('[2001:db8:0:0::1]:5443',config))
  assert.ok(!permitsHost('notexample.test',config))
})
test('an independent HTTP listener requires pairing even on localhost and closes when its parent dies', { timeout:15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(),'gateway-independent-'))
  const store = new SettingsStore(join(root,'sharing.json'))
  assert.equal((await store.load()).preferences.sharing,false)
  const port = await freePort()
  const owner = spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'})
  const relay = createServer((req,res)=>{
    if(req.headers['x-dsh-gateway-relay']!=='b'.repeat(64)){res.writeHead(403);res.end();return}
    res.setHeader('Content-Type','application/json')
    res.end(JSON.stringify({sessions:[{id:'session-1',title:'Test'}]}))
  })
  let server: ReturnType<typeof spawn> | undefined
  try {
    await new Promise<void>(resolve=>relay.listen(0,'127.0.0.1',resolve))
    const address=relay.address()
    assert.ok(address && typeof address !== 'string')
    assert.ok(owner.pid)
    const origin='http://127.0.0.1:'+port, page=origin+'/dsh-gateway/'
    await store.save(0,{sharing:true,port,allowedHosts:['pair.example.test:443']})
    await storeListener(root,backendFile,{pid:owner.pid,token:'b'.repeat(64),port:address.port,generation:'one'})
    server=spawn(process.execPath,[fileURLToPath(new URL('../lib/host/gateway/listener-server.js',import.meta.url)),root],{stdio:'ignore'})
    let status: Response | null=null
    for(let i=0;i<30&&!status;i++){
      status=await fetch(page+'state').catch(()=>null)
      if(!status)await sleep(100)
    }
    assert.equal(status?.status,403,'localhost is not exempt from the allowed host list')
    await store.save(1,{sharing:true,port,allowedHosts:['127.0.0.1','pair.example.test']})
    assert.equal((await fetch(page+'state')).status,401,'allowed localhost still needs pairing')
    const devices=new DeviceBindings(root)
    const code=await devices.issue()
    const headers={Origin:origin,'X-DSH-Gateway-Intent':'1','Content-Type':'application/json'}
    const pair=await fetch(page+'pair',{method:'POST',headers,body:JSON.stringify({invitation:code.invitation,name:'Test device'})})
    assert.equal(pair.status,200)
    assert.match(pair.headers.getSetCookie()[0] ?? '', /Max-Age=34560000/)
    const cookie=pair.headers.getSetCookie()[0]!.split(';')[0]!
    assert.equal((await fetch(page+'sessions',{headers:{Cookie:cookie}})).status,200)
    assert.equal((await fetch(page+'session',{method:'POST',headers:{...headers,Cookie:cookie},body:JSON.stringify({id:'session-1'})})).status,200)
    assert.equal((await devices.list())[0]?.session?.id,'session-1')
    const renewHeader = {'X-DSH-Gateway-Renew':'1','X-DSH-Gateway-Path':'/dsh-gateway/'}
    const renewed = await fetch(page+'state',{headers:{...renewHeader,Cookie:cookie}})
    assert.equal(renewed.status,200)
    assert.match(renewed.headers.getSetCookie()[0] ?? '', /Max-Age=34560000; Path=\/dsh-gateway\//)
    assert.equal(renewed.headers.getSetCookie()[0]?.split(';')[0],cookie)
    assert.equal((await fetch(page+'state',{headers:renewHeader})).headers.getSetCookie().length,0)
    await devices.revoke((await devices.list())[0]!.id)
    const revoked = await fetch(page+'state',{headers:{...renewHeader,Cookie:cookie}})
    assert.equal(revoked.status,401)
    assert.equal(revoked.headers.getSetCookie().length,0)
    const cleartext = 'http://pair.example.test:8443'
    const forwardedHttp = {Host:'pair.example.test:3443', Origin:cleartext, 'X-Forwarded-Proto':'http',
      'Content-Type':'application/json','Sec-Fetch-Site':'same-origin'}
    const cleartextCode = await devices.issue()
    const input = JSON.stringify({invitation:cleartextCode.invitation,name:'Reverse-proxy device'})
    const crossSite = await rawCall(page+'pair',{...forwardedHttp,'Sec-Fetch-Site':'cross-site'},input)
    assert.equal(crossSite.status,403)
    const cleartextProxy = await rawCall(page+'pair',forwardedHttp,input)
    assert.equal(cleartextProxy.status,200,cleartextProxy.text)
    const proxiedCookie = cleartextProxy.headers['set-cookie']![0]!.split(';')[0]!
    assert.doesNotMatch(cleartextProxy.headers['set-cookie']![0]!, /; Secure/)
    assert.equal((await rawCall(page+'state',{Host:forwardedHttp.Host,Cookie:proxiedCookie,
      'X-DSH-Gateway-Origin':cleartext})).status,200)
    // Model HTTPS termination at an existing reverse proxy: backend remains HTTP,
    // but the browser origin and allowed Host stay on the external HTTPS name.
    const external = 'https://pair.example.test:444'
    const remoteCode = await devices.issue()
    const forwarded = { Host:'pair.example.test:444', Origin:external, 'X-DSH-Gateway-Intent':'1',
      'X-Forwarded-Proto':'https', 'Content-Type':'application/json' }
    const body = JSON.stringify({invitation:remoteCode.invitation,name:'Remote device'})
    const rejected = await rawCall(page+'pair',{...forwarded,Host:'other.example.test:444',Origin:'https://other.example.test:444'},body)
    assert.equal(rejected.status,403)
    assert.deepEqual(JSON.parse(rejected.text),{error:'address-not-allowed'})
    const remote = await rawCall(page+'pair',forwarded,body)
    assert.equal(remote.status,200,remote.text)
    assert.equal((await rawCall(page+'pair',forwarded,body)).status,403)
    assert.match(remote.headers['set-cookie']?.[0] ?? '',/Secure/)
    const remoteCookie=remote.headers['set-cookie']![0]!.split(';')[0]!
    assert.equal((await rawCall(page+'state',{Host:'pair.example.test:444','X-Forwarded-Proto':'https',Cookie:remoteCookie})).status,200)
    assert.equal((await rawCall(page+'state',{Host:'pair.example.test',Cookie:remoteCookie})).status,401)
    assert.equal((await rawCall(page+'state',{Host:'other.example.test',Cookie:remoteCookie})).status,403)
    assert.equal((await fetch(page+'state',{headers:{Cookie:remoteCookie}})).status,401)
    const exit=new Promise(resolve=>server!.once('exit',resolve))
    owner.kill('SIGKILL')
    assert.equal(await Promise.race([exit.then(()=>true),sleep(4500,false,{ref:false})]),true)
  } finally {
    owner.kill()
    server?.kill()
    relay.closeAllConnections()
    relay.close()
    await rm(root,{recursive:true,force:true})
  }
})

test('LAN HTTP pairing, session selection and sending do not require notifications', async () => {
  const root = await mkdtemp(join(tmpdir(),'gateway-lan-fixture-'))
  const relay = mobileHandler(root,{
    phase: () => ({phase:'ready'}),
    call: async req => req.kind === 'sessions' ? {sessions:[{id:'session-1',title:'Fixture'}]}
      : req.kind === 'message' ? {accepted:true} : {latest:[]},
  })
  // The runner shares no private interfaces. Exercise the actual handler over HTTP
  // with a simulated private TCP path while leaving all request headers unchanged.
  const server = createServer((req,res) => {
    Object.defineProperties(req.socket,{remoteAddress:{value:'192.168.2.8'},localAddress:{value:'192.168.2.1'}})
    relay.handle(req,res)
  })
  const authority = '192.168.2.1:3443', origin = 'http://' + authority
  try {
    await new SettingsStore(join(root,'sharing.json')).save(0,{sharing:true,port:3443,allowedHosts:['192.168.2.1']})
    await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const page = 'http://127.0.0.1:' + address.port + '/dsh-gateway/'
    const {invitation} = await new DeviceBindings(root).issue()
    const headers = {Host:authority,Origin:origin,'X-DSH-Gateway-Intent':'1','Content-Type':'application/json'}
    const body = JSON.stringify({invitation,name:'LAN device'})
    assert.equal((await rawCall(page+'pair',{...headers,Origin:'http://wrong.example.test'},body)).status,403)
    const pair = await rawCall(page+'pair',headers,body)
    assert.equal(pair.status,200,pair.text)
    assert.doesNotMatch(pair.headers['set-cookie']?.[0] ?? '', /; Secure/)
    const Cookie = pair.headers['set-cookie']![0]!.split(';')[0]!
    assert.equal((await rawCall(page+'sessions',{Host:authority,Cookie})).status,200)
    const paired = {...headers,Cookie}
    assert.equal((await rawCall(page+'session',paired,JSON.stringify({id:'session-1'}))).status,200)
    assert.equal((await rawCall(page+'message',paired,JSON.stringify({id:'http-lan-test',text:'fixture'}))).status,200)
    assert.equal((await rawCall(page+'push',paired,'{}')).status,400)
  } finally {
    const close = new Promise<void>(resolve=>server.close(()=>resolve()))
    server.closeAllConnections()
    await close
    await rm(root,{recursive:true,force:true})
  }
})
