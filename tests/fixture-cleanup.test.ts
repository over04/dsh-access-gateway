import assert from 'node:assert/strict'
import { test } from 'node:test'
import { removeFixture } from './fixtures/remove-fixture.ts'

test('fixture cleanup retries locks and reports a remaining EBUSY without failing', async () => {
  const warnings: string[] = []
  await removeFixture('directory', async (path, options) => {
    assert.equal(path, 'directory')
    assert.deepEqual(options, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 })
    throw Object.assign(new Error('locked'), { code: 'EBUSY' })
  }, message => warnings.push(message))
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /Fixture cleanup warning.*EBUSY/)
})

test('unexpected fixture cleanup errors remain failures', async () => {
  const error = Object.assign(new Error('unexpected'), { code: 'EIO' })
  await assert.rejects(removeFixture('directory', async () => { throw error }), { code: 'EIO' })
})
