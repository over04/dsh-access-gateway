import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { publish } from './publish-dsh.ts'

test('only publishes runtime changes, catches up pending snapshots, advances stable and resets preview, and leaves source alone', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-dist-test-'))
  const source = join(root, 'source')
  const remote = join(root, 'remote')
  mkdirSync(source)
  mkdirSync(remote)
  const git = (cwd, ...args) => execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
  const write = (path, text) => writeFileSync(join(source, path), text)
  const commit = message => {
    git(source, 'add', '-A')
    git(source, 'commit', '-m', message)
    return git(source, 'rev-parse', 'HEAD')
  }
  function check(row, version, parent) {
    const catalog = JSON.parse(git(remote, 'show', 'refs/heads/dist:dsh-distributions.dsh-access-gateway.json'))
    const tag = catalog.releases.find(row => row.version === version).commit
    assert.equal(tag, row.releaseCommit)
    git(remote, 'merge-base', '--is-ancestor', tag, 'refs/heads/dist')
    assert.equal(git(remote, 'cat-file', '-t', tag), 'commit')
    assert.equal(git(remote, 'rev-parse', tag + '^'), parent)
    assert.equal(JSON.parse(git(remote, 'show', tag + ':package.json')).version, version)
    const lock = JSON.parse(git(remote, 'show', tag + ':package-lock.json'))
    assert.equal(lock.version, version)
    assert.equal(lock.packages[''].version, version)
    const sourceVersion = JSON.parse(git(remote, 'show', parent + ':package.json')).version
    assert.equal(git(remote, 'diff', '--name-only', parent, row.releaseCommit),
      sourceVersion === version ? '' : 'package-lock.json\npackage.json')
  }
  try {
    git(remote, 'init', '--bare')
    git(source, 'init', '-b', 'main')
    git(source, 'config', 'user.name', 'Test')
    git(source, 'config', 'user.email', 'test@example.invalid')
    git(source, 'remote', 'add', 'origin', remote)
    write('README.md', '# DSH\n')
    const boot = commit('workflow setup only')
    git(source, 'push', 'origin', 'main')
    git(source, 'checkout', '-b', 'dist')
    write('dsh-distributions.json', '{"format":1,"releases":[{"version":"0.1.0-dev.1"}]}\n')
    const legacy = commit('legacy catalog')
    git(source, 'push', 'origin', 'dist')
    git(source, 'checkout', 'main')
    git(source, 'checkout', '-b', 'dev')
    mkdirSync(join(source, 'lib/host'), { recursive: true })
    mkdirSync(join(source, 'lib/client'), { recursive: true })
    for (const helper of ['relaunch', 'security', 'wait-and-launch']) write('lib/host/' + helper + '.js', 'export {}\n')
    write('lib/host/index.js', 'export default {}\n')
    write('lib/client/index.js', '// baseline\n')
    write('cordis.patch.yml', 'patch: true\n')
    write('package.json', JSON.stringify({ name: 'dsh-access-gateway', version: '0.1.0' }, null, 2) + '\n')
    write('package-lock.json', JSON.stringify({ name: 'dsh-access-gateway', version: '0.1.0', packages: { '': { name: 'dsh-access-gateway', version: '0.1.0' } } }, null, 2) + '\n')
    const devBase = commit('old dev snapshot')
    git(source, 'push', 'origin', 'dev')
    const run = (allowStable = false) => publish({ cwd: source, devBase, allowStable, log() {} })
    assert.deepEqual(run(), [], 'setup alone must not publish')
    write('README.md', '# DSH docs only\n')
    commit('only update README on dev')
    mkdirSync(join(source, 'tests'))
    write('tests/example.test.js', '// tests only\n')
    commit('only update tests on dev')
    write('WORKFLOW-NOTES.md', 'automation maintenance\n')
    commit('only update automation notes on dev')
    git(source, 'push', 'origin', 'dev')
    assert.deepEqual(run(), [], 'docs, tests and automation notes do not emit a preview')
    const gatewayManifest = git(source, 'show', 'HEAD:package.json') + '\n'
    write('package.json', gatewayManifest.replace('dsh-access-gateway', 'legacy-plugin'))
    commit('historical snapshot from another package')
    write('package.json', gatewayManifest)
    write('lib/client/index.js', '// preview first\n')
    write('README.md', '# DSH feature\n')
    const first = commit('first preview includes docs')
    write('tests/example.test.js', '// regressions only\n')
    commit('tests between two runtime changes')
    write('lib/client/index.js', '// preview second\n')
    const second = commit('second preview')
    git(source, 'push', 'origin', 'dev')
    const previews = run()
    assert.equal(previews.length, 2)
    check(previews[0], '0.1.0-dev.1', first)
    check(previews[1], '0.1.0-dev.2', second)
    assert.deepEqual(run(), [])
    assert.equal(git(remote, 'rev-parse', 'refs/heads/main'), boot)

    git(source, 'checkout', 'main')
    git(source, 'merge', '--no-ff', 'dev', '-m', 'merge feature')
    const firstStable = git(source, 'rev-parse', 'HEAD')
    git(source, 'push', 'origin', 'main')
    assert.deepEqual(run(), [], 'merging to main never publishes a stable version without approval')
    assert.equal(JSON.parse(git(remote, 'show', 'refs/heads/dist:dsh-distributions.dsh-access-gateway.json')).releases.some(row => !row.version.includes('-')), false)
    assert.throws(() => publish({ cwd: source, devBase, allowStable: true, approvedSource: boot, log() {} }), /Main changed since approval/)
    const stable = run(true)
    assert.equal(stable.length, 1)
    check(stable[0], '0.1.0', firstStable)
    write('README.md', '# Documentation only\n')
    commit('docs only')
    git(source, 'push', 'origin', 'main')
    assert.deepEqual(run(), [], 'README only does not consume the next stable version')

    git(source, 'checkout', 'dev')
    write('tests/example.test.js', '// still only tests\n')
    commit('test after a stable release')
    git(source, 'push', 'origin', 'dev')
    assert.deepEqual(run(), [], 'docs/tests after stable must not consume dev.1 of the next cycle')
    write('lib/client/index.js', '// next feature\n')
    const next = commit('preview after stable')
    git(source, 'push', 'origin', 'dev')
    const afterStable = run()
    assert.equal(afterStable.length, 1)
    check(afterStable[0], '0.1.1-dev.1', next)
    git(source, 'checkout', 'main')
    git(source, 'merge', '--no-ff', 'dev', '-m', 'merge next feature')
    const secondStable = git(source, 'rev-parse', 'HEAD')
    git(source, 'push', 'origin', 'main')
    assert.deepEqual(run(), [], 'subsequent stable versions also require approval')
    check(run(true)[0], '0.1.1', secondStable)
    assert.deepEqual(run(), [])
    for (const ref of ['refs/heads/main', 'refs/heads/dev']) {
      assert.equal(JSON.parse(git(remote, 'show', ref + ':package.json')).version, '0.1.0')
    }
    assert.equal(git(remote, 'show', 'refs/heads/dist:dsh-distributions.json'),
      git(source, 'show', legacy + ':dsh-distributions.json'))
    assert.equal(git(remote, 'tag', '--list'), '', 'no tags required for new distributions')
    assert.equal(git(source, 'status', '--short'), '')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

