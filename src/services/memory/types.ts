/** 一条记忆：用户希望助手长期记住的稳定事实、偏好或约定 */
export type MemoryItem = {
  id: string
  /** 记忆正文，一句话，尽量自包含 */
  text: string
  /** 关键词标签，用于检索与管理 */
  tags: string[]
  /** 关闭后不再注入对话 */
  enabled: boolean
  /** manual：用户手动添加；auto：从对话中自动提取 */
  source: MemorySource
  /** 自动提取时的来源会话 */
  sessionId?: string
  createdAt: number
  updatedAt: number
}

export type MemorySource = 'manual' | 'auto'
