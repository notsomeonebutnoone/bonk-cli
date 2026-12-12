import {spawn, type ChildProcess} from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {baseYtDlpArgs, sanitizeFilename, type VideoInfo} from './ytdlp.js'

/**
 * Fast path for Premiere: every link runs as its own job, jobs run in parallel,
 * the video and audio streams of one clip download at the same time, and one
 * ffmpeg pass writes the final MP4 (stream copy whenever the codecs allow it).
 */

/**
 * Highest resolution and frame rate first. Among formats that tie on those,
 * prefer H.264 + AAC so the common case (YouTube up to 1080p, most social sites)
 * needs no re-encode at all. VP9/AV1 is only picked when it is the only way to
 * get the top resolution (YouTube 1440p/4K/8K).
 */
export const PREMIERE_FORMAT_ARGS = [
  '-f', 'bv*+ba/b',
  '-S', 'res,fps,vcodec:h264,acodec:aac',
  '--format-sort-force',
] as const

type RawFormat = {
  format_id?: string
  vcodec?: string | null
  acodec?: string | null
  height?: number | null
  ext?: string
}

export type DownloadPlan =
  | {kind: 'audio'}
  | {kind: 'video'; formats: string[]; height?: number}

/** Read the format(s) yt-dlp selected during the probe (`-J` with PREMIERE_FORMAT_ARGS). */
export function planFromInfo(info: VideoInfo & RawFormat & {requested_formats?: RawFormat[]}): DownloadPlan {
  const requested = info.requested_formats?.length ? info.requested_formats : [info]
  // yt-dlp marks known audio-only formats with vcodec "none"; unknown (direct links) may still be video.
  if (requested.every(f => f.vcodec === 'none')) return {kind: 'audio'}
  const video = requested.find(f => f.vcodec !== 'none')
  const ids = requested.map(f => f.format_id).filter((id): id is string => !!id)
  // A single format id means a muxed file (video + audio already together).
  return {kind: 'video', formats: [...new Set(ids)], height: video?.height ?? undefined}
}

// ---------------------------------------------------------------------------
// Small concurrency helpers

export function limiter(max: number) {
  let active = 0
  const queue: (() => void)[] = []
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>(resolve => queue.push(resolve))
    active++
    try {
      return await task()
    } finally {
      active--
      queue.shift()?.()
    }
  }
}

// ---------------------------------------------------------------------------
// Child processes

const children = new Set<ChildProcess>()
process.on('exit', () => { for (const child of children) child.kill('SIGTERM') })

function track(child: ChildProcess) {
  children.add(child)
  child.on('close', () => children.delete(child))
  return child
}

function run(cmd: string, args: string[], signal?: AbortSignal): Promise<{code: number | null; stderr: string; stdout: string}> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess
    try {
      child = track(spawn(cmd, args, {signal, windowsHide: true}))
    } catch (error) {
      reject(error)
      return
    }
    let stderr = ''
    let stdout = ''
    child.stdout?.on('data', chunk => (stdout += chunk))
    child.stderr?.on('data', chunk => (stderr = (stderr + chunk).slice(-20_000)))
    child.on('error', reject)
    child.on('close', code => resolve({code, stderr, stdout}))
  })
}

// ---------------------------------------------------------------------------
// H.264 encoder (only used when the source is VP9/AV1)

export type Encoder = {name: string; args: (height?: number) => string[]; parallel: number}

const X264: Encoder = {
  name: 'libx264',
  parallel: 1, // already uses every core
  args: () => ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p'],
}

function bitrate(height = 1080): number {
  if (height >= 4320) return 120
  if (height >= 2160) return 50
  if (height >= 1440) return 28
  if (height >= 1080) return 14
  return 8
}

function hardware(name: string, extra: string[]): Encoder {
  return {
    name,
    parallel: 2,
    args: height => {
      const mbps = bitrate(height)
      return ['-c:v', name, ...extra, '-b:v', `${mbps}M`, '-maxrate', `${Math.round(mbps * 1.5)}M`,
        '-bufsize', `${mbps * 2}M`, '-profile:v', 'high', '-pix_fmt', 'nv12']
    },
  }
}

export function encoderCandidates(platform = process.platform): Encoder[] {
  const nvenc = hardware('h264_nvenc', ['-preset', 'p4'])
  const qsv = hardware('h264_qsv', ['-preset', 'faster'])
  const amf = hardware('h264_amf', ['-quality', 'speed'])
  const vt = hardware('h264_videotoolbox', ['-allow_sw', '0'])
  if (platform === 'darwin') return [vt]
  if (platform === 'win32') return [nvenc, qsv, amf]
  return [nvenc]
}

const encoderCache = new Map<string, Promise<Encoder>>()

/** First hardware H.264 encoder that actually works on this machine, else libx264. */
export function pickEncoder(ffmpeg: string): Promise<Encoder> {
  const forced = process.env.BONK_ENCODER
  const key = `${ffmpeg}|${forced ?? ''}`
  let cached = encoderCache.get(key)
  if (!cached) {
    cached = (async () => {
      const candidates = forced === 'libx264' ? [] : encoderCandidates().filter(e => !forced || e.name === forced)
      for (const encoder of candidates) {
        const test = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
          'testsrc2=s=1280x720:r=30', '-frames:v', '5', ...encoder.args(720), '-f', 'null', '-'])
          .catch(() => ({code: 1}))
        if (test.code === 0) return encoder
      }
      return X264
    })()
    encoderCache.set(key, cached)
  }
  return cached
}

// ---------------------------------------------------------------------------
// Probing a downloaded stream

export type StreamInfo = {video?: string; audio?: string; mp4: boolean}

export async function streamInfo(ffmpeg: string, file: string): Promise<StreamInfo> {
  const {stderr} = await run(ffmpeg, ['-hide_banner', '-i', file]).catch(() => ({stderr: ''}))
  return {
    video: /Stream #\d+:\d+[^:]*: Video:\s*([a-z0-9_]+)/i.exec(stderr)?.[1]?.toLowerCase(),
    audio: /Stream #\d+:\d+[^:]*: Audio:\s*([a-z0-9_]+)/i.exec(stderr)?.[1]?.toLowerCase(),
    mp4: /Input #0,\s*mov,mp4/i.test(stderr),
  }
}

export const isH264 = (codec?: string) => !!codec && /^(h264|avc)/.test(codec)
export const isAac = (codec?: string) => !!codec && /^(aac|mp4a)/.test(codec)

export type MuxPlan = {copy: boolean; encodeVideo: boolean; encodeAudio: boolean}

/** What the final ffmpeg pass has to do for this set of input streams. */
export function muxPlan(inputs: StreamInfo[]): MuxPlan {
  const video = inputs.find(i => i.video)?.video
  const audio = inputs.find(i => i.audio && !i.video)?.audio ?? inputs.find(i => i.audio)?.audio
  const encodeVideo = !!video && !isH264(video)
  const encodeAudio = !!audio && !isAac(audio)
  return {copy: !encodeVideo && !encodeAudio, encodeVideo, encodeAudio}
}

// ---------------------------------------------------------------------------
// Downloading one format with yt-dlp (metadata already extracted)

export type StreamProgress = {downloaded: number; total?: number; speed?: number}

const PREFIX = 'BONK|'
const TEMPLATE = `${PREFIX}%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s`

function num(value?: string) {
  if (!value || value === 'NA' || value === 'None') return undefined
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : undefined
}

export function ytDlpError(stderr: string, fallback: string) {
  const line = stderr.split('\n').map(l => l.trim()).filter(l => l.startsWith('ERROR:')).at(-1)
  return line ? line.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/, '') : fallback
}

export function downloadFormat(opts: {
  ytdlp: string
  ffmpeg: string
  infoJsonPath: string
  formatId?: string
  extraArgs?: string[]
  outBase: string
  onProgress: (progress: StreamProgress) => void
  signal?: AbortSignal
}): Promise<string> {
  const args = [
    ...baseYtDlpArgs(),
    '--load-info-json', opts.infoJsonPath,
    ...(opts.formatId ? ['-f', opts.formatId] : []),
    ...(opts.extraArgs ?? []),
    '--no-playlist', '--no-warnings', '--newline', '--no-quiet', '--progress',
    '--progress-template', `download:${TEMPLATE}`,
    '--print', 'after_move:filepath', '--no-simulate',
    // HLS/DASH segment sites (Instagram, X, Vimeo…) fetch fragments in parallel.
    '--concurrent-fragments', '8',
    '--no-part', '--no-mtime', '--windows-filenames',
    '-o', `${opts.outBase}.%(ext)s`,
  ]
  if (opts.ffmpeg !== 'ffmpeg') args.push('--ffmpeg-location', opts.ffmpeg)
  return new Promise((resolve, reject) => {
    let child: ChildProcess
    try {
      child = track(spawn(opts.ytdlp, args, {signal: opts.signal, windowsHide: true}))
    } catch (error) {
      reject(error)
      return
    }
    let buffer = ''
    let stderr = ''
    let filepath = ''
    child.stdout!.on('data', (chunk: Buffer) => {
      buffer += chunk.toString()
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const raw of lines) {
        const line = raw.trim()
        if (line.startsWith(PREFIX)) {
          const [downloaded, total, estimate, speed] = line.slice(PREFIX.length).split('|')
          opts.onProgress({downloaded: num(downloaded) ?? 0, total: num(total) ?? num(estimate), speed: num(speed)})
        } else if (path.isAbsolute(line) || /^[A-Za-z]:[\\/]/.test(line)) {
          filepath = line
        }
      }
    })
    child.stderr!.on('data', chunk => (stderr = (stderr + chunk).slice(-20_000)))
    child.on('error', reject)
    child.on('close', async code => {
      if (opts.signal?.aborted) return reject(new Error('Download cancelled.'))
      if (code !== 0) return reject(new Error(ytDlpError(stderr, `yt-dlp exited with code ${code}`)))
      if (filepath) return resolve(filepath)
      const dir = path.dirname(opts.outBase)
      const hit = (await fs.readdir(dir).catch(() => [] as string[])).find(f => f.startsWith(path.basename(opts.outBase) + '.'))
      if (hit) resolve(path.join(dir, hit))
      else reject(new Error('Download finished but the file was not found.'))
    })
  })
}

// ---------------------------------------------------------------------------
// One ffmpeg pass: inputs → Premiere-ready MP4

export async function muxForPremiere(opts: {
  ffmpeg: string
  inputs: string[]
  output: string
  height?: number
  encodeSlot: <T>(task: () => Promise<T>) => Promise<T>
  onEncoding?: (encoder: string) => void
  signal?: AbortSignal
}): Promise<{output: string; plan: MuxPlan; encoder?: string}> {
  const infos = await Promise.all(opts.inputs.map(file => streamInfo(opts.ffmpeg, file)))
  const plan = muxPlan(infos)
  const videoIndex = infos.findIndex(i => i.video)
  if (videoIndex === -1) {
    // Turned out to be audio only (unlabelled direct link): keep it as AAC in .m4a.
    const audioIndex = infos.findIndex(i => i.audio)
    if (audioIndex === -1) throw new Error('The download has no video or audio stream.')
    const output = opts.output.replace(/\.mp4$/, '.m4a')
    const codec = isAac(infos[audioIndex]!.audio) ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000']
    const result = await run(opts.ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', opts.inputs[audioIndex]!,
      '-map', '0:a:0', ...codec, '-vn', '-dn', '-sn', output], opts.signal)
    if (result.code !== 0) throw new Error(result.stderr.trim().split('\n').at(-1) || `ffmpeg failed (exit ${result.code}).`)
    return {output, plan}
  }

  // Already a single H.264/AAC MP4: nothing to do.
  if (plan.copy && opts.inputs.length === 1 && infos[0]!.mp4) {
    await fs.rename(opts.inputs[0]!, opts.output)
    return {output: opts.output, plan}
  }

  const audioIndex = (() => {
    const separate = infos.findIndex((info, index) => index !== videoIndex && info.audio)
    return separate !== -1 ? separate : infos[videoIndex]!.audio ? videoIndex : -1
  })()
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin']
  for (const input of opts.inputs) args.push('-i', input)
  args.push('-map', `${videoIndex}:v:0`)
  if (audioIndex !== -1) args.push('-map', `${audioIndex}:a:0`)

  const finish = async (encoderArgs: string[], encoder?: string) => {
    const audioArgs = plan.encodeAudio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'] : ['-c:a', 'copy']
    // No +faststart: Premiere reads local files directly, and faststart costs a second full write.
    const result = await run(opts.ffmpeg, [...args, ...encoderArgs, ...audioArgs, '-dn', '-sn', opts.output], opts.signal)
    if (opts.signal?.aborted) throw new Error('Download cancelled.')
    if (result.code !== 0) throw new Error(result.stderr.trim().split('\n').at(-1) || `ffmpeg failed (exit ${result.code}).`)
    return {output: opts.output, plan, encoder}
  }

  if (!plan.encodeVideo) return finish(['-c:v', 'copy'])

  const encoder = await pickEncoder(opts.ffmpeg)
  return opts.encodeSlot(async () => {
    opts.onEncoding?.(encoder.name)
    try {
      return await finish(encoder.args(opts.height), encoder.name)
    } catch (error) {
      if (encoder === X264 || opts.signal?.aborted) throw error
      // Hardware encoder refused this clip (size/profile limits) — software fallback.
      await fs.rm(opts.output, {force: true}).catch(() => {})
      opts.onEncoding?.(X264.name)
      return finish(X264.args(opts.height), X264.name)
    }
  })
}

// ---------------------------------------------------------------------------
// Final names

const reserved = new Set<string>()

/** Rename to "<title>.<ext>" without two parallel jobs claiming the same name. */
export async function claimName(current: string, outDir: string, title: string | undefined, ext: string): Promise<string> {
  const base = sanitizeFilename(title || path.parse(current).name)
  for (let n = 0; ; n++) {
    const target = path.join(outDir, n ? `${base} (${n}).${ext}` : `${base}.${ext}`)
    const key = path.resolve(target).toLowerCase()
    if (reserved.has(key)) continue
    reserved.add(key)
    const exists = await fs.access(target).then(() => true, () => false)
    if (exists) {
      reserved.delete(key)
      continue
    }
    try {
      await fs.rename(current, target)
      return target
    } finally {
      reserved.delete(key)
    }
  }
}

export function token(outDir: string) {
  return path.join(outDir, `bonk-${randomUUID().slice(0, 12)}`)
}

// ---------------------------------------------------------------------------
// One clip: parallel stream downloads → one ffmpeg pass → titled MP4

export const AUDIO_ONLY_ARGS = ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0']

export type ClipJob = {
  ytdlp: string
  ffmpeg: string
  url: string
  info: VideoInfo
  infoJsonPath: string
  outDir: string
  title?: string
  encodeSlot: <T>(task: () => Promise<T>) => Promise<T>
  onProgress: (progress: StreamProgress) => void
  onStatus: (message: string) => void
  signal: AbortSignal
}

export async function downloadClip(job: ClipJob): Promise<string> {
  const plan = planFromInfo(job.info)
  const base = token(job.outDir)
  const controller = new AbortController()
  const abort = () => controller.abort()
  job.signal.addEventListener('abort', abort, {once: true})
  try {
    if (plan.kind === 'audio') {
      const file = await downloadFormat({
        ytdlp: job.ytdlp, ffmpeg: job.ffmpeg, infoJsonPath: job.infoJsonPath, extraArgs: AUDIO_ONLY_ARGS,
        outBase: base, onProgress: job.onProgress, signal: controller.signal,
      })
      return await claimName(file, job.outDir, job.title, path.extname(file).slice(1) || 'mp3')
    }
    const streams = plan.formats.length ? plan.formats : [undefined]
    const state: StreamProgress[] = streams.map(() => ({downloaded: 0}))
    const report = () => job.onProgress({
      downloaded: state.reduce((sum, s) => sum + s.downloaded, 0),
      total: state.every(s => s.total) ? state.reduce((sum, s) => sum + (s.total ?? 0), 0) : undefined,
      speed: state.reduce((sum, s) => sum + (s.speed ?? 0), 0) || undefined,
    })
    // Video and audio download side by side; if one fails the other stops.
    const files = await Promise.all(streams.map((formatId, index) => downloadFormat({
      ytdlp: job.ytdlp, ffmpeg: job.ffmpeg, infoJsonPath: job.infoJsonPath, formatId,
      outBase: `${base}.${index}`, signal: controller.signal,
      onProgress: progress => { state[index] = progress; report() },
    }).catch(error => { controller.abort(); throw error })))
    job.onStatus('making it Premiere-ready…')
    const {output} = await muxForPremiere({
      ffmpeg: job.ffmpeg, inputs: files, output: `${base}.mp4`, height: plan.height,
      encodeSlot: job.encodeSlot, signal: controller.signal,
      onEncoding: name => job.onStatus(`converting to H.264 (${name})…`),
    })
    return await claimName(output, job.outDir, job.title, path.extname(output).slice(1))
  } catch (error) {
    if (job.signal.aborted) throw new Error('Download cancelled.')
    throw error
  } finally {
    job.signal.removeEventListener('abort', abort)
    const prefix = path.basename(base) + '.'
    const leftovers = (await fs.readdir(job.outDir).catch(() => [] as string[])).filter(f => f.startsWith(prefix))
    await Promise.allSettled(leftovers.map(f => fs.rm(path.join(job.outDir, f), {force: true})))
  }
}
