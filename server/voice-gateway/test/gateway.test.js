import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const port = 8799

const toneFrames = (ms, amp = 0.3) => {
  const frameMs = 40
  const frames = []
  for (let t = 0; t < ms; t += frameMs) {
    const samples = 640
    const buf = Buffer.alloc(samples * 2)
    for (let i = 0; i < samples; i += 1) {
      const n = Math.floor((t / frameMs) * samples) + i
      buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * n) / 16000) * amp * 32767), i * 2)
    }
    frames.push(buf)
  }
  return frames
}
const silenceFrames = (ms) => {
  const frames = []
  for (let t = 0; t < ms; t += 40) frames.push(Buffer.alloc(640 * 2))
  return frames
}

let child
const waitForStart = () =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('gateway start timeout')), 10000)
    child.stdout.on('data', (data) => {
      const text = data.toString()
      if (text.includes('listening')) {
        clearTimeout(timer)
        resolve()
      }
    })
    child.stderr.on('data', (data) => process.stderr.write(data))
    child.on('exit', (code) => reject(new Error(`gateway exited ${code}`)))
  })

before(async () => {
  child = spawn(process.execPath, [path.join(here, '..', 'src', 'server.js')], {
    env: { ...process.env, PORT: String(port), ASR_PROVIDER: 'mock', LLM_PROVIDER: 'mock', TTS_PROVIDER: 'mock' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  await waitForStart()
})

after(() => {
  child?.kill()
})

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('full pipeline: start -> audio -> asr -> llm -> tts -> end; interrupt', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/voice-chat`)
  const messages = []
  let notify = () => {}
  ws.addEventListener('message', (event) => {
    messages.push(JSON.parse(event.data))
    notify()
  })
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve)
    ws.addEventListener('error', reject)
  })
  const send = (obj) => ws.send(JSON.stringify(obj))
  const events = (type, from = 0) => messages.slice(from).filter((m) => m.type === type)
  const waitFor = async (predicate, timeout = 12000) => {
    const started = Date.now()
    for (;;) {
      const found = messages.find(predicate)
      if (found) return found
      if (Date.now() - started > timeout) throw new Error('waitFor timeout; messages=' + messages.map((m) => m.type).join(','))
      await new Promise((resolve) => {
        notify = resolve
        setTimeout(resolve, 100)
      })
    }
  }

  send({ type: 'start', sessionId: 'test-session-0001' })
  const ack = await waitFor((m) => m.type === 'start')
  assert.equal(ack.sessionId, 'test-session-0001')
  assert.equal(ack.sampleRate, 16000)
  assert.equal(ack.ttsSampleRate, 24000)

  const before = messages.length
  for (const frame of [...toneFrames(600), ...silenceFrames(1000)]) {
    send({ type: 'audio_chunk', seq: 0, pcm: frame.toString('base64') })
  }
  const final = await waitFor((m) => m.type === 'asr_final' && messages.indexOf(m) >= before)
  assert.ok(final.text.length > 0)
  const partial = messages.slice(before).find((m) => m.type === 'asr_partial')
  assert.ok(partial, 'expected at least one asr_partial')
  const ttsEnd = await waitFor((m) => m.type === 'tts_end' && messages.indexOf(m) >= before)
  assert.ok(messages.slice(before).some((m) => m.type === 'llm_delta'))
  const chunks = messages.slice(before).filter((m) => m.type === 'tts_audio_chunk')
  assert.ok(chunks.length > 0)
  assert.ok(Buffer.from(chunks[0].pcm, 'base64').length % 2 === 0)
  assert.equal(chunks[0].sampleRate, 24000)
  assert.equal(ttsEnd.turnId, final.turnId)

  // Second turn: interrupt while LLM/TTS is in flight
  const before2 = messages.length
  for (const frame of [...toneFrames(600), ...silenceFrames(1000)]) {
    send({ type: 'audio_chunk', seq: 1, pcm: frame.toString('base64') })
  }
  const final2 = await waitFor((m) => m.type === 'asr_final' && messages.indexOf(m) >= before2)
  await wait(120)
  send({ type: 'interrupt' })
  const interrupted = await waitFor((m) => m.type === 'tts_end' && m.turnId === final2.turnId)
  assert.equal(interrupted.reason, 'interrupted')

  send({ type: 'end' })
  await waitFor((m) => m.type === 'end')
  ws.close()
})
