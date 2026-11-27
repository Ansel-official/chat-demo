/**
 * 探测 V4 Pro 在 Anthropic 兼容接口上支持哪些扩展参数。
 * 每次只加一个特性，看服务端是否 400，从而定位边界。
 */
import { readFileSync } from 'node:fs'

const key = readFileSync(new URL('./deepseek.key', import.meta.url), 'utf8').trim()
const model = process.argv[2] ?? 'deepseek-v4-pro'

const base = {
  model,
  system: '该助手为DeepSeek，由深度求索公司创造。',
  messages: [{ role: 'user', content: '只回复两个字：收到' }],
  max_tokens: 64,
}

const cases = [
  ['最小请求', {}],
  ['thinking enabled', { thinking: { type: 'enabled' } }],
  ['effort high', { thinking: { type: 'enabled' }, output_config: { effort: 'high' } }],
  ['tools 空数组', { tools: [] }],
  ['tools read_url', { tools: [{ type: 'deepseek_read_url', name: 'deepseek_read_url' }] }],
  [
    'tools web_search',
    { tools: [{ type: 'deepseek_web_search', name: 'deepseek_web_search' }] },
  ],
  ['safety_check high', { safety_check: { level: 'high' } }],
  ['title enabled', { title: { enabled: true } }],
  [
    'latest_reminder',
    {
      messages: [
        { role: 'latest_reminder', content: '当前时间：2026-11-27' },
        { role: 'user', content: '只回复两个字：收到' },
      ],
    },
  ],
  ['图片输入', { messages: [{ role: 'user', content: [{ type: 'text', text: '这是什么' }] }] }],
]

for (const [name, extra] of cases) {
  const body = { ...base, ...extra }
  const started = Date.now()
  try {
    const response = await fetch('https://api.deepseek.com/anthropic/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    })
    const text = await response.text()
    let detail = ''
    try {
      const parsed = JSON.parse(text)
      detail = parsed?.error?.message ?? parsed?.content?.[0]?.text ?? ''
    } catch {
      detail = text.slice(0, 120)
    }
    const ok = response.ok
    console.log(
      `${ok ? '✅' : '❌'} ${name.padEnd(22)} ${response.status}  ${String(Date.now() - started).padStart(6)}ms  ${detail.slice(0, 110)}`
    )
  } catch (error) {
    console.log(`⚠️  ${name.padEnd(22)} 请求异常：${error.message}`)
  }
}
