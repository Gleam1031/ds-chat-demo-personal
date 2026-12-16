import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vad } from '../src/vad.js'

const silence = (ms) => Buffer.alloc(Math.floor(16 * ms) * 2)
const tone = (ms, amp = 0.3) => {
  const samples = Math.floor(16 * ms)
  const buf = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i += 1) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * amp * 32767), i * 2)
  }
  return buf
}

test('VAD detects speech start and end after silence', () => {
  const vad = new Vad({ threshold: 0.018, silenceMs: 500, minSpeechMs: 200, maxSpeechMs: 5000 })
  assert.equal(vad.feed(silence(100)).started, false)
  let started = false
  let ended = null
  for (const part of [tone(300), silence(100), tone(200), silence(250), silence(250)]) {
    const result = vad.feed(part)
    if (result.started) started = true
    if (result.ended) ended = result.speech
  }
  assert.equal(started, true)
  assert.ok(ended && ended.length > 0)
  assert.equal(vad.isSpeaking(), false)
})

test('VAD ignores short clicks and keeps preroll', () => {
  const vad = new Vad({ threshold: 0.018, silenceMs: 400, minSpeechMs: 200 })
  for (const part of [tone(60), silence(400), tone(300), silence(200), silence(200)]) {
    const result = vad.feed(part)
    if (result.ended) assert.ok(result.speech.length >= 16 * 300 * 2)
  }
  assert.equal(vad.isSpeaking(), false)
})
