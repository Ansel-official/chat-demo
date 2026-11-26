#!/usr/bin/env node
/**
 * 一条命令启动完整本地环境：
 *   1. 本地兼容网关（server/chat-gateway.mjs，端口 8809）
 *   2. 前端开发服务器（rspack serve，端口 8090）
 *   3. 等前端就绪后自动打开浏览器
 *
 * 已经手动启动过网关时不会重复启动（先探一次 /health）。
 */
import { spawn } from 'node:child_process'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const GATEWAY_URL = process.env.GATEWAY_URL || 'http://127.0.0.1:8809'
const APP_URL = process.env.APP_URL || 'http://localhost:8090'

const children = []

const run = (label, args, extraEnv = {}) => {
  const child = spawn(process.execPath, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  })
  children.push({ label, child })
  child.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`[start] ${label} 退出，code=${code}`)
    }
  })
  return child
}

const gatewayAlive = async () => {
  try {
    const response = await fetch(`${GATEWAY_URL}/health`, {
      signal: AbortSignal.timeout(1500),
    })
    return response.ok
  } catch {
    return false
  }
}

const waitFor = async (url, timeoutMs) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) })
      if (response.ok) {
        return true
      }
    } catch {
      // 还没起来，继续等
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return false
}

const openBrowser = (url) => {
  const command =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]
  try {
    spawn(command[0], command[1], { detached: true, stdio: 'ignore' }).unref()
  } catch {
    console.log(`[start] 请手动打开 ${url}`)
  }
}

const main = async () => {
  if (await gatewayAlive()) {
    console.log(`[start] 网关已在运行：${GATEWAY_URL}`)
  } else {
    console.log('[start] 启动本地兼容网关…')
    run('gateway', [path.join(root, 'server/chat-gateway.mjs')])
    if (!(await waitFor(`${GATEWAY_URL}/health`, 15_000))) {
      console.error('[start] 网关启动失败，请单独运行 pnpm gateway 查看报错')
      shutdown()
      return
    }
    console.log(`[start] 网关就绪：${GATEWAY_URL}`)
  }

  console.log('[start] 启动前端开发服务器…')
  run('dev', [path.join(root, 'node_modules/@rspack/cli/bin/rspack.js'), 'serve', '-c', 'rspack.config.ts'])

  if (await waitFor(APP_URL, 120_000)) {
    console.log(`[start] 打开 ${APP_URL}`)
    if (process.env.NO_OPEN !== '1') {
      openBrowser(APP_URL)
    }
  } else {
    console.error('[start] 前端启动超时，请查看上面的编译输出')
  }
}

const shutdown = () => {
  for (const { child } of children) {
    if (!child.killed) {
      child.kill()
    }
  }
  setTimeout(() => process.exit(0), 500)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

void main()
