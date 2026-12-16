/**
 * 服务端能量 VAD（16kHz mono s16le）。
 *
 * 判别规则：把每个 PCM 块切成 20ms 帧计算 RMS；连续有声开始一句，连续静音
 * 超过 silenceMs 判定一句结束。说话开始前保留 prerollMs 音频，避免吞掉首字。
 */
export class Vad {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate || 16000
    this.threshold = options.threshold ?? 0.018
    this.silenceLimitMs = options.silenceMs ?? 800
    this.minSpeechMs = options.minSpeechMs ?? 250
    this.maxSpeechMs = options.maxSpeechMs ?? 15000
    this.prerollMs = options.prerollMs ?? 300
    this.reset()
  }

  reset() {
    this.speaking = false
    this.chunks = []
    this.preroll = []
    this.prerollBytes = 0
    this.speechMs = 0
    this.silenceMs = 0
    this.elapsedMs = 0
  }

  /** 返回 { started, ended, speech }，speech 仅在 ended 时给出 */
  feed(pcm) {
    const result = { started: false, ended: false, discarded: false, speech: null }
    if (!pcm || pcm.length === 0) return result

    const frameBytes = Math.floor(this.sampleRate * 0.02) * 2
    let offset = 0
    while (offset < pcm.length) {
      const end = Math.min(pcm.length, offset + frameBytes)
      const frame = pcm.subarray(offset, end)
      offset = end
      const frameMs = (frame.length / 2 / this.sampleRate) * 1000
      if (frameMs <= 0) continue

      const rms = rmsOf(frame)
      const voiced = rms >= this.threshold

      if (!this.speaking) {
        if (voiced) {
          result.started = true
          this.speaking = true
          this.chunks = this.preroll.slice()
          this.preroll = []
          this.prerollBytes = 0
          this.speechMs = frameMs
          this.silenceMs = 0
          this.elapsedMs = frameMs
          this.chunks.push(Buffer.from(frame))
        } else {
          const copy = Buffer.from(frame)
          this.preroll.push(copy)
          this.prerollBytes += copy.length
          const maxPreroll = Math.floor((this.prerollMs / 1000) * this.sampleRate * 2)
          while (this.prerollBytes > maxPreroll && this.preroll.length > 0) {
            this.prerollBytes -= this.preroll.shift().length
          }
        }
        continue
      }

      this.chunks.push(Buffer.from(frame))
      this.elapsedMs += frameMs
      if (voiced) {
        this.speechMs += frameMs
        this.silenceMs = 0
      } else {
        this.silenceMs += frameMs
      }

      const tooLong = this.elapsedMs >= this.maxSpeechMs
      const silenceEnded = this.silenceMs >= this.silenceLimitMs
      if (silenceEnded || tooLong) {
        if (this.speechMs >= this.minSpeechMs) {
          result.ended = true
          result.speech = Buffer.concat(this.chunks)
        } else {
          result.discarded = true
        }
        this.reset()
      }
    }
    return result
  }

  isSpeaking() {
    return this.speaking
  }

  speechElapsedMs() {
    return this.elapsedMs
  }

  partialSpeechText(seed) {
    const chars = [...seed]
    const count = Math.max(1, Math.min(chars.length, Math.floor(this.elapsedMs / 130) + 1))
    return chars.slice(0, count).join('')
  }
}

export const rmsOf = (pcm) => {
  const samples = Math.floor(pcm.length / 2)
  if (samples === 0) return 0
  let sum = 0
  for (let i = 0; i < samples; i += 1) {
    const value = pcm.readInt16LE(i * 2) / 32768
    sum += value * value
  }
  return Math.sqrt(sum / samples)
}
