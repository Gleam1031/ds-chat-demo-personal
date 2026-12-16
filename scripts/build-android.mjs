#!/usr/bin/env node
/**
 * 一条命令构建 Android debug APK：
 *   build-web → cap copy android → gradlew assembleDebug → 复制到 ../DS-Demo-v<versionName>.apk
 *
 * 环境：需要 JAVA_HOME（JDK 17+）与 ANDROID_HOME/ANDROID_SDK_ROOT。
 * 用法：node scripts/build-android.mjs [--skip-web]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shellRoot = path.resolve(here, '..');
const args = new Set(process.argv.slice(2));

const run = (command, commandArgs, options = {}) => {
  console.log(`\n> ${command} ${commandArgs.join(' ')}`);
  execFileSync(command, commandArgs, { stdio: 'inherit', ...options });
};

if (!args.has('--skip-web')) {
  run(process.execPath, [path.join(here, 'build-web.mjs')]);
}

run(process.execPath, [path.join(shellRoot, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor'), 'copy', 'android']);

const androidDir = path.join(shellRoot, 'android');
const env = { ...process.env };
if (!env.JAVA_HOME && fs.existsSync('C:\\Android\\jdk-21')) env.JAVA_HOME = 'C:\\Android\\jdk-21';
if (!env.ANDROID_HOME && !env.ANDROID_SDK_ROOT && fs.existsSync('C:\\Android\\Sdk')) env.ANDROID_HOME = 'C:\\Android\\Sdk';

if (process.platform === 'win32') {
  run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'gradlew.bat assembleDebug --no-daemon'], {
    cwd: androidDir,
    env,
  });
} else {
  run('sh', ['./gradlew', 'assembleDebug', '--no-daemon'], { cwd: androidDir, env });
}

const apk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const gradle = fs.readFileSync(path.join(androidDir, 'app', 'build.gradle'), 'utf8');
const versionName = /versionName\s+"([^"]+)"/.exec(gradle)?.[1] || 'debug';
const target = path.resolve(shellRoot, '..', `DS-Demo-v${versionName}.apk`);
fs.copyFileSync(apk, target);
console.log(`\nAPK: ${apk}`);
console.log(`已复制：${target} (${(fs.statSync(target).size / 1024 / 1024).toFixed(2)} MB)`);
