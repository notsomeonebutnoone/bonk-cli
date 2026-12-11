import assert from 'node:assert/strict'
import test from 'node:test'
import {expectedYtDlpSha256} from './ytdlp.js'

const a = 'a'.repeat(64)
const b = 'B'.repeat(64)
const sums = `${a}  yt-dlp\n${b}  yt-dlp.exe\r\n${'c'.repeat(64)}  yt-dlp_macos\n`

test('reads the hash for the matching yt-dlp asset only', () => {
  assert.equal(expectedYtDlpSha256(sums, 'yt-dlp.exe'), 'b'.repeat(64))
  assert.equal(expectedYtDlpSha256(sums, 'yt-dlp'), a)
  assert.equal(expectedYtDlpSha256(sums, 'yt-dlp_macos'), 'c'.repeat(64))
})

test('refuses an asset missing from the checksum file', () => {
  assert.throws(() => expectedYtDlpSha256(sums, 'yt-dlp_linux'), /do not list yt-dlp_linux/)
  assert.throws(() => expectedYtDlpSha256('nothex  yt-dlp\n', 'yt-dlp'), /do not list/)
})
