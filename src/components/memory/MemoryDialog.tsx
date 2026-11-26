import clsx from 'clsx'
import { useMemo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  MAX_MEMORY_LENGTH,
  addMemory,
  clearMemories,
  removeMemory,
  setMemoryQuery,
  toggleMemory,
  updateMemory,
  useMemoryStore,
} from '../../services/memory/store.js'
import type { MemoryItem } from '../../services/memory/types.js'
import {
  setMemoryAutoExtract,
  setMemoryEnabled,
  useSettings,
} from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import {
  IconCheckOutline16,
  IconCloseOutline16,
  IconEditOutline16,
  IconTrashOutline16,
} from '../base/icons.js'
import { Modal } from '../base/Modal.js'
import { closeMemoryDialog, useMemoryDialog } from './memoryDialogState.js'
import styles from './MemoryDialog.module.css'

/** 记忆库管理弹窗：开关、搜索、增删改与清空 */
export const MemoryDialog = () => {
  const open = useMemoryDialog((state) => state.open)
  return open ? <MemoryContent /> : null
}

const formatTime = (time: number) => {
  const date = new Date(time)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const SwitchRow = ({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint: string
  checked: boolean
  onChange: (next: boolean) => void
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    className={styles.switchRow}
    onClick={() => onChange(!checked)}
  >
    <span className={styles.switchText}>
      <span className={styles.switchLabel}>{label}</span>
      <span className={styles.switchHint}>{hint}</span>
    </span>
    <span className={clsx(styles.switch, checked && styles.switchOn)} aria-hidden="true">
      <span className={styles.knob} />
    </span>
  </button>
)

const MemoryContent = () => {
  const t = useTranslate()
  const items = useMemoryStore((state) => state.items)
  const query = useMemoryStore((state) => state.query)
  const memoryEnabled = useSettings((state) => state.memoryEnabled)
  const memoryAutoExtract = useSettings((state) => state.memoryAutoExtract)
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) {
      return items
    }
    return items.filter(
      (item) =>
        item.text.toLowerCase().includes(keyword) ||
        item.tags.some((tag) => tag.toLowerCase().includes(keyword))
    )
  }, [items, query])

  const submit = async () => {
    const text = draft.trim()
    if (!text) {
      return
    }
    const result = await addMemory({ text, source: 'manual' })
    if (result === 'added') {
      setDraft('')
      setNotice(t('memoryAdded'))
    } else if (result === 'duplicate') {
      setNotice(t('memoryDuplicate'))
    } else if (result === 'full') {
      setNotice(t('memoryFull'))
    }
  }

  const saveEdit = async () => {
    if (!editingId) {
      return
    }
    const text = editValue.trim()
    if (text) {
      await updateMemory(editingId, { text })
    }
    setEditingId(null)
    setEditValue('')
  }

  const startEdit = (item: MemoryItem) => {
    setEditingId(item.id)
    setEditValue(item.text)
  }

  return (
    <>
      <Modal
        title={`${t('memoryTitle')}${items.length ? ` · ${t('memoryCount', { count: items.length })}` : ''}`}
        closable
        className={styles.dialog}
        mainClassName={styles.main}
        onClose={closeMemoryDialog}
        footer={
          <div className={styles.footer}>
            <Button
              variant="dangerOutlined"
              size="m"
              disabled={items.length === 0}
              onClick={() => setConfirmClear(true)}
            >
              {t('memoryClearAll')}
            </Button>
            <Button size="m" onClick={closeMemoryDialog}>
              {t('memoryDone')}
            </Button>
          </div>
        }
      >
        <div className={styles.switches}>
          <SwitchRow
            label={t('memoryEnabled')}
            hint={t('memoryEnabledHint')}
            checked={memoryEnabled}
            onChange={setMemoryEnabled}
          />
          <SwitchRow
            label={t('memoryAutoExtract')}
            hint={t('memoryAutoExtractHint')}
            checked={memoryAutoExtract}
            onChange={setMemoryAutoExtract}
          />
        </div>

        <div className={styles.addBox}>
          <textarea
            className={styles.addInput}
            value={draft}
            maxLength={MAX_MEMORY_LENGTH}
            placeholder={t('memoryAddPlaceholder')}
            aria-label={t('memoryAddPlaceholder')}
            rows={2}
            onChange={(event) => {
              setDraft(event.target.value)
              setNotice(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault()
                void submit()
              }
            }}
          />
          <div className={styles.addActions}>
            <span className={styles.notice}>{notice ?? t('memoryAddHint')}</span>
            <Button size="s" variant="primary" disabled={!draft.trim()} onClick={() => void submit()}>
              {t('memoryAdd')}
            </Button>
          </div>
        </div>

        {items.length > 0 ? (
          <div className={styles.searchBox}>
            <input
              className={styles.searchInput}
              value={query}
              placeholder={t('memorySearchPlaceholder')}
              aria-label={t('memorySearchPlaceholder')}
              onChange={(event) => setMemoryQuery(event.target.value)}
            />
          </div>
        ) : null}

        <div className={styles.list}>
          {filtered.length === 0 ? (
            <div className={styles.empty}>
              <div className={styles.emptyTitle}>
                {items.length === 0 ? t('memoryEmpty') : t('memorySearchEmpty')}
              </div>
              {items.length === 0 ? (
                <div className={styles.emptyHint}>{t('memoryEmptyHint')}</div>
              ) : null}
            </div>
          ) : (
            filtered.map((item) => (
              <div
                key={item.id}
                className={clsx(styles.item, !item.enabled && styles.itemDisabled)}
              >
                <div className={styles.itemBody}>
                  {editingId === item.id ? (
                    <textarea
                      className={styles.editInput}
                      value={editValue}
                      maxLength={MAX_MEMORY_LENGTH}
                      rows={2}
                      aria-label={t('memoryEditLabel')}
                      onChange={(event) => setEditValue(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                          event.preventDefault()
                          void saveEdit()
                        }
                        if (event.key === 'Escape') {
                          setEditingId(null)
                        }
                      }}
                    />
                  ) : (
                    <div className={styles.itemText}>{item.text}</div>
                  )}
                  <div className={styles.itemMeta}>
                    <span className={styles.badge}>
                      {item.source === 'auto' ? t('memoryAuto') : t('memoryManual')}
                    </span>
                    <span>{formatTime(item.updatedAt)}</span>
                    {item.enabled ? null : <span>{t('memoryOff')}</span>}
                  </div>
                </div>
                <div className={styles.itemActions}>
                  {editingId === item.id ? (
                    <>
                      <IconButton
                        icon={<IconCheckOutline16 />}
                        tooltip={t('memorySaveEdit')}
                        onClick={() => void saveEdit()}
                      />
                      <IconButton
                        icon={<IconCloseOutline16 />}
                        tooltip={t('cancel')}
                        onClick={() => setEditingId(null)}
                      />
                    </>
                  ) : (
                    <>
                      <IconButton
                        icon={<IconCheckOutline16 />}
                        tooltip={item.enabled ? t('memoryDisable') : t('memoryEnable')}
                        onClick={() => void toggleMemory(item.id, !item.enabled)}
                      />
                      <IconButton
                        icon={<IconEditOutline16 />}
                        tooltip={t('memoryEdit')}
                        onClick={() => startEdit(item)}
                      />
                      <IconButton
                        icon={<IconTrashOutline16 />}
                        tooltip={t('delete')}
                        onClick={() => void removeMemory(item.id)}
                      />
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>

      {confirmClear ? (
        <Modal
          title={t('memoryClearTitle')}
          onClose={() => setConfirmClear(false)}
          footer={
            <>
              <Button variant="outlined" size="m" onClick={() => setConfirmClear(false)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                size="m"
                onClick={() => {
                  void clearMemories()
                  setConfirmClear(false)
                  setNotice(null)
                }}
              >
                {t('memoryClearAll')}
              </Button>
            </>
          }
        >
          {t('memoryClearDescription')}
        </Modal>
      ) : null}
    </>
  )
}
