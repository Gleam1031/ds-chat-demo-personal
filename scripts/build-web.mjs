#!/usr/bin/env node
/**
 * 可重复的 Web 构建：chat-demo 源码 → chat-demo/dist → deepseek-shell/dist → 注入壳层 UI。
 *
 * 不再手工改 dist/：所有壳层 JS/CSS 都在 scripts/ui/，由 apply-shell-ui.mjs 注入。
 * 用法：node scripts/build-web.mjs [--skip-patches] [--skip-chat-demo]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shellRoot = path.resolve(here, '..');
const chatDemo = path.resolve(shellRoot, '..', 'chat-demo');
const args = new Set(process.argv.slice(2));
const skipPatches = args.has('--skip-patches');
const skipChatDemo = args.has('--skip-chat-demo');

const run = (command, commandArgs, options = {}) => {
  console.log(`\n> ${command} ${commandArgs.join(' ')}`);
  execFileSync(command, commandArgs, { stdio: 'inherit', ...options });
};

const copyDir = (from, to) => {
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
};

if (!skipChatDemo) {
  if (!fs.existsSync(path.join(chatDemo, 'package.json'))) {
    console.error(`找不到 chat-demo：${chatDemo}`);
    process.exit(1);
  }
  if (!skipPatches) {
    // 幂等：已应用的 patch 会跳过；chat-demo 是独立 git 仓库
    run(process.execPath, [path.join(here, 'apply-chat-demo-patches.mjs')]);
  }
  const rspackBin = path.join(chatDemo, 'node_modules', '@rspack', 'cli', 'bin', 'rspack.js');
  if (!fs.existsSync(rspackBin)) {
    console.error(`找不到 chat-demo 依赖，请先在 ../chat-demo 安装依赖：${rspackBin}`);
    process.exit(1);
  }
  fs.rmSync(path.join(chatDemo, 'dist'), { recursive: true, force: true });
  run(process.execPath, [rspackBin, 'build', '-c', 'rspack.config.ts'], {
    cwd: chatDemo,
    env: { ...process.env, NODE_ENV: 'production' },
  });
}

const chatDist = path.join(chatDemo, 'dist');
if (!fs.existsSync(path.join(chatDist, 'index.html'))) {
  console.error(`chat-demo 构建产物缺失：${chatDist}/index.html`);
  process.exit(1);
}
const shellDist = path.join(shellRoot, 'dist');
copyDir(chatDist, shellDist);
console.log(`\n已复制 ${chatDist} -> ${shellDist}`);

run(process.execPath, [path.join(here, 'apply-shell-ui.mjs')]);

console.log('\nWeb 构建完成。下一步：node node_modules/@capacitor/cli/bin/capacitor copy android（或运行 node scripts/build-android.mjs）');
