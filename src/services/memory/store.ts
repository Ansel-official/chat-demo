import { create } from 'zustand'
import { createId } from '../../utils/id.js'
import * as db from './db.js'
import type { MemoryItem, MemorySource } from './types.js'

/** 记忆条数上限，防止自动提取无限增长 */
const MAX_MEMORIES = 500
/** 单条记忆长度上限（字符） */
export const MAX_MEMORY_LENGTH = 200

type MemoryState = {
  items: MemoryItem[]
  loaded: boolean
  loading: boolean
  error: boolean
  /** 管理面板里的搜索词，只在内存中 */
  query: string
}

export const useMemoryStore = create<MemoryState>(() => ({
  items: [],
  loaded: false,
  loading: false,
  error: false,
  query: '',
}))

const { getState: get, setState: set } = useMemoryStore

let loadTask: Promise<void> | null = null

/** 首次进入时加载；重复调用复用同一个任务 */
export const initMemories = (): Promise<void> => {
  if (get().loaded) {
    return Promise.resolve()
  }
  loadTask ??= (async () => {
    set({ loading: true, error: false })
    try {
      const items = await db.loadMemories()
      set({ items, loaded: true, loading: false })
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('[memory] 读取失败', error)
      set({ error: true, loading: false })
      loadTask = null
    }
  })()
  return loadTask
}

const sortItems = (items: MemoryItem[]) => [...items].sort((a, b) => b.updatedAt - a.updatedAt)

/** 归一化后比较，避免「用户喜欢简洁回答」与「用户喜欢简洁的回答」重复入库 */
const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .trim()

const exists = (items: MemoryItem[], text: string) => {
  const key = normalize(text)
  return key.length > 0 && items.some((item) => normalize(item.text) === key)
}

export const getMemoryTexts = () => get().items.map((item) => item.text)

export type AddMemoryResult = 'added' | 'duplicate' | 'empty' | 'full'

/** 新增一条记忆；内容重复、超长或数量到顶时给出原因 */
export const addMemory = async (input: {
  text: string
  source: MemorySource
  sessionId?: string
  tags?: string[]
}): Promise<AddMemoryResult> => {
  const text = input.text.trim().slice(0, MAX_MEMORY_LENGTH)
  if (!text) {
    return 'empty'
  }
  const { items } = get()
  if (exists(items, text)) {
    return 'duplicate'
  }
  if (items.length >= MAX_MEMORIES) {
    return 'full'
  }
  const now = Date.now()
  const item: MemoryItem = {
    id: createId(),
    text,
    tags: input.tags ?? [],
    enabled: true,
    source: input.source,
    sessionId: input.sessionId,
    createdAt: now,
    updatedAt: now,
  }
  set({ items: sortItems([item, ...items]) })
  try {
    await db.saveMemory(item)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[memory] 保存失败', error)
  }
  return 'added'
}

export const updateMemory = async (
  id: string,
  patch: Partial<Pick<MemoryItem, 'text' | 'tags' | 'enabled'>>
): Promise<void> => {
  const { items } = get()
  const current = items.find((item) => item.id === id)
  if (!current) {
    return
  }
  const next: MemoryItem = {
    ...current,
    ...patch,
    text: (patch.text ?? current.text).trim().slice(0, MAX_MEMORY_LENGTH) || current.text,
    updatedAt: Date.now(),
  }
  set({ items: sortItems(items.map((item) => (item.id === id ? next : item))) })
  try {
    await db.saveMemory(next)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[memory] 更新失败', error)
  }
}

export const removeMemory = async (id: string): Promise<void> => {
  set({ items: get().items.filter((item) => item.id !== id) })
  try {
    await db.deleteMemoryRecord(id)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[memory] 删除失败', error)
  }
}

export const clearMemories = async (): Promise<void> => {
  set({ items: [] })
  try {
    await db.clearMemoryRecords()
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[memory] 清空失败', error)
  }
}

export const toggleMemory = (id: string, enabled: boolean) => updateMemory(id, { enabled })

export const setMemoryQuery = (query: string) => set({ query })
