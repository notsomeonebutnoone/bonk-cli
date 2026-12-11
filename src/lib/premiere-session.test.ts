import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import {PremiereSession, premiereChoice} from './premiere-session.js'
import {type ProbeOutcome, type DownloadChoice} from './ytdlp.js'

const info = {title: 'A clip', duration: 30, formats: [
  {format_id: 'hd', height: 1080, vcodec: 'avc1', acodec: 'aac', filesize: 1000},
  {format_id: 'sd', height: 720, vcodec: 'avc1', acodec: 'aac', filesize: 500},
]}
const video = {kind: 'video' as const, info, infoJsonPath: '/tmp/bonk-first.json'}
const entries = [1, 2].map(n => ({id: String(n), title: `Clip ${n}`, url: `https://example.com/${n}`, duration: 30}))
function fixture(outcome: ProbeOutcome = video) {
  const events: Record<string, unknown>[] = []
  const calls: {url: string; infoJsonPath?: string; choice: DownloadChoice; outDir: string}[] = []
  const removed: string[] = [], folders: string[] = [], history: string[] = []
  const deps = {
    ensureYtDlp: async () => 'yt-dlp', findFfmpeg: async () => 'ffmpeg',
    probe: async () => outcome,
    probeVideo: async (_: string, url: string) => ({...video, infoJsonPath: '/tmp/' + url.split('/').pop() + '.json'}),
    download: async (opts: typeof calls[number]) => { calls.push(opts); return path.join(opts.outDir, `clip-${calls.length}.mp4`) },
    createBatchDirectory: (parent: string, name: string) => { folders.push(name); return path.join(parent, name) },
    addToHistory: (url: string) => { history.push(url); return history },
    removeMetadata: async (file: string) => { removed.push(file) },
  }
  const session = new PremiereSession(event => events.push(event), deps)
  return {session, deps, events, calls, removed, folders, history}
}
const outDir = path.resolve('media')

test('Premiere quality has no height cap or H.264/AAC source restriction, including 8K', () => {
  const choice = premiereChoice({...info, formats: [...info.formats,
    {format_id: '8k', height: 4320, vcodec: 'av01', acodec: 'none', filesize: 8000}]})
  const selector = choice.args[choice.args.indexOf('-f') + 1]!
  assert.ok(selector.startsWith('ba+bv*'))
  assert.ok(!/height|vcodec|acodec/.test(selector))
  assert.equal(choice.args[choice.args.indexOf('-S') + 1], 'res,fps')
  assert.ok(choice.args.includes('--format-sort-force'))
  assert.equal(choice.premiereEncode, true)
})

test('mixed playlists select video and audio quality independently for every clip', async () => {
  const f = fixture({kind: 'playlist', playlist: {title: 'Mixed', entries}})
  const probeVideo = f.deps.probeVideo
  f.deps.probeVideo = async (tool, url) => {
    const result = await probeVideo(tool, url)
    if (url.endsWith('/2')) result.info = {...info, formats: [
      {format_id: 'audio', height: 0, vcodec: 'none', acodec: 'opus', filesize: 500}]}
    return result
  }
  await f.session.start('https://example.com/list', outDir)
  await f.session.select(-1)
  await f.session.download(0)
  assert.equal(f.calls[0]!.choice.kind, 'video')
  assert.equal(f.calls[1]!.choice.kind, 'audio')
  assert.equal(f.calls[1]!.choice.args[1], 'ba/b')
  await f.session.dispose()
})
test('single link requests automatic best quality, then reuses metadata', async () => {
  const f = fixture()
  await f.session.start('https://example.com/1', outDir)
  assert.equal(f.calls.length, 0)
  assert.equal(f.events.find(e => e.type === 'choices')!.autoSelect, 0)
  await f.session.download(0)
  assert.equal(f.calls[0]!.infoJsonPath, video.infoJsonPath)
  assert.equal(f.events.filter(e => e.type === 'file').length, 1)
  assert.equal(f.history.length, 1)
  await f.session.dispose()
  assert.deepEqual(f.removed, [video.infoJsonPath])
})
test('playlist picker supports selecting a clip and going back to download all', async () => {
  const f = fixture({kind: 'playlist', playlist: {title: 'Playlist', entries}})
  await f.session.start('https://example.com/list', outDir)
  assert.equal(f.events.at(-1)!.type, 'playlist')
  await f.session.select(1)
  f.session.back()
  assert.equal(f.events.at(-1)!.type, 'playlist')
  await f.session.select(-1)
  await f.session.download(0)
  assert.deepEqual(f.calls.map(c => c.url), entries.map(e => e.url))
  assert.deepEqual(f.calls[0]!.choice, f.calls[1]!.choice)
  await f.session.dispose()
})
test('multiple links expand playlists, create one named folder and reuse quality', async () => {
  const f = fixture({kind: 'playlist', playlist: {title: 'Playlist', entries}})
  await f.session.start('https://example.com/list https://example.com/other', outDir, 'my-batch')
  assert.deepEqual(f.folders, ['my-batch'])
  assert.equal(f.events.at(-1)!.type, 'choices')
  await f.session.download(0)
  assert.equal(f.calls.length, 4)
  assert.ok(f.calls.every(c => c.outDir === path.join(outDir, 'my-batch')))
  for (const call of f.calls) assert.deepEqual(call.choice, f.calls[0]!.choice)
  await f.session.dispose()
})
test('expired metadata retries fresh extraction; cancellation prevents retry', async () => {
  const f = fixture()
  const original = f.deps.download
  f.deps.download = async opts => { if (opts.infoJsonPath) throw new Error('expired'); return original(opts) }
  await f.session.start('https://example.com/1', outDir)
  await f.session.download(0)
  assert.equal(f.calls[0]!.infoJsonPath, undefined)
  await f.session.dispose()
  const cancelled = fixture()
  let attempts = 0
  cancelled.deps.download = async () => { attempts++; cancelled.session.controller.abort(); throw new Error('cancelled') }
  await cancelled.session.start('https://example.com/1', outDir)
  await assert.rejects(cancelled.session.download(0))
  assert.equal(attempts, 1)
  assert.equal(cancelled.events.filter(e => e.type === 'file').length, 0)
  await cancelled.session.dispose()
})
test('partial batch failure preserves completed file events and does not report done', async () => {
  const f = fixture({kind: 'playlist', playlist: {title: 'Playlist', entries}})
  const original = f.deps.download
  f.deps.download = async opts => { if (opts.url.endsWith('/2')) throw new Error('failed'); return original(opts) }
  await f.session.start('https://example.com/list', outDir)
  await f.session.select(-1)
  await assert.rejects(f.session.download(0), /failed/)
  assert.equal(f.events.filter(e => e.type === 'file').length, 1)
  assert.equal(f.events.filter(e => e.type === 'done').length, 0)
  await f.session.dispose()
})
test('rejects invalid URLs, relative directories and out-of-state selections', async () => {
  for (const url of ['file:///secret', 'https://name:password@example.com']) {
    const f = fixture()
    await assert.rejects(f.session.start(url, outDir))
    await f.session.dispose()
  }
  const f = fixture()
  await assert.rejects(f.session.start('https://example.com/1', '../media'))
  await assert.rejects(f.session.download(0))
  await f.session.dispose()
})
