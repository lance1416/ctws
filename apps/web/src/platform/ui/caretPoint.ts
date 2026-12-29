/** What a copy of the box has to share with it for its text to wrap the same way. */
const COPIED = [
  'boxSizing',
  'width',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'letterSpacing',
  'lineHeight',
  'tabSize',
  'textIndent',
  'textTransform',
  'wordSpacing',
  'whiteSpace',
  'overflowWrap',
  'wordBreak',
] as const

/**
 * Where in a text box a position of its text is drawn, from the box's top left and after its
 * scroll: the top and bottom of that line, and its left. A box does not say where its caret is, so
 * an unseen copy of it, wrapping the text the same way, is measured instead.
 */
export function caretPoint(
  box: HTMLTextAreaElement,
  at: number,
): { left: number; top: number; bottom: number } {
  const style = getComputedStyle(box)
  const copy = document.createElement('div')
  for (const p of COPIED) copy.style[p] = style[p]
  copy.style.position = 'absolute'
  copy.style.visibility = 'hidden'
  copy.style.top = '0'
  copy.style.left = '-9999px'
  copy.textContent = box.value.slice(0, at)
  const mark = document.createElement('span')
  // Something to measure even at the end of a line.
  mark.textContent = box.value.slice(at) || '.'
  copy.appendChild(mark)
  document.body.appendChild(copy)
  const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5
  // The mark is as high as its letters, which stand in the middle of their line.
  const letters = mark.getClientRects()[0]?.height ?? line
  const top = mark.offsetTop - (line - letters) / 2 - box.scrollTop
  const point = { left: mark.offsetLeft - box.scrollLeft, top, bottom: top + line }
  copy.remove()
  return point
}

/** Where the last line of a text box that starts at or above `y` starts in its text. */
export function lineAtHeight(box: HTMLTextAreaElement, y: number): number {
  const starts = [0, ...[...box.value.matchAll(/\n/g)].map((m) => m.index + 1)]
  let [low, high] = [0, starts.length - 1]
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (caretPoint(box, starts[mid]!).top <= y) low = mid
    else high = mid - 1
  }
  return starts[low]!
}
