import { useEffect, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

/** A field that keeps the form from being sent: its name, and the id of its box or of what holds it. */
export type WrongField = { label: string; at: string | HTMLElement }

const BOXES = 'input:not([type=hidden]), textarea, select, button, [contenteditable=true]'

/** Puts the caret in a field: its box, or in what holds it the box marked wrong, else the first. */
export function goToField({ at }: WrongField): void {
  const el = typeof at === 'string' ? document.getElementById(at) : at
  const box = el?.matches(BOXES)
    ? el
    : (el?.querySelector<HTMLElement>(`:is(${BOXES})[aria-invalid=true]`) ??
      el?.querySelector<HTMLElement>(BOXES))
  box?.focus()
}

/** The date and time boxes of a form whose words could not be read; they hold them themselves. */
const unreadBoxes = (form: HTMLElement | null): WrongField[] =>
  [...(form?.querySelectorAll<HTMLElement>('[data-reads][aria-invalid=true]') ?? [])].map(
    (box) => ({ label: box.dataset.reads ?? '', at: box }),
  )

/**
 * What keeps a form from being sent, said once Create or Save was pressed and until each is put
 * right: the button stays live, since a grey one does not say why. `fields` are those wrong now, in
 * the form's order; the date and time boxes in it are looked at besides.
 */
export function useWrongFields(form: RefObject<HTMLElement | null>, fields: WrongField[]) {
  const [asked, setAsked] = useState(false)
  const [boxes, setBoxes] = useState<WrongField[]>([])
  useEffect(() => {
    const el = form.current
    if (!asked || !el) return
    const seen = new MutationObserver(() => setBoxes(unreadBoxes(el)))
    seen.observe(el, { subtree: true, childList: true, attributeFilter: ['aria-invalid'] })
    return () => seen.disconnect()
  }, [asked, form])
  return {
    /** Pressed, and not sent: each wrong box says what is wrong with it. */
    asked,
    /** What the head of the form says. */
    said: asked ? [...fields, ...boxes] : [],
    /** On the press: whether something is wrong. The caret goes to the first of them. */
    refuse: (): boolean => {
      const unread = unreadBoxes(form.current)
      const [first] = [...fields, ...unread]
      // Drawn before the caret moves, so a box is announced with what is wrong with it.
      flushSync(() => {
        setBoxes(unread)
        setAsked(first !== undefined)
      })
      if (first) goToField(first)
      return first !== undefined
    },
  }
}
