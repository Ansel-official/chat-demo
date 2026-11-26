import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { MemoryItem } from './types.js'

/**
 * 记忆库单独用一个 IndexedDB，不动会话库的结构与版本，
 * 避免升级记忆功能时影响已有会话数据。
 */
interface MemoryDB extends DBSchema {
  memories: { key: string; value: MemoryItem }
}

const DB_NAME = 'chat-demo-memory'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase<MemoryDB>> | null = null

const getDB = () =>
  (dbPromise ??= openDB<MemoryDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('memories')) {
        db.createObjectStore('memories', { keyPath: 'id' })
      }
    },
  }).catch((error: unknown) => {
    // 打开失败后允许重试，避免一直复用已拒绝的 Promise
    dbPromise = null
    throw error
  }))

/** 按更新时间倒序取出全部记忆 */
export const loadMemories = async (): Promise<MemoryItem[]> => {
  const items = await (await getDB()).getAll('memories')
  return items.sort((a, b) => b.updatedAt - a.updatedAt)
}

export const saveMemory = async (item: MemoryItem): Promise<void> => {
  await (await getDB()).put('memories', item)
}

export const deleteMemoryRecord = async (id: string): Promise<void> => {
  await (await getDB()).delete('memories', id)
}

export const clearMemoryRecords = async (): Promise<void> => {
  await (await getDB()).clear('memories')
}
