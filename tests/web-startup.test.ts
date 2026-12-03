import assert from 'node:assert/strict'
import { test } from 'node:test'
import { onColdBoot } from '../lib/host/web/startup.js'

function launcher(profile: unknown = { name: 'web', startedBundles: ['dsh-universal-restart'] }) {
  let isReady = false
  const subscribers = new Set<() => void>()
  let starts = 0
  const appReady = { onReady(fn: () => void) {
    if (isReady) { fn(); return () => {} }
    subscribers.add(fn)
    return () => { subscribers.delete(fn) }
  } }
  return {
    mount: () => onColdBoot({ get: name => name === 'appReady' ? appReady : profile }, () => { starts++ }),
    commit: () => { isReady = true; for (const run of subscribers) run(); subscribers.clear() },
    starts: () => starts,
  }
}

test('the DSH startup commit runs takeover once without a timer window', () => {
  const boot = launcher()
  boot.mount()
  assert.equal(boot.starts(), 0)
  boot.commit()
  assert.equal(boot.starts(), 1)
  boot.mount()
  boot.commit()
  assert.equal(boot.starts(), 1)
})
test('mounting or remounting on a running process never takes over', () => {
  const live = launcher()
  live.commit()
  live.mount()()
  live.mount()
  assert.equal(live.starts(), 0)
})
test('installation during initial loading is excluded by the original startup composition', () => {
  const boot = launcher({ name: 'web', startedBundles: [] })
  boot.mount()
  boot.commit()
  assert.equal(boot.starts(), 0)
})
test('disabling before startup cancels takeover', () => {
  const boot = launcher()
  boot.mount()()
  boot.commit()
  assert.equal(boot.starts(), 0)
})
