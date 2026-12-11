import fs from 'node:fs/promises'
import path from 'node:path'
import {createBatchDirectory, parseLinks} from './batch.js'
import {addToHistory} from './history.js'
import * as engine from './ytdlp.js'

type Emit = (event: Record<string, unknown>) => void
type Dependencies = Pick<typeof engine, 'probe' | 'probeVideo' | 'ensureYtDlp' | 'findFfmpeg' | 'download'> & {
  createBatchDirectory: typeof createBatchDirectory
  addToHistory: typeof addToHistory
  removeMetadata: (file: string) => Promise<unknown>
}
const defaults: Dependencies = {...engine, createBatchDirectory, addToHistory,
  removeMetadata: file => fs.rm(file, {force: true})}

/** Premiere selects source quality without the CLI's resolution or codec preferences. */
export function premiereChoice(info: engine.VideoInfo): engine.DownloadChoice {
  const formats = info.formats ?? []
  const audioOnly = formats.length > 0 && formats.every(f => f.vcodec === 'none')
  return audioOnly
    ? {kind: 'audio', label: 'best audio · mp3', premiereEncode: false,
      args: ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0']}
    : {kind: 'video', label: 'highest resolution + best audio', premiereEncode: true,
      // Audio first: retain bestaudio even when the best video already contains audio.
      args: ['-f', 'ba+bv*/b/bv*', '-S', 'res,fps', '--format-sort-force', '--merge-output-format', 'mkv']}
}

/** Uses the CLI's probe, batch folders and download engine. */
export class PremiereSession {
  private ytdlp = ''
  private links: string[] = []
  private entries: engine.PlaylistEntry[] = []
  private selected: engine.PlaylistEntry[] = []
  private first?: engine.ProbeResult
  private choices: engine.DownloadChoice[] = []
  private metadata = new Set<string>()
  private outDir = ''
  private phase = 'input'
  private playlistTitle = ''
  readonly controller = new AbortController()

  constructor(private emit: Emit, private deps: Dependencies = defaults) {}
  private status = (message: string) => this.emit({type: 'status', message})
  private remember<T extends engine.ProbeResult>(result: T): T {
    this.metadata.add(result.infoJsonPath)
    return result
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
    this.ytdlp = await this.deps.ensureYtDlp(this.status, this.controller.signal)
    this.entries = []
    for (const [index, link] of this.links.entries()) {
      this.status(this.links.length > 1 ? `reading link ${index + 1}/${this.links.length}…` : 'reading the room…')
      const result = await this.deps.probe(this.ytdlp, link, this.controller.signal, this.status)
      this.controller.signal.throwIfAborted()
      if (result.kind === 'playlist') {
        this.entries.push(...result.playlist.entries)
        this.playlistTitle = result.playlist.title
      } else {
        this.remember(result)
        this.entries.push({id: String(index), url: link, title: result.info.title, duration: result.info.duration})
        if (this.links.length === 1) {
          this.first = result
          this.selected = this.entries
          this.showChoices()
          return
        }
      }
    }
    if (this.links.length > 1) await this.select(-1)
    else this.showPlaylist()
  }
  private showPlaylist() {
    this.phase = 'playlist'
    this.emit({type: 'playlist', title: this.playlistTitle, entries: this.entries})
  }
  async select(index: number) {
    if (!['playlist', 'probing'].includes(this.phase)) throw new Error('No playlist is ready.')
    if (!Number.isInteger(index) || index < -1 || index >= this.entries.length) throw new Error('Choose an available clip.')
    this.selected = index === -1 ? [...this.entries] : [this.entries[index]!]
    if (!this.selected.length) throw new Error('No available clips.')
    this.phase = 'probing'
    this.emit({type: 'phase', phase: this.phase})
    this.status(index === -1 ? 'sizing up the whole playlist…' : 'locking onto that clip…')
    this.first = this.remember(await this.deps.probeVideo(this.ytdlp, this.selected[0]!.url, this.controller.signal, this.status))
    this.showChoices()
  }
  private showChoices() {
    this.controller.signal.throwIfAborted()
    this.phase = 'choices'
    this.choices = [premiereChoice(this.first!.info)]
    this.emit({type: 'choices', title: this.selected.length > 1 ? `${this.selected.length} clips` : this.first!.info.title,
      uploader: this.first!.info.uploader, duration: this.first!.info.duration,
      choices: this.choices.map(({label, kind}) => ({label, kind})), autoSelect: 0, outDir: this.outDir})
  }
  back() {
    if (this.phase === 'choices' && this.entries.length > 1 && this.links.length === 1) this.showPlaylist()
    else throw new Error('Return to the link screen to start again.')
  }
  setDirectory(directory: string) {
    if (this.links.length > 1 || !['choices', 'playlist'].includes(this.phase)) throw new Error('Cannot change this download folder now.')
    this.outDir = directory
  }
  async download(index: number) {
    if (this.phase !== 'choices' || !Number.isInteger(index) || !this.choices[index]) throw new Error('Choose an available format.')
    this.phase = 'downloading'
    this.emit({type: 'phase', phase: this.phase})
    const ffmpegLocation = await this.deps.findFfmpeg()
    if (!ffmpegLocation) throw new Error('ffmpeg is missing. Reinstall Bonk dependencies and try again.')
    for (const [index, entry] of this.selected.entries()) {
      this.controller.signal.throwIfAborted()
      this.emit({type: 'clip', current: index + 1, total: this.selected.length, title: entry.title})
      const result = index === 0 ? this.first! : this.remember(await this.deps.probeVideo(this.ytdlp, entry.url, this.controller.signal, this.status))
      const choice = premiereChoice(result.info)
      const base = {ytdlp: this.ytdlp, ffmpegLocation, url: entry.url, choice, outDir: this.outDir, title: result.info.title || entry.title}
      const handlers = {onStatus: this.status, onProcessing: () => this.status('making it Premiere-ready…'),
        onProgress: (progress: engine.DownloadProgress) => this.emit({type: 'progress', ...progress})}
      let filepath: string
      try {
        filepath = await this.deps.download({...base, infoJsonPath: result.infoJsonPath}, handlers, this.controller.signal)
      } catch (error) {
        this.controller.signal.throwIfAborted()
        this.status('refreshing the link…')
        filepath = await this.deps.download(base, handlers, this.controller.signal)
      }
      this.emit({type: 'file', filepath})
    }
    this.phase = 'done'
    this.emit({type: 'done', count: this.selected.length, outDir: this.outDir, history: this.deps.addToHistory(this.links.join(' '))})
  }
  async dispose() {
    this.controller.abort()
    await Promise.allSettled([...this.metadata].map(file => this.deps.removeMetadata(file)))
    this.metadata.clear()
  }
}
