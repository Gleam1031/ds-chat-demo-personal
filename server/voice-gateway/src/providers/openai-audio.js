/** OpenAI 兼容语音接口适配器（ASR: /audio/transcriptions，TTS: /audio/speech）。 */
import { wavFromPcm, pcmChunksFromBody } from './audio-shared.js'

export async function openaiAsr(pcm, { config, signal } = {}) {
  if (!config.asr.apiKey) throw new Error('ASR_API_KEY 未配置')
  const form = new FormData()
  form.append('file', new Blob([wavFromPcm(pcm, 16000)], { type: 'audio/wav' }), 'speech.wav')
  form.append('model', config.asr.model)
  if (config.asr.language) form.append('language', config.asr.language)
  form.append('response_format', 'json')
  const response = await fetch(`${config.asr.baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.asr.apiKey}` },
    body: form,
    signal,
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`ASR ${response.status}: ${body.slice(0, 300)}`)
  }
  const data = await response.json()
  return (data.text || '').trim()
}

export async function* openaiTts(text, { config, signal } = {}) {
  if (!config.tts.apiKey) throw new Error('TTS_API_KEY 未配置')
  const response = await fetch(`${config.tts.baseUrl}/audio/speech`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.tts.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: config.tts.model,
      voice: config.tts.voice,
      input: text,
      response_format: 'pcm',
    }),
    signal,
  })
  if (!response.ok || !response.body) {
    const body = await response.text().catch(() => '')
    throw new Error(`TTS ${response.status}: ${body.slice(0, 300)}`)
  }
  yield* pcmChunksFromBody(response.body)
}
