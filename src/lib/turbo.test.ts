import assert from 'node:assert/strict'
import test from 'node:test'
import {encoderCandidates, limiter, muxPlan, planFromInfo, PREMIERE_FORMAT_ARGS} from './turbo.js'

test('format sort keeps top resolution first and only then prefers H.264 + AAC', () => {
  const sort = PREMIERE_FORMAT_ARGS[PREMIERE_FORMAT_ARGS.indexOf('-S') + 1]!
  assert.deepEqual(sort.split(','), ['res', 'fps', 'vcodec:h264', 'acodec:aac'])
  assert.equal(PREMIERE_FORMAT_ARGS[PREMIERE_FORMAT_ARGS.indexOf('-f') + 1], 'bv*+ba/b')
  assert.ok(PREMIERE_FORMAT_ARGS.includes('--format-sort-force'))
})

test('plan reads the selected video and audio formats from the probe', () => {
  const plan = planFromInfo({title: 'x', requested_formats: [
    {format_id: '137', vcodec: 'avc1.640028', acodec: 'none', height: 1080},
    {format_id: '140', vcodec: 'none', acodec: 'mp4a.40.2'},
  ]})
  assert.deepEqual(plan, {kind: 'video', formats: ['137', '140'], height: 1080})
})

test('plan treats muxed and unlabelled direct links as video, labelled audio as audio', () => {
  assert.deepEqual(planFromInfo({title: 'x', format_id: '18', vcodec: 'avc1', acodec: 'mp4a', height: 360}),
    {kind: 'video', formats: ['18'], height: 360})
  assert.deepEqual(planFromInfo({title: 'x', format_id: 'mp4', vcodec: null}), {kind: 'video', formats: ['mp4'], height: undefined})
  assert.deepEqual(planFromInfo({title: 'x', format_id: '251', vcodec: 'none', acodec: 'opus'}), {kind: 'audio'})
})

test('mux plan copies H.264/AAC and encodes only what Premiere cannot read', () => {
  assert.deepEqual(muxPlan([{video: 'h264', mp4: true}, {audio: 'aac', mp4: true}]), {copy: true, encodeVideo: false, encodeAudio: false})
  assert.deepEqual(muxPlan([{video: 'h264', mp4: true}, {audio: 'opus', mp4: false}]), {copy: false, encodeVideo: false, encodeAudio: true})
  assert.deepEqual(muxPlan([{video: 'vp9', mp4: false}, {audio: 'aac', mp4: true}]), {copy: false, encodeVideo: true, encodeAudio: false})
  assert.deepEqual(muxPlan([{video: 'av1', audio: 'opus', mp4: false}]), {copy: false, encodeVideo: true, encodeAudio: true})
  // separate audio stream wins over audio inside the video file
  assert.deepEqual(muxPlan([{video: 'h264', audio: 'opus', mp4: true}, {audio: 'aac', mp4: true}]).encodeAudio, false)
})

test('hardware encoders are tried per platform before libx264', () => {
  assert.deepEqual(encoderCandidates('darwin').map(e => e.name), ['h264_videotoolbox'])
  assert.deepEqual(encoderCandidates('win32').map(e => e.name), ['h264_nvenc', 'h264_qsv', 'h264_amf'])
  const args = encoderCandidates('win32')[0]!.args(2160)
  assert.equal(args[args.indexOf('-b:v') + 1], '50M')
})

test('limiter caps how many tasks run together', async () => {
  const run = limiter(2)
  let active = 0, peak = 0
  await Promise.all(Array.from({length: 6}, () => run(async () => {
    active++; peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 5))
    active--
  })))
  assert.equal(peak, 2)
})
