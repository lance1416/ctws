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

/** A box for a text. One that finds or confirms something, or that is read as a day, is not. */
const BOX = 'textarea, input:is([type=text], [type=url], [type=email], [type=tel], :not([type]))'
const NO_TEXT =
  '[role=combobox], [role=search] *, [data-reads], [data-finds], [data-kept], [data-saved] *'

type Box = HTMLInputElement | HTMLTextAreaElement
/** The boxes that somebody was in, each with what it had as they came to it. */
const boxes = new Map<Box, string>()

const isChanged = (box: Box, was: string) =>
  box.isConnected && !box.matches(NO_TEXT) && box.value.trim() !== was.trim()

/**
 * Whether its words stay in it until something else takes them: in a form, until that is sent or
 * closed; else only once they were refused, as any other box saves what is in it as it is left.
 */
const keepsText = (box: Box) => box.closest('form') !== null || box.matches('[aria-invalid=true]')

/**
 * The words of every box on the page that differ from what was in it before: nothing else may know
 * of them until they are sent. A form that stays on the page with what it saved says so itself, as
 * `data-saved`; so does a box whose words are kept elsewhere as they are typed, as `data-kept`.
 */
export function useTextInBoxes(): void {
  const inBox = useRef<Box | null>(null)
  useEffect(() => {
    const enter = ({ target }: Event) => {
      const box = target as Box
      // The window came back to the front: the box was never left.
      if (inBox.current === box || !box.matches(BOX)) return
      inBox.current = box
      for (const one of boxes.keys()) if (!one.isConnected) boxes.delete(one)
      const was = boxes.get(box)
      if (was === undefined || !isChanged(box, was) || !keepsText(box)) boxes.set(box, box.value)
    }
    const leave = ({ target }: FocusEvent) => {
      // The window lost the focus, not the box.
      if (document.activeElement !== target) inBox.current = null
    }
    document.addEventListener('focusin', enter)
    document.addEventListener('focusout', leave)
    return () => {
      document.removeEventListener('focusin', enter)
      document.removeEventListener('focusout', leave)
      boxes.clear()
    }
  }, [])
  useUnsavedText(() => {
    const texts = [...boxes]
      .filter(([box, was]) => isChanged(box, was) && (box === inBox.current || keepsText(box)))
      .map(([box]) => box.value)
    return texts.length > 0 ? texts : null
  })
}

/** The person let go of what is in a form: it is asked about no more. */
export function letGoOf(form: Element | null | undefined): void {
  for (const box of boxes.keys()) if (form?.contains(box)) boxes.set(box, box.value)
}

const held = () => [...sources].map((text) => text()).filter((t) => t !== null)

/** Whether anything written on the page is not saved. */
export const isTextUnsaved = (): boolean => held().length > 0

/** The same, without the forms, which ask about theirs themselves. */
export const isLineUnsaved = (): boolean => held().some((texts) => texts.length > 0)

/** What the forms on the page have in their fields. */
const written = () =>
  [...document.querySelectorAll<Box>(BOX)]
    .filter((f) => f.closest('form') && !f.matches(NO_TEXT))
    .map((f) => f.value)

/** All that is written and not saved, to be put on the clipboard. */
export function unsavedText(): string {
  const all = held()
  const words = [...all.flat(), ...(all.some((t) => t.length === 0) ? written() : [])]
  return [...new Set(words.filter((w) => w.trim() !== ''))].join('\n\n')
}
