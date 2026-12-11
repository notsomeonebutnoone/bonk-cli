import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {createBatchDirectory, parseLinks} from './batch.js'

test('parses spaced and multiline links without changing query strings', () => {
  assert.deepEqual(parseLinks(' https://example.com/watch?v=1&list=2\r\n\thttps://example.org/a,b '), [
    'https://example.com/watch?v=1&list=2', 'https://example.org/a,b',
  ])
  assert.deepEqual(parseLinks('https://example.com/one'), ['https://example.com/one'])
  for (const value of ['', ' ', 'https://example.com invalid', 'file:///tmp/video']) {
    assert.throws(() => parseLinks(value), /full http/)
  }
})

test('creates isolated named batch folders and refuses existing destinations', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bonk-batch-'))
  t.after(() => fs.rmSync(root, {recursive: true, force: true}))
  const parent = path.join(root, 'downloads')
  const directory = createBatchDirectory(parent, ' My edit ')
  assert.equal(directory, path.join(parent, 'My edit'))
  assert.ok(fs.statSync(directory).isDirectory())
  fs.writeFileSync(path.join(directory, 'keep.txt'), 'original')
  assert.throws(() => createBatchDirectory(parent, 'My edit'), /already exists/)
  assert.equal(fs.readFileSync(path.join(directory, 'keep.txt'), 'utf8'), 'original')
  assert.notEqual(createBatchDirectory(parent, 'Next edit'), directory)
  for (const name of ['', '.', '..', '../escape', 'a/b', 'a\\b', 'C:\\escape', 'bad:name', 'NUL', 'CON.txt', 'trailing.']) {
    assert.throws(() => createBatchDirectory(parent, name), /folder name/)
  }
  assert.deepEqual(fs.readdirSync(parent).sort(), ['My edit', 'Next edit'])
})
