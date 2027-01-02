import { newEditor } from '../../platform/http/saveEditor'

/** What a line's writer needs of the page and the server. */
export type LineHost = {
  /** The line as the page last read it; null for none. */
  line: () => string | null
  /**
   * Sends the line, null to take it away, `save` saying whose save it is and its number.
   * Resolves once the page has it too.
   */
  send: (next: string | null, signal: AbortSignal, save: string) => Promise<unknown>
  /** Said away from the field: the line could not be saved, and how to try again. */
  failed: (error: unknown, retry: () => void) => void
}

export type LineState = {
  /** What is in the field; null while it is closed. */
  typed: string | null
  /** What is on its way to the server. */
  sending: { line: string | null } | null
  /** Why the words in the field were not saved. */
  error: unknown
}

const said = (typed: string) => typed.trim() || null

/**
 * Writes one line, one save at a time, so the last words are the ones kept. The field can be
 * written in, left or gone while a save is on its way: once it is answered, what was asked for
 * meanwhile is done with the words as they are by then.
 */
export class LineWriter {
  state: LineState = { typed: null, sending: null, error: null }
  private listeners = new Set<() => void>()
  private asked = 0
  private readonly editor = newEditor()
  private sends = 0
  private running = false
  private shown = false
  /** After a save with no good answer, whether the server has it is not known. */
  private unsure = false
  private flight = new AbortController()
  /** Its account is gone: nothing more is sent, nor said of a save on its way. */
  private isForgotten = false

  constructor(private host: LineHost) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private set(next: Partial<LineState>) {
    this.state = { ...this.state, ...next }
    for (const listener of this.listeners) listener()
  }

  /** A field shows it from now on; what is returned says that it no longer does. */
  show(host: LineHost) {
    this.host = host
    this.shown = true
    return () => {
      this.shown = false
      const { typed, sending } = this.state
      if (typed !== null && !(sending && sending.line === said(typed))) this.save()
    }
  }

  /** Opens the field, or takes what is typed in it. */
  write(typed: string) {
    this.set({ typed })
  }

  /** Lets go of what is typed. A save already on its way stands. */
  drop() {
    this.set({ typed: null, error: null })
  }

  /** Lets go of everything: whoever wrote it has signed out, or someone else is signed in. */
  forget() {
    this.isForgotten = true
    this.drop()
  }

  /** Saves what is typed, and closes the field once the server has it. */
  save() {
    if (this.state.typed === null) return
    this.asked++
    if (!this.running) void this.run()
  }

  /** Saves what is typed, waiting for the answer at most so long; whether nothing is left unsaved. */
  async finish(most: number): Promise<boolean> {
    this.save()
    if (this.state.sending)
      await new Promise<void>((done) => {
        const end = () => {
          clearTimeout(timer)
          stop()
          done()
        }
        const timer = setTimeout(end, most)
        const stop = this.subscribe(() => {
          if (!this.state.sending) end()
        })
      })
    return this.state.typed === null
  }

  /** What is typed and not known to be on the server; null when nothing is. */
  unsaved(): string | null {
    const { typed } = this.state
    return typed === null || (!this.unsure && said(typed) === this.host.line()) ? null : typed
  }

  /**
   * Whether what is typed would go with the page: its save failed, or there is no connection to
   * send it by. Not a save on its way, which outlives the page.
   */
  wouldLose(isOffline: boolean): boolean {
    return this.unsaved() !== null && (isOffline || this.state.error !== null)
  }

  /** The page is going: nothing can wait for the save on its way to be answered. */
  leave() {
    const { typed, sending } = this.state
    if (typed === null) return
    if (!sending) return this.save()
    const next = said(typed)
    if (next === sending.line) return
    this.flight.abort()
    // Sent again by `run` if the page is not gone after all; the words are the same.
    this.asked++
    void this.send(next, ++this.sends, new AbortController().signal).catch(() => {})
  }

  private send(line: string | null, number: number, signal: AbortSignal) {
    return this.host.send(line, signal, `${this.editor}:${number}`)
  }

  private async run() {
    this.running = true
    while (this.state.typed !== null) {
      const next = said(this.state.typed)
      if (!this.unsure && next === this.host.line()) {
        this.drop()
        break
      }
      const asked = this.asked
      const send = ++this.sends
      this.flight = new AbortController()
      this.set({ sending: { line: next }, error: null })
      try {
        await this.send(next, send, this.flight.signal)
        this.unsure = false
      } catch (error) {
        this.unsure = true
        // Left, or asked again, since it was sent: it is tried once more.
        if (this.asked !== asked && this.state.typed !== null) continue
        if (this.state.typed !== null) this.set({ error })
        if (!this.isForgotten && (this.state.typed === null || !this.shown))
          this.host.failed(error, () => this.again(next, send))
        break
      }
      const { typed } = this.state
      if (typed !== null && said(typed) === next) this.drop()
      // Written on since, and not asked to save that.
      else if (this.asked === asked) break
    }
    this.running = false
    this.set({ sending: null })
  }

  /** Tries what failed again, with the words as they are now; a newer line is not written over. */
  private again(next: string | null, send: number) {
    if (this.state.typed === null) {
      if (this.sends !== send) return
      this.set({ typed: next ?? '' })
    }
    this.save()
  }
}
