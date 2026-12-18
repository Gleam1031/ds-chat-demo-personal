import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 自动加载 gateway 根目录的 .env（Node >= 20.12）。
 * 外部已设置的环境变量优先级更高，方便临时覆盖。
 */
const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env')

if (fs.existsSync(envFile)) {
  if (typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(envFile)
    } catch (error) {
      console.warn(`[env] 无法加载 ${envFile}: ${error.message}`)
    }
  } else {
    console.warn('[env] 当前 Node 版本不支持 process.loadEnvFile，请升级到 Node 20.12 或更高版本')
  }
}
