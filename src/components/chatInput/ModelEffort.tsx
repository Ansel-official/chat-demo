import clsx from 'clsx'
import type { CSSProperties } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import type { ChatModel, Effort } from '../../services/api/types.js'
import { setEffort, setModel, useSettings } from '../../services/settings.js'
import { IconCheckOutline16, IconChevronDownOutline14 } from '../base/icons.js'
import { Menu } from '../base/Menu.js'
import styles from './ModelEffort.module.css'

const MODELS: { value: ChatModel; label: TranslationKey }[] = [
  { value: 'deepseek-flash', label: 'modelFlash' },
  { value: 'deepseek-v4-pro', label: 'modelPro' },
]

/** 模型选择：底部左侧的轻量下拉，只换当前会话后续发送所用的模型 */
export const ModelPicker = () => {
  const t = useTranslate()
  const model = useSettings((state) => state.model)
  const current = MODELS.find((item) => item.value === model) ?? MODELS[0]
  return (
    <Menu
      options={MODELS.map((item) => ({
        key: item.value,
        label: t(item.label),
        icon:
          item.value === model ? <IconCheckOutline16 /> : <span className={styles.menuSpacer} />,
        onSelect: () => setModel(item.value),
      }))}
    >
      {({ open, toggle }) => (
        <button
          type="button"
          className={styles.modelPill}
          aria-label={t('modelSelect')}
          aria-expanded={open}
          onClick={toggle}
        >
          {t(current.label)}
          <IconChevronDownOutline14 />
        </button>
      )}
    </Menu>
  )
}

/** 推理强度的四档：关闭、低、高、最高 */
const EFFORTS: { value: Effort; label: TranslationKey }[] = [
  { value: 'none', label: 'effortNone' },
  { value: 'low', label: 'effortLow' },
  { value: 'high', label: 'effortHigh' },
  { value: 'max', label: 'effortMax' },
]

/** 推理强度：滑条越右，思考越深、响应越慢 */
export const EffortSlider = () => {
  const t = useTranslate()
  const effort = useSettings((state) => state.effort)
  const index = Math.max(
    0,
    EFFORTS.findIndex((item) => item.value === effort)
  )
  const current = EFFORTS[index] ?? EFFORTS[2]
  return (
    <div className={styles.effort} title={t('effortTooltip')}>
      <input
        className={styles.range}
        type="range"
        min={0}
        max={EFFORTS.length - 1}
        step={1}
        value={index}
        aria-label={t('effortLabel')}
        aria-valuetext={t(current.label)}
        style={
          {
            '--progress': `${(index / (EFFORTS.length - 1)) * 100}%`,
          } as CSSProperties
        }
        onChange={(event) => {
          const next = EFFORTS[Number(event.target.value)]
          if (next) {
            setEffort(next.value)
          }
        }}
      />
      <span className={clsx(styles.effortValue)}>{t(current.label)}</span>
    </div>
  )
}
