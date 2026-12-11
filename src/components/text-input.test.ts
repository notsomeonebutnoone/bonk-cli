import assert from 'node:assert/strict'
import {PassThrough} from 'node:stream'
import {setTimeout as delay} from 'node:timers/promises'
import {stripVTControlCharacters} from 'node:util'
import test from 'node:test'
import React, {useState} from 'react'
import {render} from 'ink'
import {TextInput} from './text-input.js'
import {FramedInput} from './framed-input.js'
import {parseLinks} from '../lib/batch.js'

test('link rows expand on paste, preserve BONK, support editing, and submit only on Enter', async () => {
  const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode() {}, ref() {}, unref() {}})
  const stdout = Object.assign(new PassThrough(), {columns: 80, rows: 30})
  let output = ''
  stdout.on('data', chunk => { output += chunk.toString() })
  let current = ''
  const submitted: string[][] = []
  function Fixture() {
    const [value, setValue] = useState('')
    const rows = Math.min(4, value.split('\n').length)
    return React.createElement(FramedInput, {
      title: 'Source URLs', width: 72, button: 'BONK', inputRows: rows,
      children: React.createElement(TextInput, {
        value, width: 52, linkRows: rows,
        onChange: (next: string) => { current = next; setValue(next) },
        onSubmit: (next: string) => submitted.push(parseLinks(next)),
      }),
    })
  }
  const app = render(React.createElement(Fixture), {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    debug: true, patchConsole: false,
  })
  const send = async (input: string) => {
    output = ''
    stdin.write(input)
    await delay(50)
    await app.waitUntilRenderFlush()
  }
  try {
    await delay(50)
    await send('https://example.com/one')
    assert.equal(current, 'https://example.com/one\n')
    assert.equal(submitted.length, 0)
    const frame = stripVTControlCharacters(output)
    assert.match(frame, /BONK ↗/)
    assert.match(frame, /Paste another link/)
    assert.ok(frame.indexOf('https://example.com/one') < frame.indexOf('Paste another link'))
    await send('\r')
    assert.deepEqual(submitted, [['https://example.com/one']])
    await send('https://example.com/two\r\nhttps://example.com/three')
    assert.equal(current, 'https://example.com/one\nhttps://example.com/two\nhttps://example.com/three\n')
    assert.equal(submitted.length, 1)
    await send('\u001b[A') // edit the preceding line
    await send('x')
    assert.match(current, /\nxhttps:\/\/example.com\/three\n$/)
    await send('\u007f')
    await send('\r')
    assert.deepEqual(submitted[1], ['https://example.com/one', 'https://example.com/two', 'https://example.com/three'])
    await send('\u001b[B')
    await send('https://example.com/four')
    assert.match(current, /three\nhttps:\/\/example.com\/four\n$/)
    assert.match(stripVTControlCharacters(output), /BONK ↗/)
  } finally {
    app.unmount()
    stdin.destroy()
    stdout.destroy()
  }
})
