import http from 'node:http'
import { WebSocketServer } from 'ws'
import { config, AUDIO } from './config.js'
import { createProviders } from './providers/index.js'
import { VoiceSession } from './session.js'

const histories = new Map()
const providers = createProviders(config)

const log = (...args) => {
  const stamp = new Date().toISOString().slice(11, 23)
  console.log(`[${stamp}]`, ...args)
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(
      JSON.stringify({
        ok: true,
        service: 'ds-voice-gateway',
        audio: AUDIO,
        providers: {
          asr: config.asr.provider,
          llm: config.llm.provider,
          tts: config.tts.provider,
        },
        vad: config.vad,
      })
    )
    return
  }
  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ error: 'not found' }))
})

const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 })

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, 'http://localhost')
  if (url.pathname !== '/ws/voice-chat') {
    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
    socket.destroy()
    return
  }
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request)
  })
})

wss.on('connection', (ws) => {
  let session = null
  let closed = false
  log('ws connected')

  ws.on('message', (raw) => {
    let msg
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      ws.send(JSON.stringify({ type: 'error', code: 'BAD_JSON', message: '消息必须是 JSON', recoverable: true }))
      return
    }
    if (!msg || typeof msg.type !== 'string') return

    if (msg.type === 'start') {
      if (session) {
        ws.send(JSON.stringify({ type: 'error', code: 'ALREADY_STARTED', message: '会话已开始', recoverable: true }))
        return
      }
      session = new VoiceSession({
        ws,
        providers,
        config,
        histories,
        sessionId: typeof msg.sessionId === 'string' ? msg.sessionId : '',
        log,
      })
      session.onStart(msg)
      return
    }

    if (!session) {
      ws.send(JSON.stringify({ type: 'error', code: 'NOT_STARTED', message: '请先发送 start', recoverable: true }))
      return
    }

    if (msg.type === 'audio_chunk') {
      session.onAudio(msg)
      return
    }
    if (msg.type === 'interrupt') {
      session.onInterrupt()
      return
    }
    if (msg.type === 'set_voice') {
      session.onVoice(msg)
      return
    }
    if (msg.type === 'end') {
      session.onEnd()
      ws.close(1000, 'ended')
      return
    }
    ws.send(JSON.stringify({ type: 'error', code: 'UNKNOWN_TYPE', message: `未知消息类型: ${msg.type}`, recoverable: true }))
  })

  const cleanup = () => {
    if (closed) return
    closed = true
    session?.close()
    log('ws closed')
  }
  ws.on('close', cleanup)
  ws.on('error', (error) => {
    log('ws error:', error?.message || error)
    cleanup()
  })
})

// 清理 30 分钟无活动的会话历史
setInterval(
  () => {
    const cutoff = Date.now() - 30 * 60 * 1000
    for (const [id, entry] of histories) {
      if (entry.updatedAt < cutoff) histories.delete(id)
    }
  },
  60 * 1000
).unref()

server.listen(config.port, '0.0.0.0', () => {
  log(`voice gateway listening on 0.0.0.0:${config.port}`)
  log(`ws path: /ws/voice-chat  providers asr=${config.asr.provider} llm=${config.llm.provider} tts=${config.tts.provider}`)
})

const shutdown = () => {
  log('shutting down')
  for (const client of wss.clients) client.close(1001, 'server shutting down')
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 1500).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
