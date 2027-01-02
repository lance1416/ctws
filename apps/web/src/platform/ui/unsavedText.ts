import { useEffect, useEffectEvent, useRef } from 'react'

/** What one part of the page holds that is not saved; empty for text in the fields of a form. */
type Source = () => readonly string[] | null
const sources = new Set<Source>()

/** Until what is returned is called, `text` is asked for what is written and not saved; null, none. */
export function holdsText(text: Source): () => void {
  sources.add(text)
  return () => void sources.delete(text)
}

/** The same, for as long as the component is on the page. */
export function useUnsavedText(text: Source): void {
  const now = useEffectEvent(text)
  useEffect(() => holdsText(() => now()), [])
}

/** A box for a text. One that finds or confirms something, or that a form reads as a day, is not. */
const BOX = 'textarea, input:is([type=text], [type=url], [type=email], :not([type]))'
const NO_TEXT = '[role=combobox], [role=search] *, [data-reads], [data-finds]'

/**
 * The words in the box that is being written in. Most boxes save what is in them as they are left,
 * so until then nothing else may know of it.
 */
export function useTextInBox(): void {
  const opened = useRef<{ box: HTMLInputElement | HTMLTextAreaElement; was: string } | null>(null)
  useEffect(() => {
    const enter = ({ target }: FocusEvent) => {
      const box = target as HTMLTextAreaElement
      // The window came back to the front: the box was never left.
      if (opened.current?.box === box) return
      opened.current = box.matches(BOX) && !box.matches(NO_TEXT) ? { box, was: box.value } : null
    }
    const leave = ({ target }: FocusEvent) => {
      // The window lost the focus, not the box.
      if (document.activeElement !== target) opened.current = null
    }
    document.addEventListener('focusin', enter)
    document.addEventListener('focusout', leave)
    return () => {
      document.removeEventListener('focusin', enter)
      document.removeEventListener('focusout', leave)
    }
  }, [])
  useUnsavedText(() => {
    if (!opened.current?.box.isConnected) return null
    const { box, was } = opened.current
    return box.value.trim() === was.trim() ? null : [box.value]
  })
}

const held = () => [...sources].map((text) => text()).filter((t) => t !== null)

/** Whether anything written on the page is not saved. */
export const isTextUnsaved = (): boolean => held().length > 0

/** The same, without the forms, which ask about theirs themselves. */
export const isLineUnsaved = (): boolean => held().some((texts) => texts.length > 0)

/** What the forms on the page have in their fields. */
const written = () =>
  [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(BOX)]
    .filter((f) => f.closest('form') && !f.matches(NO_TEXT))
    .map((f) => f.value)

/** All that is written and not saved, to be put on the clipboard. */
export function unsavedText(): string {
  const all = held()
  const words = [...all.flat(), ...(all.some((t) => t.length === 0) ? written() : [])]
  return [...new Set(words.filter((w) => w.trim() !== ''))].join('\n\n')
}
