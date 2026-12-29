import { useRef } from 'react'

/**
 * Enter that commits IME text is not a submit. Safari fires `compositionend` before that Enter's
 * keydown, so `isComposing` alone fails; the tracked flag clears one task later, after both.
 */
export function useComposing() {
  const composing = useRef(false)

  const bind = {
    onCompositionStart: () => {
      composing.current = true
    },
    onCompositionEnd: () => {
      setTimeout(() => {
        composing.current = false
      }, 0)
    },
  }

  /** True while the key belongs to the IME rather than to the app. */
  const composingNow = (e: { nativeEvent: { isComposing?: boolean } }) =>
    composing.current || e.nativeEvent.isComposing === true

  return { bind, composingNow }
}

/**
 * While an input method has letters it has not put in yet, every key is its own: Esc drops them,
 * Enter and the arrows choose. None of them reaches the app, so nothing closes, sends or moves.
 * Safari ends the composition before that key's keydown, which then has only the code 229 to say
 * so. Heard ahead of every other listener, so it is called before the page is drawn; the browser
 * and the input method have the key all the same.
 *
 * The editor follows compositions itself and is left its keys, but for Esc, which it lets by.
 */
export function leaveComposingKeys(): void {
  window.addEventListener(
    'keydown',
    (e) => {
      if (!e.isComposing && e.keyCode !== 229) return
      const inEditor = e.target instanceof Element && e.target.closest('.cm-editor')
      if (!inEditor || e.key === 'Escape') e.stopImmediatePropagation()
    },
    true,
  )
}
