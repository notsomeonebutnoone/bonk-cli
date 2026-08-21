import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export type GlobalInstallResult = 'not-npx' | 'already-installed' | 'installed' | 'failed'

export type SpawnNpmResult = {
  status: number | null
  error?: Error
  stdout?: string
  stderr?: string
}

export type GlobalInstallDeps = {
  runNpm?: (args: string[], env: NodeJS.ProcessEnv) => SpawnNpmResult
  existsSync?: (file: string) => boolean
  readFileSync?: (file: string) => string
  log?: (message: string) => void
  scriptPath?: string
}

const NPX_CACHE = /(?:^|[\\/])_npx[\\/]/

/**
 * npx / `npm exec` set `npm_command=exec`. Cached launches also live under `_npx`.
 * Direct `bonk-cli`, `npm start`, and `node dist/cli.js` must not reinstall.
 */
export function isNpxLaunch(env: NodeJS.ProcessEnv = process.env, scriptPath = process.argv[1]): boolean {
  if (env.BONK_SKIP_GLOBAL_INSTALL === '1') return false
  if (env.npm_command === 'exec') return true
  return NPX_CACHE.test(scriptPath ?? '')
}

function defaultRunNpm(args: string[], env: NodeJS.ProcessEnv): SpawnNpmResult {
  // Windows cannot spawn `.cmd` shims unless they go through a shell.
  // `npm` (not `npm.cmd`) lets cmd.exe resolve the shim.
  const isWin = process.platform === 'win32'
  const result = spawnSync('npm', args, {
    encoding: 'utf8',
    env,
    shell: isWin,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return {
    status: result.status,
    error: result.error,
    stdout: result.stdout,
    stderr: result.stderr,
  }
}

function globalBin(prefix: string): string {
  return process.platform === 'win32'
    ? path.join(prefix, 'bonk-cli.cmd')
    : path.join(prefix, 'bin', 'bonk-cli')
}

function globalManifest(prefix: string): string {
  return path.join(prefix, 'node_modules', 'bonk-cli', 'package.json')
}

/**
 * Make an npx launch persistent. The first `npx bonk-cli` promotes this
 * package to a regular global command so later terminals can just run `bonk-cli`.
 */
export function installGlobalCommandWhenRunViaNpx(
  version: string,
  packageRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  deps: GlobalInstallDeps = {},
): GlobalInstallResult {
  if (!isNpxLaunch(env, deps.scriptPath ?? process.argv[1])) return 'not-npx'

  const runNpm = deps.runNpm ?? defaultRunNpm
  const existsSync = deps.existsSync ?? fs.existsSync
  const readFileSync = deps.readFileSync ?? ((file: string) => fs.readFileSync(file, 'utf8'))
  const log = deps.log ?? ((message: string) => process.stderr.write(`${message}\n`))

  const prefixResult = runNpm(['prefix', '-g'], env)
  const prefix = prefixResult.status === 0 ? prefixResult.stdout?.trim() : ''
  if (prefix) {
    try {
      const installed = JSON.parse(readFileSync(globalManifest(prefix))) as {version?: string}
      if (installed.version === version && existsSync(globalBin(prefix))) return 'already-installed'
    } catch {
      // not installed yet, or a broken leftover — fall through and install
    }
  }

  log('Installing the permanent `bonk-cli` command…')
  const result = runNpm(
    ['install', '--global', packageRoot, '--no-fund', '--no-audit'],
    {...env, BONK_SKIP_GLOBAL_INSTALL: '1'},
  )

  if (result.error || result.status !== 0) {
    const detail = result.stderr?.trim() || result.error?.message || `npm exited ${result.status}`
    log(
      `bonk: could not install the permanent command automatically. Run \`npm install -g bonk-cli\` once.\n${detail}`,
    )
    return 'failed'
  }

  log('✓ installed the permanent command; next time run `bonk-cli`')
  return 'installed'
}
