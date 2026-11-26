import { streamMessage } from '../api/client.js'
import type { CreateMessageRequest } from '../api/types.js'
import { useSettings } from '../settings.js'
import { addMemory, getMemoryTexts, MAX_MEMORY_LENGTH } from './store.js'

/** 单轮最多写入的条数，避免一次对话刷出大量记忆 */
const MAX_PER_ROUND = 3
/** 太短的往来不值得提取 */
const MIN_QUESTION = 4
const MIN_ANSWER = 20
/** 提取请求的超时时间 */
const EXTRACT_TIMEOUT = 30_000

const EXTRACT_SYSTEM = [
  '你是一个记忆整理器。从用户与助手的对话中，提取关于「用户」的、值得长期记住的稳定信息。',
  '',
  '只提取这类内容：',
  '- 用户的身份、职业、所在地、长期目标',
  '- 用户明确表达的偏好、习惯、禁忌（例如「回答尽量简洁」「不要用表格」）',
  '- 用户与助手约定的长期规则（例如「以后都叫我老王」）',
  '',
  '不要提取：',
  '- 一次性任务的细节、临时上下文',
  '- 助手自己说过的话、模型的自我介绍',
  '- 需要依赖本次对话才能理解的内容',
  '',
  '规则：',
  '- 每条一句话，自包含，脱离上下文也能读懂',
  `- 每条不超过 ${MAX_MEMORY_LENGTH} 字`,
  '- 没有值得记住的信息时输出 []',
  '- 只输出 JSON 字符串数组，不要任何解释，例如：["用户是前端工程师","用户偏好中文回答"]',
].join('\n')

/** 从模型输出里找出 JSON 数组并解析成字符串列表 */
const parseMemories = (text: string): string[] => {
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start < 0 || end <= start) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1))
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length >= 4 && item.length <= MAX_MEMORY_LENGTH)
  } catch {
    return []
  }
}

/** 调用模型收集回复正文；失败返回空串，不影响对话 */
const requestExtraction = async (transcript: string): Promise<string> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), EXTRACT_TIMEOUT)
  try {
    const body: CreateMessageRequest = {
      model: 'deepseek-flash',
      system: EXTRACT_SYSTEM,
      messages: [{ role: 'user', content: transcript }],
      thinking: { type: 'disabled' },
      tools: [],
      safety_check: { level: 'high' },
    }
    let text = ''
    for await (const event of streamMessage(
      useSettings.getState().apiKey ?? '',
      body,
      controller.signal
    )) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        text += event.delta.text
      }
    }
    return text
  } catch {
    // 提取是后台增强，失败静默
    return ''
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 一轮对话结束后，后台判断有没有值得长期记住的信息并写入记忆库。
 * 关闭记忆库或自动提取时直接跳过；失败不影响主流程。
 */
export const maybeExtractMemory = async (
  sessionId: string,
  question: string,
  answer: string
): Promise<number> => {
  const settings = useSettings.getState()
  if (!settings.memoryEnabled || !settings.memoryAutoExtract) {
    return 0
  }
  if (question.trim().length < MIN_QUESTION || answer.trim().length < MIN_ANSWER) {
    return 0
  }

  const transcript = [
    '以下是用户与助手的一轮对话：',
    '',
    `用户：${question.slice(0, 2000)}`,
    '',
    `助手：${answer.slice(0, 4000)}`,
  ].join('\n')

  const raw = await requestExtraction(transcript)
  if (!raw.trim()) {
    return 0
  }
  const candidates = parseMemories(raw).slice(0, MAX_PER_ROUND)
  if (candidates.length === 0) {
    return 0
  }
  // 与已有记忆逐条比对，重复的由 addMemory 内部拦掉
  const before = getMemoryTexts().length
  let added = 0
  for (const text of candidates) {
    if ((await addMemory({ text, source: 'auto', sessionId })) === 'added') {
      added += 1
    }
  }
  if (added > 0) {
    // eslint-disable-next-line no-console
    console.info(`[memory] 自动记住 ${added} 条（原有 ${before} 条）`)
  }
  return added
}
