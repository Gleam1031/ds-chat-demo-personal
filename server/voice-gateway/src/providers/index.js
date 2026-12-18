import { mockAsr, mockLlm, mockTts } from './mock.js'
import { deepseekLlm } from './deepseek-llm.js'
import { deepseekAsr, deepseekTts } from './deepseek-audio.js'
import { openaiAsr, openaiTts } from './openai-audio.js'

/** 把配置解析成具体的 provider 函数；mock 永远是默认兜底。 */
export function createProviders(config) {
  const llm =
    config.llm.provider === 'deepseek'
      ? (messages, opts) => deepseekLlm(messages, { ...opts, config })
      : (messages, opts) => mockLlm(messages, opts)

  const asr =
    config.asr.provider === 'deepseek'
      ? async (input, opts = {}) => deepseekAsr(input.pcm, { ...opts, config })
      : config.asr.provider === 'openai'
        ? async (input, opts = {}) => openaiAsr(input.pcm, { ...opts, config })
        : async (input) => mockAsr(input)

  const tts =
    config.tts.provider === 'deepseek'
      ? (text, opts) => deepseekTts(text, { ...opts, config })
      : config.tts.provider === 'openai'
        ? (text, opts) => openaiTts(text, { ...opts, config })
        : (text, opts) => mockTts(text, opts)

  return { asr, llm, tts }
}
