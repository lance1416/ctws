import type { EditorView } from '@codemirror/view'

/** How far over the row the caret's line is kept. */
const GAP_PX = 8

/** The box that scrolls the page or the layer `el` is in, not one of a few lines inside it. */
function pageOf(el: HTMLElement): HTMLElement {
  let page: HTMLElement | null = null
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY, position } = getComputedStyle(at)
    if (/auto|scroll/.test(overflowY)) page = at
    if (position === 'fixed' && page) break
  }
  return page ?? (document.scrollingElement as HTMLElement)
}

const boxOf = (what: string) => document.querySelector(what)?.getBoundingClientRect()

/**
 * The caret's line kept in sight on a phone, above its row of buttons and the line of what was
 * done, which lie over the page and the browser knows nothing of. The page is given that much more
 * to scroll, or a note's last lines could not come out from under them; `end` takes it back.
 */
export function clearOfRow(view: EditorView) {
  let given: { to: HTMLElement; was: string; own: number } | null = null
  const end = () => {
    if (given) given.to.style.paddingBottom = given.was
    given = null
  }
  const keep = () =>
    view.requestMeasure({
      key: clearOfRow,
      read: () => {
        const row = boxOf('[data-keyboard-row]')
        const caret = row && view.coordsAtPos(view.state.selection.main.head)
        if (!row || !caret) return null
        const vv = window.visualViewport
        const moved = vv?.offsetTop ?? 0
        // Where what shows of the page starts, from the row at its foot: Safari counts places from
        // there, other browsers from the top of the page's window.
        const start = moved > 0 && vv ? row.bottom - vv.height : 0
        const bar = boxOf('[data-phone-form-bar]')?.bottom
        const to = pageOf(view.dom)
        return {
          to,
          // As if the page had not been moved up over the keyboard: then the most is hidden.
          room: to.getBoundingClientRect().bottom - (row.top - moved) + GAP_PX,
          own: given?.to === to ? given.own : parseFloat(getComputedStyle(to).paddingBottom) || 0,
          under:
            footOrCaret(view, caret.bottom) +
            GAP_PX -
            Math.min(row.top, boxOf('[data-toast]')?.top ?? row.top),
          above: Math.max(start, bar ?? 0) + GAP_PX - caret.top,
        }
      },
      write: (at) => {
        if (!at) return
        if (given?.to !== at.to) {
          end()
          given = { to: at.to, was: at.to.style.paddingBottom, own: at.own }
        }
        at.to.style.paddingBottom = `${Math.max(at.own, at.room)}px`
        if (at.under > 0) at.to.scrollTop += at.under
        else if (at.above > 0) at.to.scrollTop -= at.above
      },
    })
  return { keep, end }
}

/** How near under the last line a writing box's own Done counts as part of it. */
const FOOT_PX = 100

/** The foot of the writing box's own buttons, where they are just under the line written on. */
function footOrCaret(view: EditorView, caret: number) {
  const foot = view.dom
    .closest('[data-writing]')
    ?.querySelector('[data-writing-foot]')
    ?.getBoundingClientRect().bottom
  return foot !== undefined && foot - caret < FOOT_PX ? Math.max(caret, foot) : caret
}
