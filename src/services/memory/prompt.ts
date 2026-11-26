import { useSettings } from '../settings.js'
import { useMemoryStore } from './store.js'
import type { MemoryItem } from './types.js'

/** 单次注入的字符预算，避免记忆挤占上下文 */
const BUDGET_CHARS = 1200
/** 单次注入的最大条数 */
const MAX_INJECTED = 10

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/

/** 中文按二元组、英文按单词切分，用于粗粒度关键词匹配（不引入向量模型，零依赖、零请求） */
const tokenize = (text: string): Set<string> => {
  const tokens = new Set<string>()
  const lower = text.toLowerCase()
  for (const word of lower.match(/[a-z0-9][a-z0-9_-]{1,}/g) ?? []) {
    tokens.add(word)
  }
  const cjkRun = lower.match(/[\u3400-\u9fff\uf900-\ufaff]+/g) ?? []
  for (const run of cjkRun) {
    if (run.length === 1) {
      tokens.add(run)
    }
    for (let i = 0; i + 1 < run.length; i++) {
      tokens.add(run.slice(i, i + 2))
    }
  }
  return tokens
}

const DAY = 24 * 60 * 60 * 1000

/** 打分：关键词命中优先，其次是最近写入的记忆 */
const scoreMemory = (memory: MemoryItem, tokens: Set<string>, now: number): number => {
  let score = 0
  if (tokens.size > 0) {
    const text = memory.text.toLowerCase()
    for (const token of tokens) {
      if (text.includes(token)) {
        score += CJK.test(token) ? 2 : 3
      }
    }
  }
  const age = now - memory.updatedAt
  if (age <= 7 * DAY) {
    score += 2
  } else if (age <= 30 * DAY) {
    score += 1
  }
  return score
}

/** 按与提问的相关性挑选要注入的记忆 */
export const selectMemories = (question: string): MemoryItem[] => {
  const { items } = useMemoryStore.getState()
  const enabled = items.filter((item) => item.enabled)
  if (enabled.length === 0) {
    return []
  }
  const now = Date.now()
  const tokens = tokenize(question)
  const ranked = enabled
    .map((memory) => ({ memory, score: scoreMemory(memory, tokens, now) }))
    .filter((entry) => entry.score > 0 || tokens.size === 0)
    .sort((a, b) => b.score - a.score || b.memory.updatedAt - a.memory.updatedAt)

  const picked: MemoryItem[] = []
  let used = 0
  for (const { memory } of ranked) {
    if (picked.length >= MAX_INJECTED) {
      break
    }
    if (used + memory.text.length > BUDGET_CHARS) {
      continue
    }
    picked.push(memory)
    used += memory.text.length
  }
  return picked
}

/**
 * 生成注入 system 的记忆片段。记忆库关闭或没有可用记忆时返回空串，
 * 此时请求内容与原生 demo 完全一致。
 */
export const buildMemoryPrompt = (question: string): string => {
  if (!useSettings.getState().memoryEnabled) {
    return ''
  }
  const picked = selectMemories(question)
  if (picked.length === 0) {
    return ''
  }
  const lines = picked.map((memory) => `- ${memory.text}`)
  return [
    '以下是用户要求长期记住的信息：',
    ...lines,
    '回答时自然地遵守这些信息；不要逐条复述，也不要声称在读取记忆库或上下文。',
  ].join('\n')
}
