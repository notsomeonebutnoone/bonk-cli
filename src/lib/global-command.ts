import {spawnSync} from 'node:child_process'

export type GlobalInstallResult = 'not-npx' | 'installed' | 'failed'

/**
 * Make an npx launch persistent. npm exposes `npm_command=exec` for both
 * `npx` and `npm exec`; ordinary global/direct launches do not enter here.
 */
export function installGlobalCommandWhenRunViaNpx(
  version: string,
  env: NodeJS.ProcessEnv = process.env,
): GlobalInstallResult {
  if (env.npm_command !== 'exec' || env.BONK_SKIP_GLOBAL_INSTALL === '1') return 'not-npx'

  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const result = spawnSync(
    npm,
    ['install', '--global', `bonk-cli@${version}`, '--no-fund', '--no-audit'],
    {stdio: 'inherit', env: {...env, BONK_SKIP_GLOBAL_INSTALL: '1'}},
  )

  if (result.status === 0) {
    process.stderr.write('✓ installed the permanent command; next time run `bonk-cli`\n')
    return 'installed'
  }

  process.stderr.write(
    'bonk: could not install the permanent command automatically. Run `npm install -g bonk-cli` once.\n',
  )
  return 'failed'
}
