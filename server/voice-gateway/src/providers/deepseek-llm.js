/** DeepSeek / OpenAI 兼容 chat-completions 流式适配器。 */
export async function* deepseekLlm(messages, { config, signal } = {}) {
  if (!config.llm.apiKey) throw new Error('DeepSeek LLM 需要 DEEPSEEK_API_KEY')
  const url = `${config.llm.baseUrl}/chat/completions`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.llm.apiKey}`,
    },
    body: JSON.stringify({
      model: config.llm.model,
      messages,
      stream: true,
      temperature: 0.7,
      max_tokens: 600,
    }),
    signal,
  })
  if (!response.ok || !response.body) {
    const body = await response.text().catch(() => '')
    throw new Error(`LLM ${response.status}: ${body.slice(0, 300)}`)
  }

  const decoder = new TextDecoder()
  let pending = ''
  for await (const chunk of response.body) {
    pending += decoder.decode(chunk, { stream: true })
    const lines = pending.split('\n')
    pending = lines.pop() || ''
    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (!data || data === '[DONE]') continue
      let payload
      try {
        payload = JSON.parse(data)
      } catch {
        continue
      }
      const delta = payload.choices?.[0]?.delta?.content
      if (delta) yield delta
    }
  }
}
