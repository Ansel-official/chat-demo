import { create } from 'zustand'

/** 记忆库管理弹窗的开合状态 */
export const useMemoryDialog = create(() => ({ open: false }))

export const openMemoryDialog = () => useMemoryDialog.setState({ open: true })

export const closeMemoryDialog = () => useMemoryDialog.setState({ open: false })
