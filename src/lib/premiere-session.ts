import fs from 'node:fs/promises'
import path from 'node:path'
import {createBatchDirectory, parseLinks} from './batch.js'
import {addToHistory} from './history.js'
import * as engine from './ytdlp.js'
import {downloadClip, limiter, PREMIERE_FORMAT_ARGS, type ClipJob, type StreamProgress} from './turbo.js'

type Emit = (event: Record<string, unknown>) => void
type Dependencies = Pick<typeof engine, 'probe' | 'probeVideo' | 'ensureYtDlp' | 'findFfmpeg'> & {
  downloadClip: (job: ClipJob) => Promise<string>
  createBatchDirectory: typeof createBatchDirectory
  addToHistory: typeof addToHistory
  removeMetadata: (file: string) => Promise<unknown>
  /** Installs the packaged FFmpeg on first run; runs while links are being read. */
  prepareRuntime: (status: (message: string) => void, signal: AbortSignal) => Promise<void>
}
export const defaultDependencies: Dependencies = {...engine, downloadClip, createBatchDirectory, addToHistory,
  removeMetadata: file => fs.rm(file, {force: true}), prepareRuntime: async () => {}}

/** How many clips download at once. Each clip runs its video and audio streams in parallel too. */
export const PREMIERE_CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.BONK_CONCURRENCY) || 4))

type Job = {url: string; title?: string; probed?: engine.ProbeResult; expand?: boolean}
type Track = StreamProgress & {active: boolean}

/**
 * Premiere panel session. Every link starts right away: links are read and
 * downloaded in parallel, and each finished file is handed to Premiere as soon
 * as it lands, while the rest keep going.
 */
export class PremiereSession {
  private ytdlp = ''
  private links: string[] = []
  private entries: engine.PlaylistEntry[] = []
  private metadata = new Set<string>()
  private outDir = ''
  private phase = 'input'
  private playlistTitle = ''
  private runtime?: Promise<void>
  readonly controller = new AbortController()

  constructor(private emit: Emit, private deps: Dependencies = defaultDependencies, private concurrency = PREMIERE_CONCURRENCY) {}
  private status = (message: string) => this.emit({type: 'status', message})
  private remember<T extends engine.ProbeResult>(result: T): T {
    this.metadata.add(result.infoJsonPath)
    return result
  }
  private async forget(file: string) {
    this.metadata.delete(file)
    await this.deps.removeMetadata(file)
  }

  async start(value: string, outDir: string, batchName?: string) {
    if (this.phase !== 'input') throw new Error('Return to the link screen before starting another download.')
    this.links = parseLinks(value)
    for (const link of this.links) {
      const url = new URL(link)
      if (url.username || url.password) throw new Error('Use media links without embedded credentials.')
    }
    if (typeof outDir !== 'string' || !path.isAbsolute(outDir)) throw new Error('Choose an absolute download folder.')
    this.outDir = this.links.length > 1 ? this.deps.createBatchDirectory(outDir, batchName || '') : outDir
    this.phase = 'probing'
    this.emit({type: 'phase', phase: this.phase, outDir: this.outDir})
    this.runtime = this.deps.prepareRuntime(this.status, this.controller.signal)
    this.runtime.catch(() => {}) // surfaced when the first clip needs FFmpeg
    this.ytdlp = await this.deps.ensureYtDlp(this.status, this.controller.signal)

    if (this.links.length > 1) {
      await this.run(this.links.map(url => ({url, expand: true})))
      return
    }
    this.status('reading the room…')
    const result = await this.deps.probe(this.ytdlp, this.links[0]!, this.controller.signal, this.status, PREMIERE_FORMAT_ARGS)
    this.controller.signal.throwIfAborted()
    if (result.kind === 'playlist') {
      this.entries = result.playlist.entries
      this.playlistTitle = result.playlist.title
      this.showPlaylist()
      return
    }
    await this.run([{url: this.links[0]!, title: result.info.title, probed: this.remember(result)}])
  }
  private showPlaylist() {
    this.phase = 'playlist'
    this.emit({type: 'playlist', title: this.playlistTitle, entries: this.entries})
  }
  async select(index: number) {
    if (this.phase !== 'playlist') throw new Error('No playlist is ready.')
    if (!Number.isInteger(index) || index < -1 || index >= this.entries.length) throw new Error('Choose an available clip.')
    const selected = index === -1 ? [...this.entries] : [this.entries[index]!]
    if (!selected.length) throw new Error('No available clips.')
    await this.run(selected.map(entry => ({url: entry.url, title: entry.title})))
  }
  back() {
    throw new Error('Return to the link screen to start again.')
  }
  setDirectory(directory: string) {
    if (this.links.length > 1 || this.phase !== 'playlist') throw new Error('Cannot change this download folder now.')
    this.outDir = directory
  }

  private async run(initial: Job[]) {
    const signal = this.controller.signal
    this.phase = 'downloading'
    this.emit({type: 'phase', phase: this.phase, outDir: this.outDir})
    const ffmpegReady = (async () => {
      await this.runtime
      const ffmpeg = await this.deps.findFfmpeg()
      if (!ffmpeg) throw new Error('ffmpeg is missing. Reinstall Bonk dependencies and try again.')
      return ffmpeg
    })()
    ffmpegReady.catch(() => {})

    const slot = limiter(this.concurrency)
    const encodeSlot = limiter(1)
    const tracks = new Map<number, Track>()
    const failures: string[] = []
    const tasks: Promise<void>[] = []
    let total = 0
    let done = 0
    let nextId = 0
    let lastEmit = 0
    const single = initial.length === 1 && !initial[0]!.expand

    const label = () => {
      const active = [...tracks.values()].filter(t => t.active).length
      return single ? undefined : `${done}/${total} ready${active ? ` · ${active} downloading` : ''}`
    }
    const clip = (title: string) => this.emit({type: 'clip', current: done, total, title, label: label()})
    const progress = (force = false) => {
      const now = Date.now()
      if (!force && now - lastEmit < 200) return
      lastEmit = now
      const all = [...tracks.values()]
      const active = all.filter(t => t.active)
      const downloadedBytes = all.reduce((sum, t) => sum + t.downloaded, 0)
      const totalBytes = all.every(t => t.total) ? all.reduce((sum, t) => sum + (t.total ?? 0), 0) : undefined
      const speed = active.reduce((sum, t) => sum + (t.speed ?? 0), 0) || undefined
      const eta = totalBytes && speed ? Math.max(0, (totalBytes - downloadedBytes) / speed) : undefined
      this.emit({type: 'progress', downloadedBytes, totalBytes, speed, eta, part: 0, totalParts: 1})
    }

    const work = async (job: Job) => {
      let probed = job.probed
      if (!probed) {
        if (job.expand) {
          const result = await this.deps.probe(this.ytdlp, job.url, signal, this.status, PREMIERE_FORMAT_ARGS)
          if (result.kind === 'playlist') {
            total--
            for (const entry of result.playlist.entries) add({url: entry.url, title: entry.title})
            return
          }
          probed = this.remember(result)
        } else {
          probed = this.remember(await this.deps.probeVideo(this.ytdlp, job.url, signal, this.status, PREMIERE_FORMAT_ARGS))
        }
      }
      signal.throwIfAborted()
      const id = nextId++
      const track: Track = {downloaded: 0, active: true}
      tracks.set(id, track)
      const title = probed.info.title || job.title || 'video'
      clip(title)
      const ffmpeg = await ffmpegReady
      const attempt = (result: engine.ProbeResult) => this.deps.downloadClip({
        ytdlp: this.ytdlp, ffmpeg, url: job.url, info: result.info, infoJsonPath: result.infoJsonPath,
        outDir: this.outDir, title, encodeSlot, signal, onStatus: this.status,
        onProgress: update => { Object.assign(track, update); progress() },
      })
      let filepath: string
      try {
        filepath = await attempt(probed)
      } catch {
        signal.throwIfAborted()
        // Media links expire; extract again once before giving up.
        this.status('refreshing the link…')
        await this.forget(probed.infoJsonPath)
        probed = this.remember(await this.deps.probeVideo(this.ytdlp, job.url, signal, this.status, PREMIERE_FORMAT_ARGS))
        filepath = await attempt(probed)
      } finally {
        track.active = false
      }
      await this.forget(probed.infoJsonPath)
      done++
      if (track.total) track.downloaded = track.total
      this.emit({type: 'file', filepath})
      clip(title)
      progress(true)
    }
    const add = (job: Job) => {
      total++
      tasks.push(slot(() => work(job)).catch(error => {
        if (!signal.aborted) failures.push(error instanceof Error ? error.message : String(error))
      }))
    }

    initial.forEach(add)
    // Playlists inside a batch add jobs while others run, so drain until nothing is left.
    for (let i = 0; i < tasks.length; i++) await tasks[i]
    signal.throwIfAborted()
    if (failures.length) {
      this.phase = 'failed'
      if (!done) throw new Error(failures[0])
      throw new Error(`${done} of ${total} clips ready · ${failures.length} failed: ${failures[0]}`)
    }
    this.phase = 'done'
    this.emit({type: 'done', count: done, outDir: this.outDir, history: this.deps.addToHistory(this.links.join(' '))})
  }
  async dispose() {
    this.controller.abort()
    await Promise.allSettled([...this.metadata].map(file => this.deps.removeMetadata(file)))
    this.metadata.clear()
  }
}
