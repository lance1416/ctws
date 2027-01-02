import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useComposing } from '../../platform/keyboard/composition'
import { BUTTON, KEY, KEY_ON_INK, PHONE_MAIN } from '../../platform/ui/buttonStyles'
import { KIND_ICON, NewIcon } from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
import { giveBack } from '../../platform/ui/opener'
import { usePhone } from '../../platform/ui/phone'
import { PhoneCover } from '../../platform/ui/PhoneCover'
import type { Creator } from '../contract'
import { KIND_TEXT } from '../../platform/ui/kinds'
import type { Subject } from '../layout/subject'
import { useRegistry } from '../registry'
import { menuOrder, recentKinds } from './recent'

/**
 * How a New was asked for: whether its page opens once made, the day it is for, from a calendar,
 * the thing it is about, when that is a row's and not the page's, and what it is to be called,
 * when that was typed already. `connects`: asked for in Connect, so what is made is connected to
 * what it is about, whatever its form says.
 */
export type NewHow = {
  opens: boolean
  day?: string
  about?: Subject
  name?: string
  connects?: boolean
}

/**
 * How the frame opens a creator, for the menu, the `N` keys and the blocks' `+`. What is made
 * stays on the page it was made from, unless `opens`: its module's own sidebar or page.
 */
export const NewContext = createContext<(creator: Creator, how?: NewHow) => void>(() => {})
export const useOpenNew = () => useContext(NewContext)

/**
 * On a project's page, the kinds that can belong to it; the few used lately shown, the rest found
 * by typing, so the menu never grows. What it makes belongs to the project.
 */
export function NewMenu({
  projectName,
  className = '',
  compact = false,
}: {
  projectName: string
  className?: string
  /** In a phone's bar: words alone, not the desk's ink New with its key. */
  compact?: boolean
}) {
  const composing = useComposing()
  const registry = useRegistry()
  const openNew = useOpenNew()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [at, setAt] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const phone = usePhone()
  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const at = e.target as Node
      if (!box.current || box.current.contains(at) || menu.current?.contains(at)) return
      setOpen(false)
      // The press takes the focus off the page once it is told.
      if (phone) setTimeout(() => giveBack(trigger.current))
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open, phone])

  const { shown, hidden } = menuOrder(registry.creates, open ? recentKinds() : [], typed)
  const pick = (creator: Creator) => {
    setOpen(false)
    setTyped('')
    // The form it opens hands focus back to what had it: New, not the item about to go.
    trigger.current?.focus()
    openNew(creator)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    // A key that belongs to an IME is the IME's: its Enter picks a word, not a kind.
    if (composing.composingNow(e)) return
    if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
      trigger.current?.focus()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setAt(Math.min(at + 1, shown.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setAt(Math.max(at - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const creator = shown[Math.min(at, shown.length - 1)]
      if (creator) pick(creator)
    }
  }

  // The bar New is in on a phone lies under the tab bar: opened in it, the cover would too.
  const panel = open && (
    <>
      <PhoneCover
        onPress={() => {
          setOpen(false)
          // Once the panel has gone, and the focus with it.
          setTimeout(() => giveBack(trigger.current))
        }}
      />
      <div
        ref={menu}
        role="menu"
        aria-label={`New in ${projectName}`}
        onKeyDown={onKeyDown}
        className={`absolute top-full right-0 ${LAYER.menu} mt-1.5 flex w-95 flex-col rounded-container bg-float pb-1.5 shadow-float max-lg:fixed max-lg:inset-x-4 max-lg:top-16 max-lg:w-auto`}
      >
        <label className="flex h-11 items-center gap-2.5 border-b border-line px-3 text-muted">
          <NewIcon size={16} aria-hidden="true" />
          <input
            ref={input}
            {...composing.bind}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value)
              setAt(0)
            }}
            placeholder={`New in ${projectName}`}
            aria-label="What to make"
            data-finds
            data-bare
            className="min-w-0 flex-1 bg-transparent text-ui text-ink placeholder:text-muted"
          />
        </label>
        {!typed && shown.length > 0 && (
          <div className="px-4 pt-2 pb-1 text-overline text-muted uppercase">Recent</div>
        )}
        {shown.map((creator, i) => {
          const Icon = KIND_ICON[creator.kind]
          return (
            <button
              key={creator.kind}
              type="button"
              role="menuitem"
              onClick={() => pick(creator)}
              onMouseEnter={() => setAt(i)}
              className={`mx-1.5 grid h-9 grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-control px-2 text-ui text-ink ${
                i === at ? 'bg-select' : 'hover:bg-hover'
              }`}
            >
              <Icon size={16} aria-hidden="true" className={KIND_TEXT[creator.kind]} />
              <span className="text-left">{creator.label}</span>
              <kbd className={`${KEY} max-lg:hidden`}>N {creator.key.toUpperCase()}</kbd>
            </button>
          )
        })}
        {typed && shown.length === 0 && (
          <p className="px-4 py-2 text-ui text-muted">Nothing called “{typed.trim()}”.</p>
        )}
        {hidden.length > 0 && (
          <p className="px-4 pt-2 pb-1 text-meta text-muted">
            Type to find more: {hidden.map((c) => c.label.toLocaleLowerCase()).join(', ')}
          </p>
        )}
      </div>
    </>
  )
  return (
    <div ref={box} className={`relative ${className}`}>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={compact ? PHONE_MAIN : BUTTON.primary}
      >
        <NewIcon size={compact ? 18 : 16} aria-hidden="true" />
        New
        {!compact && <kbd className={KEY_ON_INK}>N</kbd>}
      </button>
      {phone ? createPortal(panel, document.body) : panel}
    </div>
  )
}
