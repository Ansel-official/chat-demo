#!/usr/bin/env node
/**
 * 网关冒烟测试：发一次真实请求，检查事件序列是否符合前端解析器的要求。
 *
 *   node server/smoke-test.mjs                        # 基本对话
 *   node server/smoke-test.mjs --search               # 带联网搜索
 *   node server/smoke-test.mjs --thinking             # 带深度思考
 *   node server/smoke-test.mjs --model deepseek-v4-pro --prompt "你好"
 */
const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}

const GATEWAY = value('gateway', 'http://127.0.0.1:8809')
const model = value('model', 'deepseek-flash')
const prompt = value('prompt', '用一句话解释什么是记忆库。')
const thinking = flag('thinking')
const search = flag('search')

const tools = [{ type: 'deepseek_read_url', name: 'deepseek_read_url' }]
if (search) {
  tools.push({ type: 'deepseek_web_search', name: 'deepseek_web_search' })
}

const request = {
  model,
  system: '该助手为DeepSeek，由深度求索公司创造。',
  messages: [{ role: 'user', content: prompt }],
  thinking: { type: thinking ? 'enabled' : 'disabled' },
  safety_check: { level: 'high' },
  tools,
  title: { enabled: true },
  stream: true,
}

const health = await fetch(`${GATEWAY}/health`).then((response) => response.json())
console.log(`网关模式：${health.mode}  上游：${health.upstream}`)
console.log(`请求：model=${model} thinking=${thinking} search=${search}`)
console.log(`提问：${prompt}\n`)

const started = Date.now()
const response = await fetch(`${GATEWAY}/anthropic/v1/messages`, {
  method: 'POST',
  headers: { 'x-api-key': 'local', 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
  body: JSON.stringify(request),
})

if (!response.ok) {
  console.error(`HTTP ${response.status}: ${await response.text()}`)
  process.exit(1)
}

const reader = response.body.getReader()
const decoder = new TextDecoder()
let buffer = ''
const kinds = []
let text = ''
let thinkingText = ''
const toolsCalled = []
let stopReason = null
let title = null
let usage = null
let firstByteMs = null

for (;;) {
  const { done, value: chunk } = await reader.read()
  if (done) {
    break
  }
  firstByteMs ??= Date.now() - started
  buffer += decoder.decode(chunk, { stream: true })
  for (;;) {
    const split = buffer.indexOf('\n\n')
    if (split < 0) {
      break
    }
    const block = buffer.slice(0, split)
    buffer = buffer.slice(split + 2)
    let event = null
    let data = null
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) {
        event = line.slice(7)
      } else if (line.startsWith('data: ')) {
        data = line.slice(6)
      }
    }
    if (!event || !data) {
      continue
    }
    const payload = JSON.parse(data)
    kinds.push(event)
    if (event === 'content_block_start') {
      const blockStart = payload.content_block ?? {}
      if (blockStart.type === 'thinking') {
        kinds.push('(thinking)')
      }
      if (blockStart.type === 'server_tool_use') {
        toolsCalled.push(blockStart.name)
      }
    }
    if (event === 'content_block_delta') {
      if (payload.delta.type === 'text_delta') {
        text += payload.delta.text
      } else if (payload.delta.type === 'thinking_delta') {
        thinkingText += payload.delta.thinking
      }
    }
    if (event === 'message_delta') {
      stopReason = payload.delta.stop_reason
      title = payload.delta.title ?? null
      usage = payload.usage ?? null
    }
  }
}

const totalMs = Date.now() - started
console.log(`事件序列：${kinds.join(' → ')}\n`)
console.log(`首字节：${firstByteMs}ms  总耗时：${totalMs}ms  停止原因：${stopReason}`)
console.log(`思考：${thinkingText.length} 字符  正文：${text.length} 字符`)
console.log(`自动标题：${title ?? '（无）'}`)
console.log(`服务端工具调用：${toolsCalled.length ? toolsCalled.join(', ') : '（无）'}`)
console.log(`用量：${usage ? JSON.stringify(usage) : '（无）'}`)
console.log(`\n--- 正文 ---\n${text.slice(0, 600)}`)

// 校验：前端解析器要求 message_start 开头、message_stop 结尾，usage 四个字段齐全
const problems = []
if (kinds[0] !== 'message_start') problems.push('缺少 message_start')
if (kinds.at(-1) !== 'message_stop') problems.push('缺少 message_stop')
if (!stopReason) problems.push('缺少 stop_reason')
if (!usage || ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'].some((key) => typeof usage[key] !== 'number')) {
  problems.push('usage 字段不完整')
}
if (!text.trim()) problems.push('正文为空')
console.log(problems.length ? `\n❌ 不合规：${problems.join('；')}` : '\n✅ 事件序列与用量字段合规')
process.exit(problems.length ? 1 : 0)
