import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VoiceSession } from '../src/session.js'

const makeSession = () => {
  const sent = []
  const voices = []
  const ws = {
    readyState: 1,
    send(data) {
      sent.push(JSON.parse(data))
    },
  }
  const providers = {
    asr: async () => '你好',
    llm: async function* () {
      yield '你好，我是 DeepSeek。'
    },
    tts: async function* (_text, opts) {
      voices.push(opts.voice)
      yield Buffer.alloc(4800)
    },
  }
  const config = {
    vad: { threshold: 0.018, silenceMs: 800, minSpeechMs: 250, maxSpeechMs: 5000, prerollMs: 300 },
    asr: { provider: 'mock', mockText: '' },
    llm: { provider: 'mock' },
    tts: { provider: 'deepseek', voice: 'tide' },
    debugVad: false,
  }
  const session = new VoiceSession({
    ws,
    providers,
    config,
    histories: new Map(),
    sessionId: 'voice-test-0001',
    log: () => {},
  })
  return { session, sent, voices }
}

test('VoiceSession follows start voice and live set_voice for DeepSeek TTS', async () => {
  const { session, sent, voices } = makeSession()
  session.onStart({ sessionId: 'voice-test-0001', voice: 'stella' })
  assert.equal(sent.find((m) => m.type === 'start').ttsVoice, 'stella')

  await session.handleUtterance(Buffer.alloc(320))
  assert.deepEqual(voices, ['stella'])

  session.onVoice({ voice: 'tide' })
  await session.handleUtterance(Buffer.alloc(320))
  assert.deepEqual(voices, ['stella', 'tide'])
})

test('VoiceSession ignores invalid voices and keeps the configured default', async () => {
  const { session, sent, voices } = makeSession()
  session.onStart({ voice: 'not-a-voice' })
  session.onVoice({ voice: 'also-invalid' })
  await session.handleUtterance(Buffer.alloc(320))
  assert.equal(sent.find((m) => m.type === 'start').ttsVoice, 'tide')
  assert.deepEqual(voices, ['tide'])
})
