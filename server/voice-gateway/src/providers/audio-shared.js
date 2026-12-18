/** 语音适配器公共工具：PCM 转 WAV 头、TTS 响应流按固定大小切块。 */

/** 把 16-bit 单声道 PCM 包装成 WAV（默认 16 kHz）。 */
export const wavFromPcm = (pcm, sampleRate = 16000) => {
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

/**
 * 从 fetch 响应体流式读取 24 kHz PCM，并切成 100 ms 一块。
 * 结尾不足 100 ms 的部分按 16-bit 对齐后输出。
 */
export async function* pcmChunksFromBody(body, chunkBytes = 4800) {
  let carry = Buffer.alloc(0)
  for await (const part of body) {
    carry = Buffer.concat([carry, Buffer.from(part)])
    while (carry.length >= chunkBytes) {
      const chunk = carry.subarray(0, chunkBytes)
      carry = carry.subarray(chunkBytes)
      yield chunk
    }
  }
  if (carry.length > 0) {
    const aligned = carry.length - (carry.length % 2)
    if (aligned > 0) yield carry.subarray(0, aligned)
  }
}
