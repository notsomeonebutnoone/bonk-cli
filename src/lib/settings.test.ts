import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import {defaultDownloadDirectory, launchDirectory, resolveDownloadDirectory} from './settings.js'

test('download locations expand home and relative paths', () => {
  assert.equal(resolveDownloadDirectory('~/Exports', '/work/project', '/users/editor'), path.resolve('/users/editor/Exports'))
  assert.equal(resolveDownloadDirectory('./renders', '/work/project', '/users/editor'), path.resolve('/work/project/renders'))
  assert.equal(resolveDownloadDirectory('  /media/drive  ', '/work/project', '/users/editor'), path.resolve('/media/drive'))
})

test('download locations reject empty paths and unsupported home shortcuts', () => {
  assert.throws(() => resolveDownloadDirectory('   '), /enter a folder path/)
  assert.throws(() => resolveDownloadDirectory('~someone/videos'), /use ~\/folder/)
})

test('fresh launches save to the folder the user typed the command in', () => {
  assert.equal(launchDirectory('/work/edit', {}), path.resolve('/work/edit'))
  assert.equal(
    launchDirectory('/tmp/npx-cache', {INIT_CWD: '/work/edit'}),
    path.resolve('/work/edit'),
  )
  assert.equal(defaultDownloadDirectory('/work/edit', {}), path.resolve('/work/edit'))
  assert.notEqual(defaultDownloadDirectory('/work/edit', {}), path.join(path.resolve('/work/edit'), 'Downloads'))
})
