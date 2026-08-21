import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import {installGlobalCommandWhenRunViaNpx, isNpxLaunch} from './global-command.js'

test('treats npx / npm exec as a first-run launch, but not a later global command', () => {
  assert.equal(isNpxLaunch({npm_command: 'exec'}), true)
  assert.equal(isNpxLaunch({}, path.join('/tmp', '_npx', 'abc', 'node_modules', 'bonk-cli', 'dist', 'cli.js')), true)
  assert.equal(isNpxLaunch({npm_command: 'exec', BONK_SKIP_GLOBAL_INSTALL: '1'}), false)
  assert.equal(isNpxLaunch({npm_command: 'run-script'}), false)
  assert.equal(isNpxLaunch({}, path.join('/usr', 'lib', 'node_modules', 'bonk-cli', 'dist', 'cli.js')), false)
})

test('skips the global install when this is not an npx launch', () => {
  const calls: string[][] = []
  const result = installGlobalCommandWhenRunViaNpx('0.1.2', '/pkg', {npm_command: 'run-script'}, {
    scriptPath: '/usr/lib/node_modules/bonk-cli/dist/cli.js',
    runNpm: args => {
      calls.push(args)
      return {status: 0, stdout: '/usr/lib'}
    },
  })
  assert.equal(result, 'not-npx')
  assert.deepEqual(calls, [])
})

test('skips reinstall when the same version is already a global command', () => {
  const prefix = path.resolve('/usr/lib')
  const calls: string[][] = []
  const result = installGlobalCommandWhenRunViaNpx('0.1.2', '/pkg', {npm_command: 'exec'}, {
    runNpm: args => {
      calls.push(args)
      return {status: 0, stdout: `${prefix}\n`}
    },
    existsSync: () => true,
    readFileSync: () => JSON.stringify({version: '0.1.2'}),
  })
  assert.equal(result, 'already-installed')
  assert.deepEqual(calls, [['prefix', '-g']])
})

test('installs the running package globally on the first npx launch', () => {
  const logs: string[] = []
  const calls: string[][] = []
  const result = installGlobalCommandWhenRunViaNpx('0.1.2', '/tmp/pkg', {HOME: '/tmp'}, {
    scriptPath: path.join('/tmp', '_npx', 'hash', 'node_modules', 'bonk-cli', 'dist', 'cli.js'),
    runNpm: (args, env) => {
      calls.push(args)
      assert.equal(env.BONK_SKIP_GLOBAL_INSTALL, args[0] === 'install' ? '1' : undefined)
      if (args[0] === 'prefix') return {status: 0, stdout: '/usr/lib'}
      return {status: 0, stdout: ''}
    },
    existsSync: () => false,
    readFileSync: () => {
      throw new Error('not installed')
    },
    log: message => logs.push(message),
  })
  assert.equal(result, 'installed')
  assert.deepEqual(calls[1], ['install', '--global', '/tmp/pkg', '--no-fund', '--no-audit'])
  assert.match(logs.join('\n'), /next time run `bonk-cli`/)
})

test('tells the user how to install by hand when npm fails', () => {
  const logs: string[] = []
  const result = installGlobalCommandWhenRunViaNpx('0.1.2', '/tmp/pkg', {npm_command: 'exec'}, {
    runNpm: args => {
      if (args[0] === 'prefix') return {status: 0, stdout: '/usr/lib'}
      return {status: 1, stderr: 'EACCES'}
    },
    existsSync: () => false,
    readFileSync: () => {
      throw new Error('not installed')
    },
    log: message => logs.push(message),
  })
  assert.equal(result, 'failed')
  assert.match(logs.join('\n'), /npm install -g bonk-cli/)
  assert.match(logs.join('\n'), /EACCES/)
})
