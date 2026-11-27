import { create } from 'zustand'
import type { ChatModel, Effort } from './api/types.js'
import type { TtsVoice } from './api/speech.js'
import { normalizeLocation, type UserLocation } from './location.js'

export type Locale = 'zh-CN' | 'en-US'

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

/**
 * 本机设置，存 localStorage：API Key、语言、主题、位置、朗读音色、
 * 模型与推理强度、智能搜索开关、侧边栏收起状态、记忆库开关
 */
type Settings = {
  apiKey: string | null
  locale: Locale
  themePreference: ThemePreference
  location: UserLocation | null
  ttsVoice: TtsVoice
  /** 当前使用的模型 */
  model: ChatModel
  /** 推理强度；none 等于关闭思考 */
  effort: Effort
  search: boolean
  siderCollapsed: boolean
  /** 启用记忆库：把相关记忆注入 system prompt */
  memoryEnabled: boolean
  /** 自动提取：每轮对话后判断是否值得记住 */
  memoryAutoExtract: boolean
}

const KEYS = {
  apiKey: 'chat-demo:api-key',
  locale: 'chat-demo:locale',
  location: 'chat-demo:location',
  themePreference: 'chat-demo:theme-preference',
  ttsVoice: 'chat-demo:tts-voice',
  model: 'chat-demo:model',
  effort: 'chat-demo:effort',
  search: 'chat-demo:search',
  siderCollapsed: 'chat-demo:sider-collapsed',
  memoryEnabled: 'chat-demo:memory-enabled',
  memoryAutoExtract: 'chat-demo:memory-auto-extract',
} as const

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

const initialLocation = (): UserLocation | null => {
  try {
    const location = normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null'))
    if (!location) {
      return null
    }
    return isChineseBrowser()
      ? location.region === 'CN' && location.province
        ? location
        : null
      : { region: location.region }
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

/** 本地兼容网关不校验 Key：没有保存过 Key 时用占位值，界面不会一进来就要求配置 */
const DEFAULT_API_KEY = 'local'

const MODELS: ChatModel[] = ['deepseek-flash', 'deepseek-v4-pro']
const EFFORTS: Effort[] = ['none', 'low', 'high', 'max']

const initialModel = (): ChatModel =>
  MODELS.includes(read(KEYS.model) as ChatModel) ? (read(KEYS.model) as ChatModel) : 'deepseek-flash'

/** 默认「高」：开箱即用，又不至于每次都等很久 */
const initialEffort = (): Effort =>
  EFFORTS.includes(read(KEYS.effort) as Effort) ? (read(KEYS.effort) as Effort) : 'high'

export const useSettings = create<Settings>(() => ({
  apiKey: read(KEYS.apiKey) ?? DEFAULT_API_KEY,
  locale: initialLocale(),
  location: initialLocation(),
  themePreference: initialThemePreference(),
  ttsVoice: initialTtsVoice(),
  model: initialModel(),
  effort: initialEffort(),
  search: read(KEYS.search) === 'true',
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
  // 记忆库默认开启，自动提取也默认开启；没有记忆时请求内容与原生 demo 一致
  memoryEnabled: read(KEYS.memoryEnabled) !== 'false',
  memoryAutoExtract: read(KEYS.memoryAutoExtract) !== 'false',
}))

export const setLocale = (locale: Locale) => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setLocation = (value: UserLocation | null) => {
  const location = normalizeLocation(value)
  write(KEYS.location, location ? JSON.stringify(location) : null)
  useSettings.setState({ location })
}

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

export const setApiKey = (apiKey: string | null) => {
  write(KEYS.apiKey, apiKey)
  useSettings.setState({ apiKey })
}

export const setModel = (model: ChatModel) => {
  write(KEYS.model, model)
  useSettings.setState({ model })
}

export const setEffort = (effort: Effort) => {
  write(KEYS.effort, effort)
  useSettings.setState({ effort })
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}

export const setMemoryEnabled = (memoryEnabled: boolean) => {
  write(KEYS.memoryEnabled, String(memoryEnabled))
  useSettings.setState({ memoryEnabled })
}

export const setMemoryAutoExtract = (memoryAutoExtract: boolean) => {
  write(KEYS.memoryAutoExtract, String(memoryAutoExtract))
  useSettings.setState({ memoryAutoExtract })
}
