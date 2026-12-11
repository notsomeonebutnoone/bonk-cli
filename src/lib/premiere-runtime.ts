import fs from 'node:fs/promises'
import {createReadStream, createWriteStream} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash, randomUUID} from 'node:crypto'
import {Readable, Transform} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {createGunzip} from 'node:zlib'

export type RuntimeAsset = {url: string; sha256: string; binarySha256: string}

export function validateRuntimeAsset(asset: RuntimeAsset): void {
  if (!asset || !/^https:\/\/github\.com\/eugeneware\/ffmpeg-static\/releases\/download\//.test(asset.url)
    || !/^[a-f0-9]{64}$/.test(asset.sha256) || !/^[a-f0-9]{64}$/.test(asset.binarySha256)) {
    throw new Error('Invalid media runtime manifest. Reinstall Bonk from your original download.')
  }
}
async function digest(file: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

/** Download on the customer's machine; no FFmpeg binary is redistributed in the installer. */
export async function installMediaRuntime(
  asset: RuntimeAsset, directory: string, status: (message: string) => void, signal: AbortSignal,
  fetchAsset: typeof fetch = fetch,
): Promise<string> {
  validateRuntimeAsset(asset)
  const binary = path.join(directory, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  if (await digest(binary).catch(() => '') === asset.binarySha256) return binary
  await fs.mkdir(directory, {recursive: true})
  const temporary = path.join(directory, `download-${randomUUID()}.tmp`)
  status('first run — installing the media converter…')
  try {
    const response = await fetchAsset(asset.url, {signal})
    if (!response.ok || !response.body) throw new Error(`Could not download the media converter (${response.status}). Check your connection and retry.`)
    const compressedHash = createHash('sha256')
    const meter = new Transform({transform(chunk, _encoding, callback) { compressedHash.update(chunk); callback(null, chunk) }})
    await pipeline(Readable.fromWeb(response.body as never), meter, createGunzip(), createWriteStream(temporary, {flags: 'wx'}), {signal})
    if (compressedHash.digest('hex') !== asset.sha256 || await digest(temporary) !== asset.binarySha256) {
      throw new Error('Media converter verification failed. No downloaded program was run. Retry or contact support.')
    }
    await fs.chmod(temporary, 0o755)
    await fs.rename(temporary, binary)
    return binary
  } finally { await fs.rm(temporary, {force: true}).catch(() => {}) }
}

export async function ensurePackagedRuntime(status: (message: string) => void, signal: AbortSignal): Promise<void> {
  const manifestPath = process.env.BONK_RUNTIME_MANIFEST
  if (!manifestPath) return
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as Record<string, RuntimeAsset>
  const key = `${process.platform}-${process.arch}`
  const asset = manifest[key]
  if (!asset) throw new Error(`This Bonk package has no media converter for ${key}.`)
  const directory = path.join(os.homedir(), '.bonk', 'runtime', asset.binarySha256)
  await installMediaRuntime(asset, directory, status, signal)
  const pathKey = Object.keys(process.env).find(key => key.toLowerCase() === 'path') || 'PATH'
  process.env[pathKey] = `${directory}${path.delimiter}${process.env[pathKey] || ''}`
}
