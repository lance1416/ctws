import type { EditorView } from '@codemirror/view'

/** The box that scrolls the editor: the nearest one round it that can. */
export function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  }
  return document.scrollingElement as HTMLElement | null
}

/** Where the part of the window that shows the editor starts and ends. */
export function sightOf(view: EditorView): { top: number; bottom: number } {
  const box = scrollerOf(view.dom)?.getBoundingClientRect()
  return {
    top: Math.max(0, box?.top ?? 0),
    bottom: Math.min(window.innerHeight, box?.bottom ?? Infinity),
  }
}
