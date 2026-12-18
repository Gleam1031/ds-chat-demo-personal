import './load-env.js'

const num = (value, fallback) => {
  if (value === undefined || value === '') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

const deepseekApiKey = process.env.DEEPSEEK_API_KEY || ''
const deepseekBaseUrl = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '')
const llmProvider = process.env.LLM_PROVIDER || (deepseekApiKey ? 'deepseek' : 'mock')
const asrProvider = process.env.ASR_PROVIDER || 'mock'
const ttsProvider = process.env.TTS_PROVIDER || 'mock'
const openaiBaseUrl = 'https://api.openai.com/v1'

export const config = {
  port: num(process.env.PORT, 8787),
  llm: {
    provider: llmProvider,
    apiKey: deepseekApiKey,
    baseUrl: deepseekBaseUrl,
    model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
  },
  asr: {
    provider: asrProvider,
    // DeepSeek 官方 ASR 与 LLM 共用 DEEPSEEK_API_KEY；ASR_BASE_URL 只用于 openai 兼容服务。
    apiKey: asrProvider === 'deepseek' ? process.env.ASR_API_KEY || deepseekApiKey : process.env.ASR_API_KEY || '',
    baseUrl: asrProvider === 'deepseek' ? deepseekBaseUrl : (process.env.ASR_BASE_URL || openaiBaseUrl).replace(/\/+$/, ''),
    model: process.env.ASR_MODEL || 'whisper-1',
    language: process.env.ASR_LANGUAGE || 'zh',
    mockText: process.env.MOCK_ASR_TEXT || '',
  },
  tts: {
    provider: ttsProvider,
    // DeepSeek 官方 TTS 与 LLM 共用 DEEPSEEK_API_KEY；TTS_BASE_URL 只用于 openai 兼容服务。
    apiKey: ttsProvider === 'deepseek' ? process.env.TTS_API_KEY || deepseekApiKey : process.env.TTS_API_KEY || '',
    baseUrl: ttsProvider === 'deepseek' ? deepseekBaseUrl : (process.env.TTS_BASE_URL || openaiBaseUrl).replace(/\/+$/, ''),
    model: process.env.TTS_MODEL || 'gpt-4o-mini-tts',
    voice: process.env.TTS_VOICE || (ttsProvider === 'deepseek' ? 'stella' : 'alloy'),
  },
  vad: {
    threshold: num(process.env.VAD_THRESHOLD, 0.018),
    silenceMs: num(process.env.VAD_SILENCE_MS, 800),
    minSpeechMs: num(process.env.VAD_MIN_SPEECH_MS, 250),
    maxSpeechMs: num(process.env.VAD_MAX_SPEECH_MS, 15000),
    prerollMs: num(process.env.VAD_PREROLL_MS, 300),
  },
  debugVad: process.env.VAD_DEBUG === '1',
}

export const AUDIO = {
  /** 上行：客户端采集，16kHz mono s16le */
  uplink: { sampleRate: 16000, channels: 1, format: 'pcm_s16le' },
  /** 下行：TTS 播放，24kHz mono s16le */
  downlink: { sampleRate: 24000, channels: 1, format: 'pcm_s16le' },
}
