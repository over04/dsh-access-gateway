import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DeviceBindings } from '../lib/host/gateway/bindings.js'
import { SettingsStore } from '../lib/host/gateway/settings.js'
import { mobileHandler } from '../lib/host/gateway/mobile.js'
import { makeNativeProxy, nativePath } from '../lib/host/web/native-proxy.js'

test('paired browser gets native content, not the private upstream cookie', async () => {
  const root=await mkdtemp(join(tmpdir(),'dsh-native-bridge-'))
  const upstream=createServer((req,res)=>{
    if (req.url==='/\?token=fixture') {
      res.writeHead(303,{'Set-Cookie':'dsh-auth=fixture.signed; Path=/; HttpOnly; Max-Age=30'});res.end();return
    }
    assert.equal(req.headers.cookie,'dsh-auth=fixture.signed')
    res.writeHead(200,{'Content-Type':'text/html','Set-Cookie':'dsh-auth=private; HttpOnly'})
    res.end('<html><title>DeepSeek Harness</title><script src="/native.js"></script></html>')
  })
  const bridge=mobileHandler(root), proxy=makeNativeProxy()
  const port=async (s:ReturnType<typeof createServer>)=>{
    await new Promise<void>(resolve=>s.listen(0,'127.0.0.1',resolve))
    const a=s.address(); assert.ok(a && typeof a!=='string');return a.port
  }
  const upstreamPort=await port(upstream)
  const gateway=createServer(async (req,res)=>{
    const path=req.url ?? '/'
    if(bridge.match(path)){await bridge.handle(req,res);return}
    if(!await bridge.allowed(req)||!await bridge.authorize(req)||!nativePath(path)){res.writeHead(403);res.end();return}
    await proxy.http(req,res,{port:upstreamPort,pid:process.pid,generation:'fixture',token:'unused',loginPath:'/?token=fixture'},path)
  })
  try {
    const origin='http://127.0.0.1:'+await port(gateway)
    await new SettingsStore(join(root,'sharing.json')).save(0,{sharing:true,port:3443,allowedHosts:['127.0.0.1']})
    assert.equal((await fetch(origin)).status,403)
    const {invitation}=await new DeviceBindings(root).issue()
    const pair=await fetch(origin+'/dsh-gateway/pair',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},
      body:JSON.stringify({invitation,name:'Fixture'})})
    assert.equal(pair.status,200)
    const cookie=pair.headers.getSetCookie()[0]!.split(';')[0]!
    const native=await fetch(origin,{headers:{Cookie:cookie}})
    assert.match(await native.text(),/DeepSeek Harness/)
    assert.deepEqual(native.headers.getSetCookie(),[])
    assert.equal((await fetch(origin+'/api/dsh-access-gateway/settings',{headers:{Cookie:cookie}})).status,403)
    await new DeviceBindings(root).revoke((await new DeviceBindings(root).list())[0]!.id)
    assert.equal((await fetch(origin,{headers:{Cookie:cookie}})).status,403)
  } finally {
    await Promise.all([gateway,upstream].map(s=>new Promise<void>(resolve=>{s.close(()=>resolve());s.closeAllConnections()})))
    await rm(root,{recursive:true,force:true})
  }
})
