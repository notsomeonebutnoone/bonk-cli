import fs from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash, randomBytes} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {execFileSync} from 'node:child_process'
import {themes, LOGO_ART} from '../../dist/premiere-assets.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// One version source: the CEP manifest. Bump ExtensionBundleVersion there to release.
const manifestSource = await fs.readFile(path.join(root, 'premiere/panel/CSXS/manifest.xml'), 'utf8')
const version = manifestSource.match(/ExtensionBundleVersion="(\d+\.\d+\.\d+)"/)?.[1]
if (!version) throw new Error('premiere/panel/CSXS/manifest.xml has no ExtensionBundleVersion.')
const release = path.join(root, 'release')
const cache = path.join(release, 'cache')
const output = path.join(release, 'downloads')
const privateDir = path.join(root, '.release-private')
await Promise.all([cache, output, privateDir].map(folder => fs.mkdir(folder, {recursive: true})))
// downloads/ is generated: clear it so an old version never ships or lands in SHA256SUMS.
await fs.rm(output, {recursive: true, force: true})
await fs.mkdir(output, {recursive: true})
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
async function get(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Download failed: ${response.status} ${url}`)
  return Buffer.from(await response.arrayBuffer())
}
async function cached(name, url) {
  const file = path.join(cache, name)
  try { return await fs.readFile(file) } catch {
    console.log(`Downloading ${name}`)
    const bytes = await get(url)
    await fs.writeFile(file, bytes)
    return bytes
  }
}
const signer = path.join(cache, 'ZXPSignCmd.exe')
await cached('ZXPSignCmd.exe', 'https://raw.githubusercontent.com/Adobe-CEP/CEP-Resources/master/ZXPSignCMD/4.1.3/x64/ZXPSignCmd.exe')
const credentialsFile = path.join(privateDir, 'signing.json')
let credentials
try { credentials = JSON.parse(await fs.readFile(credentialsFile, 'utf8')) } catch {
  credentials = {password: randomBytes(32).toString('hex')}
  await fs.writeFile(credentialsFile, JSON.stringify(credentials), {mode: 0o600, flag: 'wx'})
}
const certificate = path.join(privateDir, 'bonk.p12')
try { if (!(await fs.stat(certificate)).size) throw new Error('Empty certificate') } catch {
  const openssl = process.env.BONK_OPENSSL || 'C:/Program Files/Git/usr/bin/openssl.exe'
  const passFile = path.join(privateDir, 'password.txt')
  await fs.writeFile(passFile, credentials.password, {mode: 0o600})
  try {
    execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '3650', '-nodes',
      '-subj', '/CN=chiragvenkatesh.com/O=Bonk', '-keyout', path.join(privateDir, 'key.pem'), '-out', path.join(privateDir, 'certificate.pem')], {stdio: 'pipe'})
    execFileSync(openssl, ['pkcs12', '-export', '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1', '-inkey', path.join(privateDir, 'key.pem'), '-in', path.join(privateDir, 'certificate.pem'),
      '-out', certificate, '-passout', `file:${passFile}`], {stdio: 'pipe'})
  } finally { await fs.rm(passFile, {force: true}) }
}

// Resolve the current Node 24 LTS and verify every archive against its published SHA256.
const releases = JSON.parse((await get('https://nodejs.org/dist/index.json')).toString())
const nodeVersion = releases.find(item => item.lts && item.version.startsWith('v24.')).version
const sums = (await get(`https://nodejs.org/dist/${nodeVersion}/SHASUMS256.txt`)).toString()
const inventory = {version, nodeVersion, assets: [], signerSha256: hash(await fs.readFile(signer))}
const nodeLicenses = new Map()
async function nodeRuntime(platform, arch) {
  const archive = `node-${nodeVersion}-${platform}-${arch}.${platform === 'win' ? 'zip' : 'tar.gz'}`
  const bytes = await cached(archive, `https://nodejs.org/dist/${nodeVersion}/${archive}`)
  const expected = sums.split('\n').find(line => line.endsWith('  ' + archive))?.split(/\s+/)[0]
  if (!expected || hash(bytes) !== expected) throw new Error(`Node checksum failed: ${archive}`)
  const directory = path.join(cache, `node-${nodeVersion}-${platform}-${arch}`)
  const binary = path.join(directory, platform === 'win' ? 'node.exe' : 'bin/node')
  const prefix = `node-${nodeVersion}-${platform}-${arch}`
  execFileSync('tar', ['-xf', path.join(cache, archive), '-C', cache,
    `${prefix}/${platform === 'win' ? 'node.exe' : 'bin/node'}`, `${prefix}/LICENSE`], {stdio: 'pipe'})
  nodeLicenses.set(platform + arch, await fs.readFile(path.join(directory, 'LICENSE')))
  inventory.assets.push({name: archive, sha256: expected, url: `https://nodejs.org/dist/${nodeVersion}/${archive}`})
  return binary
}

async function copyWorker(destination) {
  const visited = new Set()
  async function copy(name) {
    if (visited.has(name)) return
    if (!/^[\w.-]+\.js$/.test(name)) throw new Error('Invalid bundle dependency')
    visited.add(name)
    const code = await fs.readFile(path.join(root, 'dist', name), 'utf8')
    await fs.writeFile(path.join(destination, name), code)
    for (const match of code.matchAll(/(?:from\s*|import\s*)["']\.\/([^"']+\.js)["']/g)) await copy(match[1])
  }
  await fs.mkdir(destination, {recursive: true})
  await copy('premiere-worker.js')
  await fs.writeFile(path.join(destination, 'package.json'), '{"type":"module"}\n')
}

const stageRoot = await fs.mkdtemp(path.join(release, 'staging-'))
for (const target of ['windows', 'macos']) {
  const stage = path.join(stageRoot, target)
  await fs.mkdir(stage)
  await fs.cp(path.join(root, 'premiere/panel'), stage, {recursive: true})
  await copyWorker(path.join(stage, 'worker'))
  await fs.mkdir(path.join(stage, 'runtime'))
  await fs.mkdir(path.join(stage, 'licenses'))
  await fs.copyFile(path.join(root, 'LICENSE'), path.join(stage, 'licenses/Bonk-MIT.txt'))
  await fs.writeFile(path.join(stage, 'assets.json'), JSON.stringify({themes, logo: LOGO_ART}))
  const runtimes = {}, runtimeHashes = {}, media = {}
  const platforms = target === 'windows' ? [['win', 'win32', 'x64']] : [['darwin', 'darwin', 'x64'], ['darwin', 'darwin', 'arm64']]
  for (const [nodePlatform, platform, arch] of platforms) {
    const binary = await nodeRuntime(nodePlatform, arch)
    const name = `node-${platform}-${arch}${platform === 'win32' ? '.exe' : ''}`
    await fs.copyFile(binary, path.join(stage, 'runtime', name))
    runtimes[`${platform}-${arch}`] = `runtime/${name}`
    runtimeHashes[`${platform}-${arch}`] = hash(await fs.readFile(binary))
    await fs.writeFile(path.join(stage, 'licenses', `Node-${platform}-${arch}.txt`), nodeLicenses.get(nodePlatform + arch))
    const base = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1'
    const ffmpegName = `ffmpeg-${platform}-${arch}.gz`
    const compressed = await cached(ffmpegName, `${base}/${ffmpegName}`)
    media[`${platform}-${arch}`] = {url: `${base}/${ffmpegName}`, sha256: hash(compressed), binarySha256: hash(gunzipSync(compressed))}
    for (const suffix of ['LICENSE', 'README']) {
      const content = await cached(`${platform}-${arch}.${suffix}`, `${base}/${platform}-${arch}.${suffix}`)
      await fs.writeFile(path.join(stage, 'licenses', `FFmpeg-${platform}-${arch}.${suffix}.txt`), content)
    }
    inventory.assets.push({name: ffmpegName, ...media[`${platform}-${arch}`], includedInInstaller: false})
  }
  await fs.writeFile(path.join(stage, 'config.json'), JSON.stringify({packaged: true, runtimes, runtimeHashes}))
  await fs.writeFile(path.join(stage, 'runtime-manifest.json'), JSON.stringify(media, null, 2))
  await fs.copyFile(path.join(root, 'premiere/release/THIRD-PARTY-NOTICES.txt'), path.join(stage, 'THIRD-PARTY-NOTICES.txt'))
  const zxp = path.join(output, `Bonk-${version}-${target}.zxp`)
  const signedPackage = path.join(stageRoot, `Bonk-${version}-${target}.zxp`)
  console.log(`Signing ${path.basename(zxp)}`)
  try {
    execFileSync(signer, ['-sign', stage, signedPackage, certificate, credentials.password, '-tsa', 'http://timestamp.digicert.com'], {stdio: 'pipe', timeout: 180000})
  } catch (error) {
    // execFile errors include argv, which contains the certificate password.
    throw new Error('ZXP signing failed: ' + String(error.stdout || error.stderr || error.status).replaceAll(credentials.password, '[redacted]'))
  }
  await fs.access(signedPackage)
  const verification = execFileSync(signer, ['-verify', signedPackage, '-certinfo'], {encoding: 'utf8', timeout: 120000})
  if (!verification.includes('Signature verified successfully')) throw new Error('Adobe did not verify the new package signature.')
  await fs.copyFile(signedPackage, zxp)
  await fs.writeFile(path.join(release, `${target}-signature-verification.txt`), verification)
  console.log(verification.trim())
}
const payload = path.join(output, `Bonk-${version}-windows.zxp`)
const csharp = (await fs.readFile(path.join(root, 'premiere/release/Setup.cs'), 'utf8'))
  .replaceAll('__PAYLOAD_SHA256__', hash(await fs.readFile(payload))).replaceAll('__VERSION__', version)
const generated = path.join(release, 'Setup.generated.cs')
await fs.writeFile(generated, csharp)
execFileSync('C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe', ['/nologo', '/target:winexe', '/platform:x64',
  '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', `/resource:${payload},Bonk.Payload`,
  `/out:${path.join(output, `Bonk-${version}-Windows-Setup.exe`)}`, generated], {stdio: 'pipe'})
await fs.writeFile(path.join(output, 'Install-Bonk.command'), (await fs.readFile(path.join(root, 'premiere/release/Install-Bonk.command'), 'utf8')).replaceAll('__VERSION__', version), {mode: 0o755})
await fs.writeFile(path.join(output, 'READ-ME-FIRST.txt'), (await fs.readFile(path.join(root, 'premiere/release/BUYER-README.txt'), 'utf8')).replaceAll('__VERSION__', version))
execFileSync('python', [path.join(root, 'premiere/release/zip-macos.py'), output, version], {stdio: 'pipe'})
await fs.writeFile(path.join(release, 'build-inventory.json'), JSON.stringify(inventory, null, 2))
const checksums = []
for (const name of (await fs.readdir(output)).filter(name => name !== 'SHA256SUMS.txt')) checksums.push(`${hash(await fs.readFile(path.join(output, name)))}  ${name}`)
await fs.writeFile(path.join(output, 'SHA256SUMS.txt'), checksums.join('\n') + '\n')
console.log(`Release artifacts: ${output}`)
