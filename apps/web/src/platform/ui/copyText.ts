/**
 * Puts words on the clipboard; false when the browser would not. An app opened over plain http has
 * no clipboard to write to, so the old way stands in there.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Refused: the old way may still be let through.
  }
  const had = document.activeElement
  const area = document.createElement('textarea')
  area.value = text
  area.readOnly = true
  area.style.cssText = 'position:fixed;opacity:0'
  // A window on show keeps the focus in itself: outside it, nothing would be chosen to copy.
  ;(had?.closest('[role=dialog]') ?? document.body).append(area)
  area.select()
  const copied = document.execCommand('copy')
  area.remove()
  if (had instanceof HTMLElement) had.focus({ preventScroll: true })
  return copied
}
