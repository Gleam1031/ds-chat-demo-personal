import { randomUUID } from 'node:crypto'
import { Vad, rmsOf } from './vad.js'
import { pickMockUtterance } from './providers/mock.js'

const SYSTEM_PROMPT =
  '你是一个中文语音助手。回答要口语化、简洁，适合直接朗读；不要使用 Markdown 标记、列表编号或代码块。'

const MAX_HISTORY = 24 // 12 轮对话
const TTS_VOICES = new Set(['stella', 'tide'])
const normalizeVoice = (value) => (typeof value === 'string' && TTS_VOICES.has(value) ? value : null)

/**
 * 一条 WebSocket 连接对应一个 VoiceSession；同一 sessionId 重连时复用历史。
 * 半双工：一轮 TTS 结束（tts_end）前丢弃上行 PCM。
 */
export class VoiceSession {
  constructor({ ws, providers, config, histories, sessionId, log }) {
    this.ws = ws
    this.providers = providers
    this.config = config
    this.voice = config.tts.voice
    this.histories = histories
    this.log = log || (() => {})
    this.sessionId = sessionId || randomUUID()
    this.started = false
    this.vad = new Vad({ ...config.vad, sampleRate: 16000 })
    this.turnSeq = 0
    this.activeTurnId = null
    this.abort = null
    this.pendingText = ''
    this.partialActive = false
    this.partialAt = 0
    this.pendingSpeechAsync = null
    this.stats = { frames: 0, bytes: 0, turns: 0, lastRms: 0 }
    this.lastVadLog = 0
    this.history = this.getHistory()
  }

  getHistory() {
    let entry = this.histories.get(this.sessionId)
    if (!entry) {
      entry = { sessionId: this.sessionId, messages: [], turnIndex: 0, updatedAt: Date.now() }
      this.histories.set(this.sessionId, entry)
    }
    entry.updatedAt = Date.now()
    return entry
  }

  send(message) {
    if (this.ws.readyState !== 1) return
    this.ws.send(JSON.stringify(message))
  }

  onStart(msg) {
    if (this.started) return
    this.started = true
    if (typeof msg.sessionId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(msg.sessionId)) {
      this.sessionId = msg.sessionId
      this.history = this.getHistory()
    }
    if (this.config.tts.provider === 'deepseek') {
      const voice = normalizeVoice(msg.voice)
      if (voice) this.voice = voice
    }
    this.send({
      type: 'start',
      sessionId: this.sessionId,
      audioFormat: 'pcm_s16le',
      sampleRate: 16000,
      channels: 1,
      ttsSampleRate: 24000,
      ttsFormat: 'pcm_s16le',
      ttsChannels: 1,
      ttsVoice: this.voice,
      providers: {
        asr: this.config.asr.provider,
        llm: this.config.llm.provider,
        tts: this.config.tts.provider,
      },
    })
    this.log(`start session=${this.sessionId} providers=${this.config.asr.provider}/${this.config.llm.provider}/${this.config.tts.provider} voice=${this.voice}`)
  }

  /** 通话中跟随自动朗读设置切换音色；下一轮 TTS 生效。 */
  onVoice(msg) {
    if (this.config.tts.provider !== 'deepseek') return
    const voice = normalizeVoice(msg.voice)
    if (!voice || voice === this.voice) return
    this.voice = voice
    this.log(`voice=${voice}`)
  }

  onAudio(msg) {
    if (!this.started || this.activeTurnId) return
    if (typeof msg.pcm !== 'string' || !msg.pcm) return
    let pcm
    try {
      pcm = Buffer.from(msg.pcm, 'base64')
    } catch {
      this.send({ type: 'error', code: 'BAD_AUDIO', message: '音频帧不是合法 base64', recoverable: true })
      return
    }
    if (pcm.length < 2 || pcm.length > 128 * 1024) return
    if (pcm.length % 2 === 1) pcm = pcm.subarray(0, pcm.length - 1)

    this.stats.frames += 1
    this.stats.bytes += pcm.length
    this.stats.lastRms = rmsOf(pcm)
    if (this.config.debugVad && Date.now() - this.lastVadLog >= 1000) {
      this.lastVadLog = Date.now()
      this.log(
        `vad rms=${this.stats.lastRms.toFixed(4)} speaking=${this.vad.speaking} frames=${this.stats.frames} bytes=${this.stats.bytes}`
      )
    }

    const before = this.vad.speaking
    const result = this.vad.feed(pcm)
    if (result.started) {
      this.pendingText = pickMockUtterance(this.history.turnIndex, this.config.asr.mockText)
      this.partialAt = 0
    }
    const speaking = this.vad.isSpeaking()
    if (
      speaking &&
      this.config.asr.provider === 'mock' &&
      this.pendingText &&
      this.vad.speechElapsedMs() >= 250
    ) {
      const now = Date.now()
      if (now - this.partialAt >= 320) {
        this.partialAt = now
        const partial = this.vad.partialSpeechText(this.pendingText)
        if (partial) {
          this.partialActive = true
          this.send({ type: 'asr_partial', turnId: `pending-${this.sessionId}`, text: partial })
        }
      }
    }
    if (result.discarded && this.partialActive) {
      this.partialActive = false
      this.send({ type: 'asr_partial', turnId: `pending-${this.sessionId}`, text: '' })
    }
    if (result.ended && result.speech) {
      // 只允许一轮在飞；handleUtterance 内部会再检查 activeTurnId
      this.partialActive = false
      void this.handleUtterance(result.speech)
    }
    if (!before && result.started) {
      this.log(`vad speech-start`)
    }
    if (result.ended) {
      this.log(`vad speech-end bytes=${result.speech ? result.speech.length : 0}`)
    }
  }

  async handleUtterance(speech) {
    if (this.activeTurnId) return
    const turnId = `${this.sessionId}:${++this.turnSeq}`
    this.activeTurnId = turnId
    this.abort = new AbortController()
    const signal = this.abort.signal
    this.stats.turns += 1
    this.history.turnIndex += 1
    let completed = false

    try {
      const asrInput = {
        pcm: speech,
        text: this.pendingText,
        sampleRate: 16000,
        turnId,
      }
      const text = (await this.providers.asr(asrInput, { signal }))?.trim() || ''
      if (signal.aborted) return
      if (!text) {
        this.send({ type: 'error', code: 'NO_SPEECH', message: '没有听清，请再说一次', recoverable: true })
        return
      }
      this.send({ type: 'asr_final', turnId, text })

      const messages = [
        { role: 'system', content: SYSTEM_PROMPT },
        ...this.history.messages,
        { role: 'user', content: text },
      ]
      let reply = ''
      for await (const delta of this.providers.llm(messages, { signal })) {
        if (signal.aborted) return
        if (!delta) continue
        reply += delta
        this.send({ type: 'llm_delta', turnId, delta })
      }
      if (signal.aborted) return
      if (!reply.trim()) {
        this.send({ type: 'error', code: 'EMPTY_REPLY', message: '模型没有返回内容', recoverable: true })
        return
      }

      let seq = 0
      for await (const chunk of this.providers.tts(reply, { signal, voice: this.voice })) {
        if (signal.aborted) return
        if (!chunk || chunk.length === 0) continue
        const aligned = chunk.subarray(0, chunk.length - (chunk.length % 2))
        if (aligned.length > 0) {
          this.send({
            type: 'tts_audio_chunk',
            turnId,
            seq: seq++,
            sampleRate: 24000,
            channels: 1,
            format: 'pcm_s16le',
            pcm: aligned.toString('base64'),
          })
        }
      }
      if (signal.aborted) return
      this.send({ type: 'tts_end', turnId })

      this.history.messages.push({ role: 'user', content: text })
      this.history.messages.push({ role: 'assistant', content: reply })
      if (this.history.messages.length > MAX_HISTORY) {
        this.history.messages.splice(0, this.history.messages.length - MAX_HISTORY)
      }
      this.history.updatedAt = Date.now()
      completed = true
      this.log(`turn=${turnId} done chars=${reply.length} ttsChunks=${seq}`)
    } catch (error) {
      if (signal.aborted || error?.name === 'AbortError') return
      this.log(`turn=${turnId} error: ${error?.message || error}`)
      this.send({
        type: 'error',
        code: 'PIPELINE_ERROR',
        message: error?.message || '语音服务异常',
        recoverable: true,
      })
    } finally {
      if (this.activeTurnId === turnId) {
        this.activeTurnId = null
        this.abort = null
      }
      if (!completed) this.history.turnIndex = Math.max(0, this.history.turnIndex - 1)
    }
  }

  /** 客户端打断：中止 LLM/TTS，告知客户端本轮流结束，立即回到可收音状态。 */
  onInterrupt() {
    if (!this.activeTurnId) return
    const turnId = this.activeTurnId
    this.activeTurnId = null
    try {
      this.abort?.abort()
    } catch {
      // ignore
    }
    this.abort = null
    this.vad.reset()
    this.partialActive = false
    this.send({ type: 'tts_end', turnId, reason: 'interrupted' })
    this.log(`turn=${turnId} interrupted`)
  }

  onEnd() {
    try {
      this.abort?.abort()
    } catch {
      // ignore
    }
    this.abort = null
    this.activeTurnId = null
    this.send({ type: 'end' })
  }

  close() {
    try {
      this.abort?.abort()
    } catch {
      // ignore
    }
    this.abort = null
    this.activeTurnId = null
  }
}

export const logRms = (pcm) => rmsOf(pcm)
