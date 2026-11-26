#!/usr/bin/env node
/**
 * 跨平台构建：替代 `rm -rf dist && NODE_ENV=production rspack build`。
 * Windows 没有 rm -rf，也不支持行内环境变量赋值，所以放到 Node 脚本里做。
 */
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
rmSync(path.join(root, 'dist'), { recursive: true, force: true })

const child = spawn(
  process.execPath,
  [path.join(root, 'node_modules/@rspack/cli/bin/rspack.js'), 'build', '-c', 'rspack.config.ts'],
  {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'production' },
  }
)
child.on('exit', (code) => process.exit(code ?? 0))
