/** DeepSeek 官方语音接口（ASR: /v1/tools/asr，TTS: /v1/tools/tts），共用 DEEPSEEK_API_KEY。 */
import { wavFromPcm, pcmChunksFromBody } from './audio-shared.js'

const toolsBase = (baseUrl) => {
  const base = baseUrl.replace(/\/+$/, '')
  return /\/v1$/.test(base) ? `${base}/tools` : `${base}/v1/tools`
}

export async function deepseekAsr(pcm, { config, signal } = {}) {
  if (!config.asr.apiKey) throw new Error('DeepSeek ASR 需要 DEEPSEEK_API_KEY（或 ASR_API_KEY）')
  const form = new FormData()
  form.append('file', new Blob([wavFromPcm(pcm, 16000)], { type: 'audio/wav' }), 'speech.wav')
  const response = await fetch(`${toolsBase(config.asr.baseUrl)}/asr`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.asr.apiKey}` },
    body: form,
    signal,
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`DeepSeek ASR ${response.status}: ${body.slice(0, 300)}`)
  }
  const data = await response.json()
  return (data.text || '').trim()
}

export async function* deepseekTts(text, { config, signal, voice } = {}) {
  if (!config.tts.apiKey) throw new Error('DeepSeek TTS 需要 DEEPSEEK_API_KEY（或 TTS_API_KEY）')
  const response = await fetch(`${toolsBase(config.tts.baseUrl)}/tts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.tts.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text,
      voice_id: voice || config.tts.voice || 'tide',
      format: 'pcm',
      filter_markdown: true,
    }),
    signal,
  })
  if (!response.ok || !response.body) {
    const body = await response.text().catch(() => '')
    throw new Error(`DeepSeek TTS ${response.status}: ${body.slice(0, 300)}`)
  }
  yield* pcmChunksFromBody(response.body)
}
