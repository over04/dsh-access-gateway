import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const START_DEV = '764f6bf8fddf1e5e1ea649c73d233adbcbf4a6a6'
const BASELINE: [number, number, number] = [0, 1, 0]
const DIST = 'refs/heads/dist'
const TRACKING_DIST = 'refs/remotes/origin/dist'
const PACKAGE = 'dsh-access-gateway'
const CATALOG = 'dsh-distributions.' + PACKAGE + '.json'
const OID = /^[a-f0-9]{40}$/
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-dev\.([1-9]\d*))?$/
const MANIFEST = 'package.json'
const LOCK = 'package-lock.json'
const RUNTIME = ['lib/host/index.js', 'lib/host/relaunch.js', 'lib/host/security.js', 'lib/host/wait-and-launch.js', 'lib/client/index.js', 'cordis.patch.yml', MANIFEST, LOCK]
const IDENTITY = {
  GIT_AUTHOR_NAME: 'github-actions[bot]',
  GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
  GIT_COMMITTER_NAME: 'github-actions[bot]',
  GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
}

type VersionBase = [number, number, number]
type Channel = 'main' | 'dev'
type Metadata = { name?: string; version?: string; packages?: Record<string, { name?: string; version?: string }> }
type Entry = { version: string; source: string; commit: string }
type RecordRow = Omit<Entry, 'commit'> & { base: VersionBase; preview?: number; channel: Channel; releaseCommit: string }
type Options = { cwd?: string; devBase?: string; bootstrapPreview?: boolean; allowStable?: boolean; approvedSource?: string; log?: (message: string) => void }

function readVersion(version: string): { base: VersionBase; preview?: number } {
  const parts = VERSION.exec(version)?.slice(1).map(value => value === undefined ? undefined : Number(value))
  if (!parts || parts.some(part => part !== undefined && !Number.isSafeInteger(part))) {
    throw Error('Invalid distribution version: ' + version)
  }
  const base: VersionBase = [parts[0]!, parts[1]!, parts[2]!]
  return parts[3] === undefined ? { base } : { base, preview: parts[3] }
}

function compareBase(a: VersionBase, b: VersionBase) {
  for (const i of [0, 1, 2] as const) if (a[i] !== b[i]) return Math.sign(a[i] - b[i])
  return 0
}

function nextNumber(number: number) {
  if (!Number.isSafeInteger(number + 1)) throw Error('Version component out of range')
  return number + 1
}

export function publish({ cwd = process.cwd(), devBase = START_DEV, bootstrapPreview = devBase === START_DEV, allowStable = false, approvedSource, log = console.log }: Options = {}): RecordRow[] {
  const git = (args: string[], { env = {}, input }: { env?: NodeJS.ProcessEnv; input?: string } = {}) =>
    execFileSync('git', args, { cwd, env: { ...process.env, ...env }, input, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trimEnd()
  const read = <T>(commit: string, file: string): T => JSON.parse(git(['show', commit + ':' + file])) as T
  const lines = (value: string) => value ? value.split('\n') : []
  const chain = (ref: string) => lines(git(['rev-list', '--first-parent', '--reverse', ref]))
  const findStart = (ordered: string[], start: string) => {
    const index = ordered.indexOf(start)
    if (index < 0) throw Error('Publication base no longer on source first-parent history: ' + start)
    return index + 1
  }

  git(['fetch', '--no-tags', 'origin', 'refs/heads/dev:refs/remotes/origin/dev', 'refs/heads/main:refs/remotes/origin/main'])
  const remoteTip = git(['ls-remote', '--heads', 'origin', DIST]).split(/\s+/)[0]
  if (remoteTip) git(['fetch', '--no-tags', 'origin', DIST + ':' + TRACKING_DIST])
  let dist = remoteTip ? git(['rev-parse', TRACKING_DIST]) : ''
  const oldReleases = dist && git(['ls-tree', dist, '--', CATALOG]) ? read<{ format: unknown; releases: Entry[] }>(dist, CATALOG) : null
  if (oldReleases !== null && (oldReleases.format !== 1 || !Array.isArray(oldReleases.releases))) {
    throw Error('Invalid DSH distribution catalog')
  }
  const main = chain('refs/remotes/origin/main')
  const dev = chain('refs/remotes/origin/dev')
  const firstDevIndex = findStart(dev, devBase)
  const mainSources = new Set(main)
  const devSources = new Set(dev.slice(firstDevIndex))
  const records: RecordRow[] = []
  const publishedByChannel = { main: new Set<string>(), dev: new Set<string>() }

  const existing = oldReleases?.releases ?? []
  const seenVersions = new Set()
  for (const { version, commit: releaseCommit, source: recordedSource } of existing) {
    const parsed = readVersion(version)
    if (seenVersions.has(version) || !OID.test(releaseCommit)) throw Error('Invalid catalog entry: ' + version)
    seenVersions.add(version)
    if (dist) git(['merge-base', '--is-ancestor', releaseCommit, dist])
    const channel = parsed.preview === undefined ? 'main' : 'dev'
    const parents = git(['show', '-s', '--format=%P', releaseCommit]).split(' ')
    const source = parents[0]!
    if (parents.length !== 1 || (dist && recordedSource !== source) ||
      !(channel === 'main' ? mainSources : devSources).has(source)) {
      throw Error('Invalid or orphaned distribution lineage: ' + version)
    }
    const lock = read<Metadata>(releaseCommit, LOCK)
    const manifest = read<Metadata>(releaseCommit, MANIFEST)
    if (manifest.name !== PACKAGE || lock.name !== PACKAGE || lock.packages?.['']?.name !== PACKAGE ||
      manifest.version !== version || lock.version !== version || lock.packages?.['']?.version !== version) {
      throw Error('Distribution package version mismatch: ' + version)
    }
    if (publishedByChannel[channel].has(source)) throw Error('Duplicated distribution source: ' + source)
    publishedByChannel[channel].add(source)
    records.push({ ...parsed, source, version, channel, releaseCommit })
  }

  function saveCatalog(keepReachable: string[]) {
    const releases = records.map(({version, source, releaseCommit}) => ({version, source, commit:releaseCommit}))
    const env = IDENTITY
    const blob = git(['hash-object', '-w', '--stdin'], {input:JSON.stringify({format:1,releases}, null, 2) + '\n', env})
    const existingFiles = dist ? lines(git(['ls-tree', dist])).filter(entry => entry.split('\t')[1] !== CATALOG) : []
    const entries = [...existingFiles, '100644 blob ' + blob + '\t' + CATALOG]
    const tree = git(['mktree'], {input: entries.join('\n') + '\n', env})
    const parents = [...new Set([dist, ...keepReachable].filter(Boolean))].flatMap(parent => ['-p', parent])
    const next = git(['commit-tree', tree, ...parents], {env, input:'Update DSH distribution catalog\n'})
    git(['push', 'origin', next + ':' + DIST])
    dist = next
  }
  if (!dist) saveCatalog([])

  const hasRuntime = (source: string) => {
    const paths = new Set(lines(git(['ls-tree', '-r', '--name-only', source, '--', ...RUNTIME])))
    return RUNTIME.every(path => paths.has(path)) && read<Metadata>(source, MANIFEST).name === PACKAGE
  }
  const runtimeFingerprint = (source: string) => {
    const manifest = read<Metadata>(source, MANIFEST)
    const lock = read<Metadata>(source, LOCK)
    if (!lock.packages?.['']) throw Error('Missing root lockfile metadata: ' + source)
    delete manifest.version
    delete lock.version
    delete lock.packages[''].version
    return JSON.stringify([manifest, lock, git(['ls-tree', '-r', source, '--', 'lib', 'cordis.patch.yml', 'locale'])])
  }
  const published: RecordRow[] = []
  function artifact(source: string, version: string, channel: Channel) {
    const temporary = mkdtempSync(join(tmpdir(), 'dsh-dist-index-'))
    try {
      const env = { GIT_INDEX_FILE: join(temporary, 'index'), ...IDENTITY }
      const manifest = read<Metadata>(source, MANIFEST)
      const lock = read<Metadata>(source, LOCK)
      if (!lock.packages?.['']) throw Error('Missing root lockfile metadata: ' + source)
      manifest.version = lock.version = lock.packages[''].version = version
      git(['read-tree', source], { env })
      for (const [file, contents] of [[MANIFEST, manifest], [LOCK, lock]]) {
        const blob = git(['hash-object', '-w', '--stdin'], { input: JSON.stringify(contents, null, 2) + '\n', env })
        git(['update-index', '--cacheinfo', '100644,' + blob + ',' + file], { env })
      }
      const tree = git(['write-tree'], { env })
      const releaseCommit = git(['commit-tree', tree, '-p', source], {
        env, input: 'Publish DSH ' + version + '\n\nSource: ' + source + '\nChannel: ' + channel + '\n',
      })
      const row = { ...readVersion(version), source, version, channel, releaseCommit }
      records.push(row)
      saveCatalog([releaseCommit])
      publishedByChannel[channel].add(source)
      published.push(row)
      log(version + ': ' + releaseCommit + ' <- ' + source)
    } finally {
      rmSync(temporary, { recursive: true, force: true })
    }
  }

  const stable = records.filter(row => row.channel === 'main').sort((a, b) => compareBase(b.base, a.base))[0]
  let nextStable: VersionBase = stable ? [stable.base[0], stable.base[1], nextNumber(stable.base[2])] : BASELINE
  if (allowStable) {
    // A single explicit approval promotes only the current main snapshot,
    // never a backlog of commits that have not been approved for release.
    const source = main.at(-1)
    if (!source) throw Error('Missing main history')
    if (approvedSource && approvedSource !== source) throw Error('Main changed since approval; dispatch again for the current commit')
    if (hasRuntime(source) && (!stable || runtimeFingerprint(source) !== runtimeFingerprint(stable.source))) {
      artifact(source, nextStable.join('.'), 'main')
      nextStable = [nextStable[0], nextStable[1], nextNumber(nextStable[2])]
    }
  }

  let preview = records.reduce((previous, row) =>
    row.channel === 'dev' && compareBase(row.base, nextStable) === 0 ? Math.max(previous, row.preview ?? 0) : previous, 0)
  const baseline = dev[firstDevIndex - 1]!
  let priorRuntime = !(bootstrapPreview && records.length === 0) && hasRuntime(baseline) ? runtimeFingerprint(baseline) : undefined
  for (const source of dev.slice(firstDevIndex)) {
    if (!hasRuntime(source)) continue
    const fingerprint = runtimeFingerprint(source)
    const changed = fingerprint !== priorRuntime
    priorRuntime = fingerprint
    if (!changed || publishedByChannel.dev.has(source)) continue
    preview = nextNumber(preview)
    artifact(source, nextStable.join('.') + '-dev.' + preview, 'dev')
  }
  return published
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) publish()

