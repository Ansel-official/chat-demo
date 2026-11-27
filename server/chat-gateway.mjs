#!/usr/bin/env node
/**
 * 本地兼容网关：让 chat-demo 前端（Anthropic Messages 协议）能在没有 DeepSeek API Key 时也跑起来。
 *
 * 两种上游模式：
 *  1. native  —— 配置了 DeepSeek API Key 时，原样转发到 https://api.deepseek.com
 *                联网搜索、读链接、Files、TTS/ASR 全部可用，功能零损失。
 *  2. bridge  —— 没有 Key 时，转发到本机 OpenAI 兼容模型网关（默认 127.0.0.1:8791），
 *                在这里把 Anthropic 请求/SSE 与 OpenAI Chat Completions 互转。
 *                聊天、思考、图片可用；联网搜索/读链接/文档解析/TTS 不可用。
 *
 * 前端只认一个 API 地址，模式切换只改服务端配置。
 */
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CONFIG_PATH = process.env.GATEWAY_CONFIG || path.join(HERE, 'gateway.config.json')

/** 读配置：文件不存在时全部取默认值 */
const readConfig = () => {
  if (!existsSync(CONFIG_PATH)) {
    return {}
  }
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, 'utf8'))
  } catch (error) {
    console.error(`[gateway] 配置文件解析失败，使用默认配置：${error.message}`)
    return {}
  }
}

const config = readConfig()
const PORT = Number(process.env.PORT || config.port || 8809)
const HOST = process.env.HOST || config.host || '127.0.0.1'
const UPSTREAM = (process.env.UPSTREAM || config.upstreamUrl || 'http://127.0.0.1:8791/v1').replace(
  /\/+$/,
  ''
)
const FILES_DIR = path.join(HERE, '.files')
const MAX_UPLOAD = Number(config.maxUploadBytes || 32 * 1024 * 1024)

/** 读取密钥文件；相对路径按网关所在目录解析 */
const readKeyFile = (file) => {
  if (!file) {
    return ''
  }
  const resolved = path.isAbsolute(file) ? file : path.join(HERE, '..', file)
  if (!existsSync(resolved)) {
    return ''
  }
  try {
    return readFileSync(resolved, 'utf8').trim()
  } catch {
    return ''
  }
}

const UPSTREAM_KEY =
  process.env.UPSTREAM_KEY ||
  config.upstreamKey ||
  readKeyFile(config.upstreamKeyFile) ||
  readKeyFile('C:\\Users\\Administrator\\.dsh\\model-bridge\\key')

const NATIVE_KEY =
  process.env.DEEPSEEK_API_KEY ||
  config.nativeKey ||
  readKeyFile(config.nativeKeyFile) ||
  readKeyFile(path.join(HERE, 'deepseek.key'))

const NATIVE_ORIGIN = (config.nativeOrigin || 'https://api.deepseek.com').replace(/\/+$/, '')
const MODE = NATIVE_KEY ? 'native' : 'bridge'

/** 前端模型名 → 上游模型名 */
const MODEL_MAP = {
  'deepseek-flash': 'deepseek-account/deepseek-flash',
  'deepseek-v4-pro': 'deepseek-account/deepseek-v4-pro',
  ...(config.modelMap || {}),
}

const mapModel = (model) => MODEL_MAP[model] || config.defaultModel || MODEL_MAP['deepseek-flash']

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
  'access-control-allow-headers': '*',
  'access-control-expose-headers': 'x-ds-request-id',
  'access-control-max-age': '86400',
}

const log = (...args) => console.log(`[gateway] ${new Date().toISOString().slice(11, 19)}`, ...args)

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

const sendJson = (res, status, body) => {
  const data = Buffer.from(JSON.stringify(body))
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(data.length),
    ...CORS,
  })
  res.end(data)
}

const sendError = (res, status, message, type = 'invalid_request_error') =>
  sendJson(res, status, { type: 'error', error: { type, message } })

/** 读取整个请求体，超过上限直接断开 */
const readBody = (req, limit = MAX_UPLOAD) =>
  new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体超过上限'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })

const readJsonBody = async (req) => {
  const raw = await readBody(req)
  if (!raw.length) {
    return {}
  }
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    throw new Error('请求体不是合法 JSON')
  }
}

/** 从上游错误响应里取出可读信息 */
const upstreamErrorMessage = async (response) => {
  const text = await response.text().catch(() => '')
  try {
    const body = JSON.parse(text)
    const message = body?.error?.message || body?.message
    if (typeof message === 'string' && message) {
      return message
    }
  } catch {
    // 非 JSON 原文直接返回
  }
  return text || `上游返回 ${response.status}`
}

// ---------------------------------------------------------------------------
// 附件：本地存下上传的原件，供 bridge 模式内联为 data URL
// ---------------------------------------------------------------------------

/** file_id → { name, mime, data } */
const fileStore = new Map()

const saveUpload = (name, mime, data) => {
  const id = `file_${randomUUID().replace(/-/g, '')}`
  fileStore.set(id, { name, mime, data })
  // 落盘一份，网关重启后仍能引用同一会话里的历史附件
  try {
    mkdirSync(FILES_DIR, { recursive: true })
    writeFileSync(path.join(FILES_DIR, `${id}.bin`), data)
    writeFileSync(
      path.join(FILES_DIR, `${id}.json`),
      JSON.stringify({ name, mime, size: data.length })
    )
  } catch (error) {
    log(`附件落盘失败（不影响本次对话）：${error.message}`)
  }
  return id
}

const loadUpload = (id) => {
  if (fileStore.has(id)) {
    return fileStore.get(id)
  }
  try {
    const meta = JSON.parse(readFileSync(path.join(FILES_DIR, `${id}.json`), 'utf8'))
    const data = readFileSync(path.join(FILES_DIR, `${id}.bin`))
    const entry = { name: meta.name, mime: meta.mime, data }
    fileStore.set(id, entry)
    return entry
  } catch {
    return null
  }
}

const dropUpload = (id) => {
  fileStore.delete(id)
  for (const suffix of ['.bin', '.json']) {
    try {
      rmSync(path.join(FILES_DIR, `${id}${suffix}`), { force: true })
    } catch {
      // 文件本来就不存在
    }
  }
}

/** 解析 multipart/form-data，取出第一个 file 字段与 purpose */
const parseMultipart = (buffer, contentType) => {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '')
  const boundary = (match?.[1] || match?.[2] || '').trim()
  if (!boundary) {
    throw new Error('缺少 multipart boundary')
  }
  const delimiter = Buffer.from(`--${boundary}`)
  const parts = []
  let start = buffer.indexOf(delimiter)
  if (start < 0) {
    throw new Error('multipart 内容为空')
  }
  start += delimiter.length
  for (;;) {
    if (buffer[start] === 0x2d && buffer[start + 1] === 0x2d) {
      break
    }
    // 跳过 CRLF
    start += 2
    const headerEnd = buffer.indexOf('\r\n\r\n', start)
    if (headerEnd < 0) {
      break
    }
    const headers = buffer.subarray(start, headerEnd).toString('utf8')
    const bodyStart = headerEnd + 4
    const next = buffer.indexOf(delimiter, bodyStart)
    if (next < 0) {
      break
    }
    // 去掉分隔符前的 CRLF
    const body = buffer.subarray(bodyStart, next - 2)
    const name = /name="([^"]*)"/i.exec(headers)?.[1] ?? ''
    const filename = /filename="([^"]*)"/i.exec(headers)?.[1]
    const type = /content-type:\s*([^\r\n]+)/i.exec(headers)?.[1]?.trim()
    parts.push({ name, filename, type, body })
    start = next + delimiter.length
  }
  return parts
}

// ---------------------------------------------------------------------------
// Anthropic → OpenAI 请求转换
// ---------------------------------------------------------------------------

const systemToText = (system) => {
  if (!system) {
    return ''
  }
  if (typeof system === 'string') {
    return system
  }
  if (Array.isArray(system)) {
    return system
      .map((block) => (typeof block === 'string' ? block : (block?.text ?? '')))
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

/** 用户内容块 → OpenAI content */
const userContent = (content, warn) => {
  if (typeof content === 'string') {
    return content
  }
  if (!Array.isArray(content)) {
    return ''
  }
  const parts = []
  for (const block of content) {
    if (block?.type === 'text') {
      parts.push({ type: 'text', text: String(block.text ?? '') })
      continue
    }
    if (block?.type === 'image' || block?.type === 'document') {
      const file = loadUpload(block?.source?.file_id)
      if (!file) {
        warn('附件已失效，已跳过')
        continue
      }
      if (block.type === 'image' && file.mime.startsWith('image/')) {
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${file.mime};base64,${file.data.toString('base64')}` },
        })
      } else {
        parts.push({
          type: 'text',
          text: `[附件：${file.name}（本地通道不支持文档解析，仅图片可作为图片输入）]`,
        })
      }
    }
  }
  const onlyText = parts.every((part) => part.type === 'text')
  if (onlyText) {
    return parts.map((part) => part.text).join('\n')
  }
  return parts
}

/** 助手历史：只回传正文，丢弃思考与工具块（上游不接受历史 reasoning） */
const assistantText = (content) => {
  if (typeof content === 'string') {
    return content
  }
  if (!Array.isArray(content)) {
    return ''
  }
  return content
    .filter((block) => block?.type === 'text')
    .map((block) => String(block.text ?? ''))
    .join('')
}

const toOpenAI = (body) => {
  const warnings = []
  const warn = (message) => {
    if (!warnings.includes(message)) {
      warnings.push(message)
    }
  }
  if (Array.isArray(body.tools) && body.tools.length) {
    warn('本地通道不支持联网搜索与读链接，已忽略这些服务端工具')
  }

  const messages = []
  const system = systemToText(body.system)
  if (system.trim()) {
    messages.push({ role: 'system', content: system })
  }

  // latest_reminder 是 DeepSeek 的扩展角色，合并到紧随其后的用户消息里
  let reminder = ''
  for (const message of body.messages ?? []) {
    if (message?.role === 'latest_reminder') {
      reminder = String(message.content ?? '').trim()
      continue
    }
    if (message?.role === 'user') {
      const content = userContent(message.content, warn)
      if (typeof content === 'string' && reminder) {
        messages.push({ role: 'user', content: `${reminder}\n\n${content}` })
        reminder = ''
        continue
      }
      messages.push({ role: 'user', content })
      continue
    }
    if (message?.role === 'assistant') {
      const text = assistantText(message.content)
      if (text.trim()) {
        messages.push({ role: 'assistant', content: text })
      }
    }
  }

  // 末尾 assistant 是「续写」用的 prefilling，OpenAI 兼容端点不支持，去掉后让模型重新生成
  if (messages.at(-1)?.role === 'assistant') {
    messages.pop()
  }
  if (!messages.some((message) => message.role !== 'system')) {
    messages.push({ role: 'user', content: '你好' })
  }

  const payload = {
    model: mapModel(body.model),
    messages,
    stream: true,
    stream_options: { include_usage: true },
  }
  if (Number.isFinite(body.max_tokens)) {
    payload.max_tokens = body.max_tokens
  }
  if (config.sendReasoningEffort !== false) {
    // thinking 决定开关，output_config.effort 决定强度；关闭思考时统一发 none
    const effort = body.output_config?.effort
    payload.reasoning_effort =
      body.thinking?.type === 'enabled' ? (typeof effort === 'string' ? effort : 'high') : 'none'
  }
  return { payload, warnings }
}

// ---------------------------------------------------------------------------
// OpenAI SSE → Anthropic SSE
// ---------------------------------------------------------------------------

/** 上游 finish_reason → Anthropic stop_reason */
const mapStopReason = (reason) => {
  switch (reason) {
    case 'length':
      return 'max_tokens'
    case 'tool_calls':
    case 'function_call':
      return 'tool_use'
    case 'content_filter':
      return 'refusal'
    default:
      return 'end_turn'
  }
}

/** 从用户第一句话里取一个像样的标题 */
const makeTitle = (messages) => {
  for (const message of messages ?? []) {
    if (message?.role !== 'user') {
      continue
    }
    const text =
      typeof message.content === 'string'
        ? message.content
        : (message.content ?? [])
            .filter((block) => block?.type === 'text')
            .map((block) => block.text)
            .join(' ')
    const clean = String(text)
      .replace(/^\[[^\]]*\]\s*/u, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (clean) {
      return clean.length > 24 ? `${clean.slice(0, 24)}…` : clean
    }
  }
  return ''
}

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)

const makeUsage = (usage, estimate) => ({
  input_tokens: isNumber(usage?.prompt_tokens) ? usage.prompt_tokens : estimate.input,
  cache_creation_input_tokens: isNumber(usage?.prompt_tokens_details?.cached_tokens)
    ? 0
    : 0,
  cache_read_input_tokens: isNumber(usage?.prompt_tokens_details?.cached_tokens)
    ? usage.prompt_tokens_details.cached_tokens
    : 0,
  output_tokens: isNumber(usage?.completion_tokens) ? usage.completion_tokens : estimate.output,
})

/** bridge 模式的 /messages：读完上游流后逐帧翻译 */
const bridgeMessages = async (req, res, body) => {
  const { payload, warnings } = toOpenAI(body)
  const messageId = randomUUID()
  const title = body.title?.enabled ? makeTitle(body.messages) : ''

  let upstream
  try {
    upstream = await fetch(`${UPSTREAM}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(UPSTREAM_KEY ? { authorization: `Bearer ${UPSTREAM_KEY}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(Number(config.upstreamTimeoutMs || 300_000)),
    })
  } catch (error) {
    return sendError(res, 502, `无法连接上游模型网关（${UPSTREAM}）：${error.message}`, 'api_error')
  }

  if (!upstream.ok) {
    const message = await upstreamErrorMessage(upstream)
    return sendError(res, upstream.status, message, 'api_error')
  }
  if (!upstream.body) {
    return sendError(res, 502, '上游没有返回流式内容', 'api_error')
  }

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-ds-request-id': messageId,
    ...CORS,
  })

  const write = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  const estimate = { input: 0, output: 0 }
  let blockIndex = -1
  let thinkingOpen = false
  let textOpen = false
  let finishReason = null
  let usage = null
  let textChars = 0

  const closeThinking = () => {
    if (thinkingOpen) {
      write('content_block_stop', { type: 'content_block_stop', index: blockIndex })
      thinkingOpen = false
    }
  }
  const openText = () => {
    if (!textOpen) {
      blockIndex += 1
      write('content_block_start', {
        type: 'content_block_start',
        index: blockIndex,
        content_block: { type: 'text', text: '', citations: [] },
      })
      textOpen = true
    }
  }

  write('message_start', {
    type: 'message_start',
    message: {
      id: messageId,
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: makeUsage(null, { input: 0, output: 0 }),
    },
  })
  if (warnings.length) {
    log(`提醒：${warnings.join('；')}`)
  }

  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for await (const chunk of upstream.body) {
      buffer += decoder.decode(chunk, { stream: true })
      let lineEnd = buffer.indexOf('\n')
      while (lineEnd >= 0) {
        const line = buffer.slice(0, lineEnd).trim()
        buffer = buffer.slice(lineEnd + 1)
        lineEnd = buffer.indexOf('\n')
        if (!line.startsWith('data:')) {
          continue
        }
        const data = line.slice(5).trim()
        if (!data || data === '[DONE]') {
          continue
        }
        let parsed
        try {
          parsed = JSON.parse(data)
        } catch {
          continue
        }
        if (parsed?.error) {
          write('error', { type: 'error', error: parsed.error })
          continue
        }
        if (parsed?.usage) {
          usage = parsed.usage
        }
        const choice = parsed?.choices?.[0]
        if (!choice) {
          continue
        }
        if (choice.finish_reason) {
          finishReason = choice.finish_reason
        }
        const delta = choice.delta ?? {}
        if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
          if (!thinkingOpen) {
            blockIndex += 1
            write('content_block_start', {
              type: 'content_block_start',
              index: blockIndex,
              content_block: { type: 'thinking', thinking: '', signature: '' },
            })
            thinkingOpen = true
          }
          write('content_block_delta', {
            type: 'content_block_delta',
            index: blockIndex,
            delta: { type: 'thinking_delta', thinking: delta.reasoning_content },
          })
        }
        if (typeof delta.content === 'string' && delta.content) {
          closeThinking()
          openText()
          textChars += delta.content.length
          write('content_block_delta', {
            type: 'content_block_delta',
            index: blockIndex,
            delta: { type: 'text_delta', text: delta.content },
          })
        }
      }
    }

    closeThinking()
    if (textOpen) {
      write('content_block_stop', { type: 'content_block_stop', index: blockIndex })
    }
    estimate.output = Math.ceil(textChars / 1.6)
    write('message_delta', {
      type: 'message_delta',
      delta: {
        stop_reason: mapStopReason(finishReason),
        stop_sequence: null,
        ...(title ? { title } : {}),
      },
      usage: makeUsage(usage, estimate),
    })
    write('message_stop', { type: 'message_stop' })
    res.end()
    log(`完成 model=${payload.model} 输出约 ${textChars} 字`)
  } catch (error) {
    log(`流中断：${error.message}`)
    try {
      write('error', { type: 'error', error: { type: 'api_error', message: error.message } })
    } catch {
      // 连接已断开
    }
    res.end()
  }
}

// ---------------------------------------------------------------------------
// native 模式：原样转发到 DeepSeek 官方 API
// ---------------------------------------------------------------------------

/**
 * native 模式的密钥选择：前端设置里填了真实 Key（x-api-key 形如 sk-…）就用它，
 * 这样用户可以在应用内换自己的 Key 计费；没填则用网关自带 Key。
 */
const pickNativeKey = (req) => {
  const fromClient = req.headers['x-api-key'] || /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1]
  const key = typeof fromClient === 'string' ? fromClient.trim() : ''
  return key.startsWith('sk-') ? key : NATIVE_KEY
}

const nativeForward = async (req, res, url, body) => {
  const target = `${NATIVE_ORIGIN}${url.pathname}${url.search}`
  const headers = {
    'x-api-key': pickNativeKey(req),
    'anthropic-version': req.headers['anthropic-version'] || '2023-06-01',
    'content-type': req.headers['content-type'] || 'application/json',
  }
  for (const name of ['anthropic-beta', 'accept']) {
    if (req.headers[name]) {
      headers[name] = req.headers[name]
    }
  }
  let upstream
  try {
    upstream = await fetch(target, { method: req.method, headers, body })
  } catch (error) {
    return sendError(res, 502, `无法连接 DeepSeek API：${error.message}`, 'api_error')
  }
  const passthrough = {}
  for (const name of ['content-type', 'cache-control', 'x-ds-request-id']) {
    const value = upstream.headers.get(name)
    if (value) {
      passthrough[name] = value
    }
  }
  res.writeHead(upstream.status, { ...passthrough, ...CORS })
  if (!upstream.body) {
    res.end()
    return
  }
  for await (const chunk of upstream.body) {
    res.write(chunk)
  }
  res.end()
}

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

const MODELS = [
  { id: 'deepseek-flash', object: 'model', owned_by: 'deepseek' },
  { id: 'deepseek-v4-pro', object: 'model', owned_by: 'deepseek' },
]

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || `127.0.0.1:${PORT}`}`)

  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS)
    res.end()
    return
  }

  try {
    // 健康检查与模式信息
    if (url.pathname === '/health') {
      return sendJson(res, 200, {
        ok: true,
        mode: MODE,
        upstream: MODE === 'bridge' ? UPSTREAM : NATIVE_ORIGIN,
        models: Object.keys(MODEL_MAP),
      })
    }

    // 校验 API Key：本地通道不校验，任何 key 都放行
    if (url.pathname === '/models') {
      if (MODE === 'native') {
        return await nativeForward(req, res, url, null)
      }
      return sendJson(res, 200, { object: 'list', data: MODELS })
    }

    // 聊天主接口
    if (
      url.pathname === '/anthropic/v1/messages' ||
      url.pathname === '/anthropic/messages' ||
      url.pathname === '/v1/messages'
    ) {
      if (req.method !== 'POST') {
        return sendError(res, 405, '只支持 POST')
      }
      if (MODE === 'native') {
        const raw = await readBody(req)
        // 一行请求摘要，便于确认模型与推理强度是否按界面选择发出
        try {
          const meta = JSON.parse(raw.toString('utf8'))
          log(
            `messages model=${meta.model} effort=${meta.output_config?.effort ?? '-'} thinking=${meta.thinking?.type ?? '-'} tools=${(meta.tools ?? []).length}`
          )
        } catch {
          // 非 JSON 请求体交给上游判断
        }
        return await nativeForward(req, res, url, raw)
      }
      const body = await readJsonBody(req)
      return await bridgeMessages(req, res, body)
    }

    // 附件上传
    if (url.pathname === '/anthropic/v1/files' && req.method === 'POST') {
      if (MODE === 'native') {
        const raw = await readBody(req)
        return await nativeForward(req, res, url, raw)
      }
      const raw = await readBody(req)
      const parts = parseMultipart(raw, req.headers['content-type'])
      const filePart = parts.find((part) => part.name === 'file' && part.filename)
      if (!filePart) {
        return sendError(res, 400, '没有收到文件')
      }
      const purpose = parts.find((part) => part.name === 'purpose')?.body.toString('utf8') ?? ''
      const mime = filePart.type || 'application/octet-stream'
      if (purpose && !mime.startsWith('image/')) {
        return sendError(
          res,
          400,
          '本地通道只支持图片附件；PDF / Word 等文档需要配置 DeepSeek API Key 后使用'
        )
      }
      const id = saveUpload(filePart.filename, mime, filePart.body)
      log(`附件已保存 ${filePart.filename} (${mime}, ${filePart.body.length} 字节)`)
      return sendJson(res, 200, {
        id,
        type: 'file',
        size_bytes: filePart.body.length,
        created_at: new Date().toISOString(),
        filename: filePart.filename,
        mime_type: mime,
      })
    }

    // 删除附件
    const fileMatch = /^\/anthropic\/v1\/files\/([^/]+)$/.exec(url.pathname)
    if (fileMatch && req.method === 'DELETE') {
      if (MODE === 'native') {
        return await nativeForward(req, res, url, null)
      }
      dropUpload(decodeURIComponent(fileMatch[1]))
      return sendJson(res, 200, { type: 'file_deleted', id: decodeURIComponent(fileMatch[1]) })
    }

    // 语音：本地通道不支持，给出可执行的提示
    if (url.pathname === '/v1/tools/tts' || url.pathname === '/v1/tools/asr') {
      if (MODE === 'native') {
        const raw = await readBody(req)
        return await nativeForward(req, res, url, raw)
      }
      return sendError(
        res,
        501,
        '本地通道不支持语音功能；在 server/gateway.config.json 里配置 DeepSeek API Key 后可启用',
        'not_implemented'
      )
    }

    return sendError(res, 404, `未知路径 ${url.pathname}`)
  } catch (error) {
    log(`处理 ${req.method} ${url.pathname} 失败：${error?.stack || error}`)
    if (!res.headersSent) {
      sendError(res, 500, error?.message || '网关内部错误', 'api_error')
    } else {
      res.end()
    }
  }
})

mkdirSync(FILES_DIR, { recursive: true })
server.listen(PORT, HOST, () => {
  log(`已启动 http://${HOST}:${PORT}  模式=${MODE}`)
  if (MODE === 'bridge') {
    log(`上游：${UPSTREAM}（${UPSTREAM_KEY ? '已带密钥' : '无密钥'}）`)
    log('提示：配置 DeepSeek API Key 后可启用联网搜索、读链接、文档与语音')
  } else {
    log(`上游：${NATIVE_ORIGIN}（官方 API，全部功能可用）`)
  }
})

const shutdown = () => {
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 3000)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
