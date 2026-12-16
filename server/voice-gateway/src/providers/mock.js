/** Mock 语音服务：无需任何密钥即可跑通 采集→VAD→ASR→LLM→TTS→播放 全链路。 */

export const MOCK_UTTERANCES = [
  '你好，请用一句话介绍一下你自己。',
  '今天天气怎么样？',
  '帮我讲一个关于星星的短故事。',
  '一加一等于几？',
  '你可以做什么？',
]

export const pickMockUtterance = (turnIndex, override) => {
  if (override && override.trim()) return override.trim()
  return MOCK_UTTERANCES[turnIndex % MOCK_UTTERANCES.length]
}

export const mockAsr = async ({ text }) => text

const delay = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

export const mockReply = (text) => {
  if (/你好|介绍/.test(text)) {
    return '你好，我是 DeepSeek 语音助手。我可以听你说话、思考并回答，再把回答读给你听。'
  }
  if (/天气/.test(text)) {
    return '我现在还不能联网查询天气，不过可以陪你聊聊今天想做的事。'
  }
  if (/星星|故事/.test(text)) {
    return '在很远的地方有一颗小星星，它每天晚上都会数一数地球上亮起的灯。有一天，它发现有一盏灯一直为它亮着。那是有人在等它回家。'
  }
  if (/一加一|1\+1/.test(text)) return '一加一等于二。'
  return `我听到了：${text}。当前语音通话链路工作正常。`
}

export async function* mockLlm(messages, { signal } = {}) {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')
  const reply = mockReply(lastUser?.content || '')
  for (const ch of [...reply]) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    yield ch
    await delay(22, signal)
  }
}

/** 根据文本长度生成一段可听见的提示音（24kHz mono s16le），验证下行播放链路。 */
export async function* mockTts(text, { signal } = {}) {
  const sampleRate = 24000
  const durationMs = Math.min(5000, Math.max(900, 500 + [...text].length * 55))
  const totalSamples = Math.floor((sampleRate * durationMs) / 1000)
  const notes = [392, 523.25, 659.25, 523.25]
  const chunkSamples = Math.floor(sampleRate * 0.1)
  for (let start = 0; start < totalSamples; start += chunkSamples) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const count = Math.min(chunkSamples, totalSamples - start)
    const buffer = Buffer.alloc(count * 2)
    for (let i = 0; i < count; i += 1) {
      const index = start + i
      const t = index / sampleRate
      const note = notes[Math.floor(t * 2) % notes.length]
      const envelope = Math.min(1, (index % (sampleRate * 0.5)) / (sampleRate * 0.02), (totalSamples - index) / (sampleRate * 0.05))
      const sample = Math.sin(2 * Math.PI * note * t) * 0.22 * Math.max(0, envelope)
      buffer.writeInt16LE(Math.round(sample * 32767), i * 2)
    }
    yield buffer
    await delay(12, signal)
  }
}
