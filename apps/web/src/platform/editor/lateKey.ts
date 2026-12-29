import { type EditorView, ViewPlugin } from '@codemirror/view'

/** The keys an iPhone's keyboard types as an edit of the page, and what each edit is called. */
const EDIT_OF: Readonly<Record<string, RegExp>> = {
  Enter: /^insert(?:Paragraph|LineBreak)$/,
  Backspace: /^deleteContentBackward$/,
  Delete: /^deleteContentForward$/,
}

/**
 * One press, one line on an iPhone. There CodeMirror waits 50 ms for the browser's own edit after
 * one of these keys and then acts for it; the browser's edit can still come after that, and was
 * done as well: two lines for one Return, two letters for one Backspace. That late one is stopped.
 */
export const lateKey = ViewPlugin.define((view: EditorView) => {
  const heard = new AbortController()
  const on = { capture: true, signal: heard.signal }
  let pressed: string | null = null
  let done: string | null = null
  if (/Apple/.test(navigator.vendor)) {
    view.contentDOM.addEventListener(
      'keydown',
      (e) => {
        // CodeMirror marks the key it sends itself.
        const own = 'synthetic' in e
        done = own && e.key === pressed ? pressed : null
        pressed = own || !(e.key in EDIT_OF) ? null : e.key
      },
      on,
    )
    view.contentDOM.addEventListener(
      'beforeinput',
      (e) => {
        if (done !== null && EDIT_OF[done]!.test(e.inputType)) e.preventDefault()
        pressed = done = null
      },
      on,
    )
  }
  return { destroy: () => heard.abort() }
})
