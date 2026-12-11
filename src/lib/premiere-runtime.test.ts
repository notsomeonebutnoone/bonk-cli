import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {installMediaRuntime, validateRuntimeAsset} from './premiere-runtime.js'

const binary = Buffer.from('fixture binary, never executed')
const compressed = gzipSync(binary)
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const asset = {url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-win32-x64.gz',
  sha256: sha(compressed), binarySha256: sha(binary)}
test('media runtime validates source and hashes before accepting a manifest', () => {
  validateRuntimeAsset(asset)
  assert.throws(() => validateRuntimeAsset({...asset, url: 'https://example.com/binary'}))
  assert.throws(() => validateRuntimeAsset({...asset, binarySha256: '../file'}))
})
test('runtime installs a verified download, then reuses its verified cache', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bonk-runtime-test-'))
  let requests = 0
  const fetchAsset = (async () => { requests++; return new Response(compressed) }) as typeof fetch
  try {
    const file = await installMediaRuntime(asset, directory, () => {}, new AbortController().signal, fetchAsset)
    assert.deepEqual(await fs.readFile(file), binary)
    await installMediaRuntime(asset, directory, () => {}, new AbortController().signal, fetchAsset)
    assert.equal(requests, 1)
    await fs.writeFile(file, 'corrupt cache')
    await installMediaRuntime(asset, directory, () => {}, new AbortController().signal, fetchAsset)
    assert.equal(requests, 2)
  } finally { await fs.rm(directory, {recursive: true, force: true}) }
})
test('runtime rejects corrupted downloads and cleans temporary files', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bonk-runtime-test-'))
  const fetchAsset = (async () => new Response(gzipSync(Buffer.from('tampered')))) as typeof fetch
  try {
    await assert.rejects(installMediaRuntime(asset, directory, () => {}, new AbortController().signal, fetchAsset), /verification failed/)
    assert.deepEqual(await fs.readdir(directory), [])
  } finally { await fs.rm(directory, {recursive: true, force: true}) }
})
