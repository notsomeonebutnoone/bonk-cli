import {readdirSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'

function collect(dir) {
  const files = []
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...collect(path))
    else if (entry.name.endsWith('.test.ts')) files.push(path)
  }
  return files
}

const files = collect('src')
if (files.length === 0) {
  console.error('no tests found under src/')
  process.exit(1)
}

const tsx = join('node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx')
const result = spawnSync(tsx, ['--test', ...files], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
})
process.exit(result.status ?? 1)
