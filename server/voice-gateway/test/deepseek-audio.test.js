import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { deepseekAsr, deepseekTts } from '../src/providers/deepseek-audio.js'

const readBody = (req) =>
  new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks)))
  })

const withServer = async (handler, callback) => {
  const server = http.createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    await callback(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

test('DeepSeek ASR posts a WAV file to /v1/tools/asr and returns text', async () => {
  let captured = null
  await withServer(
    async (req, res) => {
      captured = {
        url: req.url,
        auth: req.headers.authorization,
        contentType: req.headers['content-type'],
        body: await readBody(req),
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ request_id: 'req-test', text: ' 你好，DeepSeek ', duration_ms: 120 }))
    },
    async (baseUrl) => {
      const pcm = Buffer.alloc(320 * 2)
      for (let i = 0; i < 320; i += 1) pcm.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2)
      const text = await deepseekAsr(pcm, {
        config: { asr: { apiKey: 'test-key', baseUrl } },
      })
      assert.equal(text, '你好，DeepSeek')
    }
  )
  assert.equal(captured.url, '/v1/tools/asr')
  assert.equal(captured.auth, 'Bearer test-key')
  assert.match(captured.contentType, /^multipart\/form-data; boundary=/)
  assert.match(captured.body.toString('latin1'), /filename="speech\.wav"/)
  const wavOffset = captured.body.indexOf(Buffer.from('RIFF'))
  assert.ok(wavOffset >= 0, 'multipart 中应包含 WAV 数据')
  assert.equal(captured.body.subarray(wavOffset, wavOffset + 4).toString('ascii'), 'RIFF')
  assert.equal(captured.body.subarray(wavOffset + 8, wavOffset + 12).toString('ascii'), 'WAVE')
})

test('DeepSeek TTS posts voice/format and streams 24 kHz PCM in 100 ms chunks', async () => {
  let captured = null
  const pcm = Buffer.alloc(9601)
  for (let i = 0; i < pcm.length; i += 1) pcm[i] = i % 251
  await withServer(
    async (req, res) => {
      captured = {
        url: req.url,
        auth: req.headers.authorization,
        contentType: req.headers['content-type'],
        body: JSON.parse((await readBody(req)).toString('utf8')),
      }
      res.writeHead(200, { 'content-type': 'audio/pcm' })
      // 故意拆成不规则大小的两块，验证适配器按 4800 字节重组。
      res.write(pcm.subarray(0, 1234))
      res.write(pcm.subarray(1234))
      res.end()
    },
    async (baseUrl) => {
      const chunks = []
      for await (const chunk of deepseekTts('你好，我是 DeepSeek。', {
        config: { tts: { apiKey: 'test-key', baseUrl, voice: 'stella' } },
        voice: 'tide',
      })) {
        chunks.push(chunk)
      }
      assert.deepEqual(
        chunks.map((chunk) => chunk.length),
        [4800, 4800]
      )
      assert.deepEqual(Buffer.concat(chunks), pcm.subarray(0, 9600))
    }
  )
  assert.equal(captured.url, '/v1/tools/tts')
  assert.equal(captured.auth, 'Bearer test-key')
  assert.equal(captured.contentType, 'application/json')
  assert.deepEqual(captured.body, {
    text: '你好，我是 DeepSeek。',
    voice_id: 'tide',
    format: 'pcm',
    filter_markdown: true,
  })
})

test('DeepSeek audio adapters report HTTP errors and missing keys', async () => {
  await withServer(
    (req, res) => {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'unauthorized' }))
    },
    async (baseUrl) => {
      await assert.rejects(
        () => deepseekAsr(Buffer.alloc(320), { config: { asr: { apiKey: 'bad-key', baseUrl } } }),
        /DeepSeek ASR 401/
      )
      await assert.rejects(
        async () => {
          for await (const _ of deepseekTts('hello', {
            config: { tts: { apiKey: 'bad-key', baseUrl } },
          })) {
            // consume
          }
        },
        /DeepSeek TTS 401/
      )
    }
  )
  await assert.rejects(
    () => deepseekAsr(Buffer.alloc(320), { config: { asr: { apiKey: '', baseUrl: 'http://127.0.0.1:1' } } }),
    /DEEPSEEK_API_KEY/
  )
})
