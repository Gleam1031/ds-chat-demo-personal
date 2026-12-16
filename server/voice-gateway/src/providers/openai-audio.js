/** OpenAI 兼容语音接口适配器（ASR: /audio/transcriptions，TTS: /audio/speech）。 */

const wavFromPcm = (pcm, sampleRate = 16000) => {
  const header = Buffer.alloc(44)
  const dataLength = pcm.length
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataLength, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataLength, 40)
  return Buffer.concat([header, pcm])
}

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
  const chunkBytes = 4800 // 100ms @ 24kHz mono s16le
  let carry = Buffer.alloc(0)
  for await (const part of response.body) {
    carry = Buffer.concat([carry, Buffer.from(part)])
    while (carry.length >= chunkBytes) {
      const chunk = carry.subarray(0, chunkBytes)
      carry = carry.subarray(chunkBytes)
      yield chunk
    }
  }
  const aligned = carry.length - (carry.length % 2)
  if (aligned > 0) yield carry.subarray(0, aligned)
  else if (carry.length > 0) yield carry.subarray(0, aligned)
}
