import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {themes, LOGO_ART} from '../dist/premiere-assets.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const worker = path.join(root, 'dist', 'premiere-worker.js')
await fs.access(worker)
if (!['win32', 'darwin'].includes(process.platform)) throw new Error('Premiere installation requires Windows or macOS.')
const base = process.platform === 'win32'
  ? path.join(process.env.APPDATA, 'Adobe', 'CEP', 'extensions')
  : path.join(os.homedir(), 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions')
const destination = path.join(base, 'com.bonk.premiere')
await fs.mkdir(destination, {recursive: true})
await fs.cp(path.join(root, 'premiere', 'panel'), destination, {recursive: true})
await fs.writeFile(path.join(destination, 'assets.json'), JSON.stringify({themes, logo: LOGO_ART}))
await fs.writeFile(path.join(destination, 'config.json'), JSON.stringify({node: process.execPath, worker, cwd: root}, null, 2))
// This local unsigned extension needs CEP's user-level development setting.
if (process.platform === 'win32') {
  execFileSync('reg.exe', ['add', 'HKCU\\Software\\Adobe\\CSXS.12', '/v', 'PlayerDebugMode', '/t', 'REG_SZ', '/d', '1', '/f'], {stdio: 'pipe', windowsHide: true})
} else {
  execFileSync('defaults', ['write', 'com.adobe.CSXS.12', 'PlayerDebugMode', '-string', '1'])
}
console.log(`Installed Bonk panel: ${destination}\nEnabled unsigned CEP panels for this user (CSXS.12 PlayerDebugMode).\nRestart Premiere Pro 2026 or 2027, then choose Window > Extensions > Bonk.\nKeep this Bonk folder and Node installation in place; the panel uses them in the background.`)
