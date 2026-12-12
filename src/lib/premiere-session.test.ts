import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import {PremiereSession} from './premiere-session.js'
import {type ProbeOutcome} from './ytdlp.js'
import {type ClipJob} from './turbo.js'

const info = {title: 'A clip', duration: 30, formats: [
  {format_id: 'hd', height: 1080, vcodec: 'avc1', acodec: 'aac', filesize: 1000},
]}
const video = {kind: 'video' as const, info, infoJsonPath: '/tmp/bonk-first.json'}
const entries = [1, 2, 3].map(n => ({id: String(n), title: `Clip ${n}`, url: `https://example.com/${n}`, duration: 30}))
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function fixture(outcome: ProbeOutcome | ((url: string) => ProbeOutcome) = video, concurrency = 4) {
  const events: Record<string, unknown>[] = []
  const calls: ClipJob[] = []
  const probes: {url: string; args: readonly string[]}[] = []
  const removed: string[] = [], folders: string[] = [], history: string[] = []
  let running = 0
  let peak = 0
  const deps = {
    ensureYtDlp: async () => 'yt-dlp', findFfmpeg: async () => 'ffmpeg' as string | undefined,
    prepareRuntime: async () => {},
    probe: async (_: string, url: string, _s?: AbortSignal, _o?: unknown, args: readonly string[] = []) => {
      probes.push({url, args})
      return typeof outcome === 'function' ? outcome(url) : outcome
    },
    probeVideo: async (_: string, url: string, _s?: AbortSignal, _o?: unknown, args: readonly string[] = []) => {
      probes.push({url, args})
      return {...video, info: {...info, title: 'Title of ' + url}, infoJsonPath: '/tmp/' + url.split('/').pop() + '.json'}
    },
    downloadClip: async (job: ClipJob) => {
      calls.push(job)
      running++; peak = Math.max(peak, running)
      job.onProgress({downloaded: 50, total: 100, speed: 10})
      await sleep(5)
      running--
      return path.join(job.outDir, `clip-${calls.length}.mp4`)
    },
    createBatchDirectory: (parent: string, name: string) => { folders.push(name); return path.join(parent, name) },
    addToHistory: (url: string) => { history.push(url); return history },
    removeMetadata: async (file: string) => { removed.push(file) },
  }
  const session = new PremiereSession(event => events.push(event), deps, concurrency)
  return {session, deps, events, calls, probes, removed, folders, history, peak: () => peak}
}
const outDir = path.resolve('media')

test('single link downloads straight away and reuses the probe metadata', async () => {
  const f = fixture()
  await f.session.start('https://example.com/1', outDir)
  assert.equal(f.probes.length, 1)
  assert.ok(f.probes[0]!.args.includes('-S'), 'probe selects formats so the download needs no second extraction')
  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0]!.infoJsonPath, video.infoJsonPath)
  assert.equal(f.events.some(e => e.type === 'choices'), false)
  assert.equal(f.events.filter(e => e.type === 'file').length, 1)
  assert.equal(f.events.at(-1)!.type, 'done')
  assert.equal(f.history.length, 1)
  assert.deepEqual(f.removed, [video.infoJsonPath])
  await f.session.dispose()
})

test('multiple links run in parallel, each probed exactly once, into one named folder', async () => {
  const f = fixture(url => ({...video, info: {...info, title: url}, infoJsonPath: `/tmp/${url.split('/').pop()}.json`}), 3)
  const links = [1, 2, 3, 4, 5].map(n => `https://example.com/${n}`)
  await f.session.start(links.join('\n'), outDir, 'my-batch')
  assert.deepEqual(f.folders, ['my-batch'])
  assert.equal(f.probes.length, 5)
  assert.equal(f.calls.length, 5)
  assert.equal(f.peak(), 3, 'respects the concurrency limit')
  assert.ok(f.calls.every(c => c.outDir === path.join(outDir, 'my-batch')))
  assert.deepEqual(f.calls.map(c => c.infoJsonPath).sort(), links.map(l => `/tmp/${l.split('/').pop()}.json`).sort())
  const done = f.events.find(e => e.type === 'done')!
  assert.equal(done.count, 5)
  assert.equal(f.events.filter(e => e.type === 'clip').at(-1)!.label, '5/5 ready')
  await f.session.dispose()
})

test('playlists inside a batch expand into parallel clips', async () => {
  const f = fixture(url => url.endsWith('/list')
    ? {kind: 'playlist', playlist: {title: 'Playlist', entries}}
    : {...video, infoJsonPath: '/tmp/other.json'})
  await f.session.start('https://example.com/list https://example.com/other', outDir, 'mixed')
  assert.equal(f.calls.length, 4)
  assert.deepEqual(f.calls.map(c => c.url).sort(), [...entries.map(e => e.url), 'https://example.com/other'].sort())
  assert.equal(f.events.find(e => e.type === 'done')!.count, 4)
  await f.session.dispose()
})

test('single playlist link offers the picker, then downloads the choice', async () => {
  const f = fixture({kind: 'playlist', playlist: {title: 'Playlist', entries}})
  await f.session.start('https://example.com/list', outDir)
  assert.equal(f.events.at(-1)!.type, 'playlist')
  assert.equal(f.calls.length, 0)
  await f.session.select(-1)
  assert.deepEqual(f.calls.map(c => c.url), entries.map(e => e.url))
  assert.equal(f.events.find(e => e.type === 'done')!.count, 3)
  await f.session.dispose()
  const one = fixture({kind: 'playlist', playlist: {title: 'Playlist', entries}})
  await one.session.start('https://example.com/list', outDir)
  await one.session.select(1)
  assert.deepEqual(one.calls.map(c => c.url), [entries[1]!.url])
  await one.session.dispose()
})

test('expired metadata retries with a fresh extraction; cancellation prevents retry', async () => {
  const f = fixture()
  const original = f.deps.downloadClip
  f.deps.downloadClip = async job => { if (job.infoJsonPath === video.infoJsonPath) throw new Error('expired'); return original(job) }
  await f.session.start('https://example.com/1', outDir)
  assert.equal(f.calls.at(-1)!.infoJsonPath, '/tmp/1.json')
  assert.equal(f.events.at(-1)!.type, 'done')
  await f.session.dispose()

  const cancelled = fixture()
  let attempts = 0
  cancelled.deps.downloadClip = async () => { attempts++; cancelled.session.controller.abort(); throw new Error('cancelled') }
  await assert.rejects(cancelled.session.start('https://example.com/1', outDir))
  assert.equal(attempts, 1)
  assert.equal(cancelled.events.filter(e => e.type === 'file').length, 0)
  await cancelled.session.dispose()
})

test('partial batch failure keeps the finished files and reports what failed', async () => {
  const f = fixture({kind: 'playlist', playlist: {title: 'Playlist', entries}})
  const original = f.deps.downloadClip
  f.deps.downloadClip = async job => { if (job.url.endsWith('/2')) throw new Error('blocked'); return original(job) }
  await f.session.start('https://example.com/list', outDir)
  await assert.rejects(f.session.select(-1), /2 of 3 clips ready · 1 failed: blocked/)
  assert.equal(f.events.filter(e => e.type === 'file').length, 2)
  assert.equal(f.events.filter(e => e.type === 'done').length, 0)
  await f.session.dispose()
})

test('the FFmpeg runtime installs while links are read, and its failure is reported', async () => {
  const f = fixture()
  let order: string[] = []
  f.deps.prepareRuntime = async () => { order.push('runtime'); await sleep(5); order.push('runtime-done') }
  const probe = f.deps.probe
  f.deps.probe = async (...args) => { order.push('probe'); return probe(...args) }
  await f.session.start('https://example.com/1', outDir)
  assert.deepEqual(order.slice(0, 2), ['runtime', 'probe'])
  await f.session.dispose()

  const broken = fixture()
  broken.deps.prepareRuntime = async () => { throw new Error('no converter') }
  await assert.rejects(broken.session.start('https://example.com/1', outDir), /no converter/)
  await broken.session.dispose()
})

test('rejects invalid URLs, relative directories and out-of-state selections', async () => {
  for (const url of ['file:///secret', 'https://name:password@example.com']) {
    const f = fixture()
    await assert.rejects(f.session.start(url, outDir))
    await f.session.dispose()
  }
  const f = fixture()
  await assert.rejects(f.session.start('https://example.com/1', '../media'))
  await assert.rejects(f.session.select(0))
  await f.session.dispose()
})
