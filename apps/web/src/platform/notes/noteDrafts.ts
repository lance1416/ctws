import {
  documentText,
  idFrom,
  noteId,
  type NoteId,
  type NoteResponse,
  type WrittenFrom,
} from '@ctws/contracts'
import { carry, textChange } from '@ctws/core'
import { newEditor, newUuid } from '../http/saveEditor'

/** What is written in a note: its title ('' for none) and its Markdown. */
export type NoteText = { title: string; body: string }

/** What a save sends: only what changed. A blank title is none. */
type NoteChange = { title?: string | null; body?: string }

/**
 * How a request goes: whether it outlives the page, what calls it back, whose words it has, and
 * which editor's save it is, so that the server can tell a late one from the latest.
 */
export type Send = {
  keepalive: boolean
  signal: AbortSignal
  account?: string | undefined
  save?: string | undefined
  /** Written by a name, with no note known to be there: the id its note is to have. */
  first?: NoteId | undefined
  /** What its body was written from: others' words that it does not know of are to stay. */
  from?: WrittenFrom | undefined
}

/** What is read of a thing whose text is written here: a note, or a task, whose notes are its body. */
export type Written = Pick<NoteResponse, 'id' | 'title' | 'body' | 'updatedAt'>

/**
 * What a page brings to the text it writes: where its saves show, and how a note is made there, or
 * how something that is no note keeps its text.
 */
export type NoteHost<N extends Written = Written> = {
  saved(written: N): void
} & (
  | {
      create: (
        first: { id: NoteId; title: string | null; body: string; from?: WrittenFrom },
        how: Send,
      ) => Promise<N>
    }
  /**
   * It has a name of its own to be written by, as a day's note its day, so a save sent twice is
   * still one thing. Null is none kept: blank, and not made.
   */
  | {
      patch: (change: NoteChange, how: Send) => Promise<N | null>
      /**
       * As last read, where null says that it was emptied elsewhere. Asked for as it is looked at:
       * what the page drew may be from before a save that has landed since.
       */
      read?: () => N | null | undefined
    }
)

export type DraftState = {
  text: NoteText
  /** Null until the note is made. */
  id: NoteId | null
  /**
   * What the server is known to have; null until the note is made. `UNKNOWN` where a save that
   * failed may have changed it, or made it.
   */
  kept: NoteText | null
  /**
   * The one request on its way, its number, whether it outlives the page, and what those called
   * back before it had: the server may have any of them.
   */
  sending: {
    text: NoteText
    n: number
    had: NoteText[]
    keepalive: boolean
    callBack: () => void
  } | null
  /** Why the last save failed, until one lands. */
  error: unknown
}

/** A note being written. `state` is replaced, never changed, so a page can watch it. */
export type NoteDraft = {
  /** Found by it before it has an id. */
  readonly key: string
  state: DraftState
  host: NoteHost
  /** The id a note made by it has, sent with each try to make it: they make one. */
  newId: NoteId
  /** Names this editor to the server, and how many saves it has sent. */
  readonly editor: string
  saves: number
  /** An editor shows it, so it says its own failure. */
  open: boolean
  /** Let go: deleted, or the account signed out. Nothing more is sent or said for it. */
  gone: boolean
  updatedAt: string
  /** What a refusal was the answer to: not sent again as it is. */
  refused: NoteText | null
  /** The body as last read or answered, which what is written here was written from. */
  known: string
  /**
   * The saves since with no clear answer: the server may have any. The last one sent again with
   * the same words has the same number, and is not written over what came after it.
   */
  unclear: { text: NoteText; n: number }[]
  /** Its standing notice was closed. */
  dismissed: boolean
  /** Its text as read again, while it could not be taken: a request on its way, words unsaved. */
  read: Written | null
  /** An IME is composing in it: nothing is put in under its hands. */
  composing: boolean
  /** The answer to the last save, others' words in it, that came under an IME: taken after it. */
  met: Written | null
  /** Written over the whole window, where why it is not saved is always in sight. */
  full: boolean
  cancel: (() => void) | null
}

type Io = {
  patch: (id: NoteId, change: NoteChange, how: Send) => Promise<Written>
  /** Runs a page's own `create`, as `patch` runs: whatever the write changed is read again. */
  make: (create: () => Promise<Written>) => Promise<Written>
  /** Whether sending the same again could only fail the same. */
  isRefusal: (error: unknown) => boolean
  /** Whether it was refused because there is no such note. */
  isMissing: (error: unknown) => boolean
  isOffline: () => boolean
  /** Whether requests with these, sent now, would all be finished though the page is gone. */
  outlives: (changes: NoteChange[]) => boolean
  /**
   * Whether a request that failed so may have been carried out all the same; `offline`, there was
   * no connection when it was sent.
   */
  mayHaveLanded: (error: unknown, offline: boolean) => boolean
  /** A save failed with no editor open to say so; it is tried again by itself. */
  failed: (error: unknown, retry: () => void) => void
  after: (ms: number, run: () => void) => () => void
}

/** How long the text rests before what is typed is saved. */
export const SAVE_AFTER_MS = 800
/** How long until a failed save is tried again by itself. */
export const RETRY_AFTER_MS = 15_000
/** The key of a note made on its own: each New note is another, so it is not found by it. */
export const NEW_NOTE = 'new'

/**
 * The same words: an editor writes a line's end one way, whichever the note came with; and lines
 * with nothing on them are none, which is how they may be kept.
 */
const sameBody = (a: NoteText, b: NoteText) =>
  (a.body.trim() === '' && b.body.trim() === '') ||
  a.body.replace(/\r\n?/g, '\n') === b.body.replace(/\r\n?/g, '\n')
const same = (a: NoteText, b: NoteText) => sameBody(a, b) && a.title.trim() === b.title.trim()
const BLANK: NoteText = { title: '', body: '' }
/** No words anyone writes, so what has it is sent again whatever is written. */
const UNKNOWN = '\u0000'

/** `kept` after a save of `change` that may have been carried out. */
const doubted = (kept: NoteText, change: NoteChange): NoteText => ({
  title: change.title === undefined ? kept.title : UNKNOWN,
  body: change.body === undefined ? kept.body : UNKNOWN,
})

const isBlank = (t: NoteText) => t.title.trim() === '' && t.body.trim() === ''

/** Whether something is written that the server is not known to have. */
const isUnsaved = ({ text, kept }: DraftState) => (kept ? !same(text, kept) : !isBlank(text))

/** The most characters a note may have, as the server counts them. */
export const NOTE_MOST = documentText.maxLength ?? Infinity

/** Why a text was not sent: it is longer than a note may be. By how much is asked of the text. */
export class TooLongError extends Error {}

/** The note it was written in was deleted elsewhere: no save can put the words in it. */
export class NoteDeletedError extends Error {}

/** How many characters too many are written; none where the server has the text so already. */
export const overBy = ({ text, kept }: DraftState): number =>
  kept && sameBody(text, kept) ? 0 : Math.max(0, text.body.length - NOTE_MOST)

/** What was written here from `sent` to `now`, written in `theirs`. */
function carried(theirs: NoteText, sent: NoteText, now: NoteText): NoteText {
  const isNamed = now.title.trim() !== sent.title.trim()
  const isTheirs = theirs.title.trim() !== sent.title.trim()
  const title = isNamed || !isTheirs ? now.title : theirs.title
  return { title, body: carry(theirs.body, sent.body, now.body) }
}

/** What to send so the server, which has one of `has`, has `text`. */
function changeTo(text: NoteText, ...has: NoteText[]): NoteChange {
  const title = text.title.trim()
  return {
    ...(has.some((h) => h.title.trim() !== title) ? { title: title || null } : {}),
    ...(has.some((h) => !sameBody(h, text)) ? { body: text.body } : {}),
  }
}

/** The most saves with no clear answer that are told of: with the text last read, 20. */
const MOST_UNCLEAR = 19

/** Each text the server may have now, as the change from it to what is written here. */
const writtenFrom = ({ known, unclear, state: { text } }: NoteDraft): WrittenFrom => [
  { save: null, ...textChange(known, text.body) },
  ...unclear.map((u) => ({ save: u.n, ...textChange(u.text.body, text.body) })),
]

/** What an editor says of its note's saving: nothing while it has failed, which is said apart. */
export function savingWords(s: DraftState): '' | 'Saving…' | 'Saved' {
  if (s.error) return ''
  if (s.sending || isUnsaved(s)) return 'Saving…'
  return s.kept ? 'Saved' : ''
}

/**
 * Every note with something not yet saved, whichever page wrote it and whether or not it is still
 * open. One request at a time for each note, then the latest text if it differs; a draft is let go
 * only once the server has its latest text, or the note is deleted. In memory only.
 */
export class NoteDrafts {
  #io: Io
  #drafts = new Set<NoteDraft>()
  /** The last answer for each note saved here: newer than a list read before the save landed. */
  #answers = new Map<NoteId, Written>()
  #deleted = new Set<NoteId>()
  #watchers = new Set<() => void>()
  #account: string | null = null
  /** Nobody is signed in: what is written waits. */
  #paused = false

  constructor(io: Io) {
    this.#io = io
  }

  subscribe = (watcher: () => void) => {
    this.#watchers.add(watcher)
    return () => void this.#watchers.delete(watcher)
  }

  /** The unsaved draft of a note, by its id or, not yet made, by where it is written. */
  find(id: NoteId | null, key: string): NoteDraft | null {
    for (const d of this.#drafts) {
      if (id !== null && d.state.id === id) return d
      if (key !== NEW_NOTE && d.key === key) return d
    }
    return null
  }

  /**
   * What an editor writes in: the draft there is, else one from the note as last read. A new note
   * that could not be made, and that no page shows, is what the next New note opens.
   */
  take(note: Written | null, key: string, host: NoteHost): NoteDraft {
    const there =
      this.find(note?.id ?? null, key) ??
      (note === null && key === NEW_NOTE
        ? [...this.#drafts].find(
            (d) => d.key === NEW_NOTE && !d.open && !d.state.id && d.state.error,
          )
        : undefined)
    if (there) return there
    const answer = note && this.#answers.get(note.id)
    const from = answer && answer.updatedAt > note.updatedAt ? answer : note
    const kept = from && { title: from.title ?? '', body: from.body }
    return {
      key,
      state: { text: kept ?? BLANK, id: from?.id ?? null, kept, sending: null, error: null },
      host,
      newId: idFrom(noteId, newUuid()),
      editor: newEditor(),
      saves: 0,
      open: false,
      gone: false,
      updatedAt: from?.updatedAt ?? '',
      refused: null,
      known: kept?.body ?? '',
      unclear: [],
      dismissed: false,
      read: null,
      composing: false,
      met: null,
      full: false,
      cancel: null,
    }
  }

  /**
   * The draft an editor goes on with: its own, or a fresh one when its own was another account's.
   * A deleted note gets no other.
   */
  current(d: NoteDraft, note: Written | null, key: string, host: NoteHost): NoteDraft {
    return d.gone && !this.#isDeleted(d) ? this.take(note, key, host) : d
  }

  #isDeleted({ state: { id } }: NoteDraft): boolean {
    return id !== null && this.#deleted.has(id)
  }

  /** The page showing it was drawn again: a new note's folder may have changed. */
  hosted(d: NoteDraft, host: NoteHost): void {
    d.host = host
  }

  opened(d: NoteDraft): void {
    d.open = true
    this.#tell()
  }

  /** Its editor is gone: what is not saved is sent now, and said elsewhere if it fails. */
  closed(d: NoteDraft): void {
    d.open = false
    d.dismissed = false
    d.composing = false
    d.full = false
    this.flush(d)
    this.#tell()
  }

  write(d: NoteDraft, words: Partial<NoteText>): void {
    if (d.gone || this.#isDeleted(d)) return
    this.#set(d, { text: { ...d.state.text, ...words } })
    d.cancel?.()
    d.cancel = null
    if (!isUnsaved(d.state) && !d.state.sending) return this.#settle(d)
    this.#drafts.add(d)
    d.cancel = this.#io.after(SAVE_AFTER_MS, () => this.flush(d))
  }

  /**
   * Read again, and changed elsewhere since: its title and its text are taken, each unless it is
   * being written here. What cannot be taken now waits: for a request on its way, for an IME, for
   * the words here to be put back to what they were. Once those are saved it is old, and dropped.
   */
  reread(d: NoteDraft, note: Written): void {
    const { id, sending } = d.state
    if (d.gone || note.updatedAt < d.updatedAt) return
    // Deleted and made again elsewhere, it is another note, which these words are not in.
    if (!('patch' in d.host) && id !== null && id !== note.id) return
    // It is back, as it was.
    if (d.state.error instanceof NoteDeletedError) {
      d.refused = null
      this.#set(d, { error: null })
      if (isUnsaved(d.state)) d.cancel ??= this.#io.after(0, () => this.flush(d))
    }
    const wait = () => {
      if (!d.read || d.read.updatedAt <= note.updatedAt) d.read = note
    }
    if (sending || d.composing) return wait()
    const theirs = { title: note.title ?? '', body: note.body }
    // The save with no clear answer had landed: what is written since, blank too, is a change to
    // it. Else there is no knowing here: it is sent again, and the server knows.
    const sent = d.unclear.at(-1)?.text
    if (sent && same(sent, theirs))
      return this.#goOn(d, note, theirs, carried(theirs, sent, d.state.text))
    // Not at its next try but now: what was read says that the line is back. Once for each text
    // read, or one that goes on failing would be sent without a pause.
    const isBack = sent && d.state.error && note.updatedAt > d.updatedAt
    // Until a first write is answered, the server alone knows what of the note is from here.
    if (id === null && (d.state.kept || isUnsaved(d.state))) {
      wait()
      if (!isBack) return
      d.updatedAt = note.updatedAt
      return this.flush(d, { quiet: true })
    }
    const kept = d.state.kept ?? BLANK
    const text = { ...d.state.text }
    const now = { ...kept }
    const isTitled = text.title.trim() !== kept.title.trim()
    if (kept.title !== UNKNOWN && theirs.title.trim() !== kept.title.trim()) {
      // One written here goes over theirs; put back to the old name, it is still not theirs.
      now.title = theirs.title
      if (!isTitled) text.title = theirs.title
    }
    if (!sameBody(text, kept)) wait()
    else if (!sameBody(theirs, kept)) text.body = now.body = theirs.body
    d.updatedAt = note.updatedAt
    if (!d.state.kept || !same(now, kept)) this.#set(d, { id: note.id, text, kept: now })
    if (isBack) this.flush(d, { quiet: true })
  }

  /** It is this note, as the server has it: `text` is saved to it, if it differs. */
  #goOn(d: NoteDraft, note: Written, kept: NoteText, text: NoteText): void {
    d.unclear = []
    d.met = null
    d.updatedAt = note.updatedAt
    this.#set(d, { id: note.id, kept, error: null })
    this.write(d, text)
  }

  /** An IME composes in it, or is done: what came from elsewhere meanwhile is taken then. */
  composes(d: NoteDraft, composing: boolean): void {
    d.composing = composing
    if (composing || d.state.sending) return
    const { met } = d
    const sent = d.unclear.at(-1)?.text
    if (met && sent) {
      const theirs = { title: met.title ?? '', body: met.body }
      this.#goOn(d, met, theirs, carried(theirs, sent, d.state.text))
    }
    this.#takeMissed(d)
  }

  /**
   * Read as gone: emptied elsewhere, where a blank one is not kept. Words not yet saved stay, and
   * make it again. Not heeded while a request is on its way, which may have made it since: read it
   * again after. Nor after a save that may have made it: the read may be older, and what is
   * written now, blank too, is still to be sent.
   */
  goneElsewhere(d: NoteDraft): void {
    const { kept, sending } = d.state
    if (d.gone || sending || d.composing || !kept) return
    if (kept.body === UNKNOWN || kept.title === UNKNOWN) return
    const stays = isUnsaved(d.state)
    d.updatedAt = ''
    d.read = null
    this.#another(d)
    this.#set(d, { id: null, kept: null, ...(stays ? {} : { text: BLANK }) })
  }

  /**
   * Its note is not there any more, and is not one that is made again by writing. What is written
   * here stays, and is said not to be saved.
   */
  deletedElsewhere(d: NoteDraft): void {
    if (d.gone || d.state.sending || d.state.id === null) return
    this.#set(d, { error: new NoteDeletedError() })
  }

  /** Its note has gone: the next one made by name is another, under an id of its own. */
  #another(d: NoteDraft): void {
    d.newId = idFrom(noteId, newUuid())
  }

  /** The request has ended: what came from elsewhere meanwhile is taken now. */
  #takeMissed(d: NoteDraft): void {
    if (d.composing) return
    const { read } = d
    d.read = null
    if (read) this.reread(d, read)
  }

  /**
   * Sends what is not saved, unless a request is on its way: the latest text follows that one.
   * `quiet` tries again without a word; `again`, the person's Retry, sends even what was refused
   * as it is.
   */
  flush(d: NoteDraft, how: { quiet?: boolean; again?: boolean; keepalive?: boolean } = {}): void {
    d.cancel?.()
    d.cancel = null
    if (d.gone || this.#paused || d.state.sending) return
    if (!isUnsaved(d.state)) return this.#settle(d)
    if (overBy(d.state) > 0) return this.#set(d, { error: new TooLongError() })
    if (this.#isRefused(d) && !how.again) return this.#tell()
    void this.#send(d, { quiet: how.quiet === true, keepalive: how.keepalive === true })
  }

  #isRefused(d: NoteDraft): boolean {
    return d.refused !== null && same(d.refused, d.state.text)
  }

  /** `also`: what else the server may have by now, from requests called back. */
  async #send(
    d: NoteDraft,
    {
      quiet,
      keepalive: outlives = false,
      also = [],
    }: { quiet?: boolean; keepalive?: boolean; also?: NoteText[] },
  ): Promise<void> {
    const { text, id, kept } = d.state
    // One that makes the note outlives the page: nothing else has its words.
    const keepalive = outlives || !d.open || id === null
    const abort = new AbortController()
    const last = d.unclear.at(-1)
    const n = last && same(last.text, text) ? last.n : ++d.saves
    const sending = { text, n, had: also, keepalive, callBack: () => abort.abort() }
    this.#drafts.add(d)
    d.dismissed = false
    d.met = null
    const isDeleted = d.state.error instanceof NoteDeletedError
    this.#set(d, { sending, ...(quiet || isDeleted ? {} : { error: null }) })
    const offline = this.#io.isOffline()
    const { host } = d
    const change = changeTo(text, kept ?? BLANK, ...also)
    // A first write says all its words, whatever was sent before it.
    if (id === null) change.body = text.body
    const how = {
      keepalive,
      signal: abort.signal,
      save: `${d.editor}:${n}`,
      ...(change.body === undefined ? {} : { from: writtenFrom(d) }),
    }
    let note: Written | null
    try {
      const first = {
        id: d.newId,
        title: text.title.trim() || null,
        body: text.body,
        ...(how.from && { from: how.from }),
      }
      if ('patch' in host)
        note = await host.patch(change, id === null ? { ...how, first: d.newId } : how)
      else
        note =
          id !== null && kept
            ? await this.#io.patch(id, change, how)
            : // Another tab may have changed the session: one already made is not the other
              // account's to change, but this would be made in it.
              await this.#io
                .make(() => host.create(first, { ...how, account: this.#account ?? undefined }))
                .catch((error: unknown) => {
                  // It may have been made, and is blank since: it was not.
                  if (isBlank(text) && this.#io.isMissing(error)) return null
                  throw error
                })
    } catch (error) {
      if (d.gone || d.state.sending !== sending) return
      const refused = this.#io.isRefusal(error)
      d.refused = refused ? text : null
      const landed = this.#io.mayHaveLanded(error, offline)
      if (landed) this.#doubt(d, text, n)
      if (!refused)
        d.cancel ??= this.#io.after(RETRY_AFTER_MS, () => this.flush(d, { quiet: true }))
      const isDeleted = id !== null && !('patch' in host) && this.#io.isMissing(error)
      this.#set(d, {
        sending: null,
        error: isDeleted ? new NoteDeletedError() : error,
        ...(landed ? { kept: doubted(d.state.kept ?? BLANK, change) } : {}),
      })
      this.#takeMissed(d)
      if (!d.cancel && refused && !this.#isRefused(d)) return this.flush(d)
      if (!refused && !d.open && !quiet)
        this.#io.failed(error, () => this.flush(d, { again: true }))
      return
    }
    // Called back, another took its place: that one's answer counts.
    if (d.gone || d.state.sending !== sending) return
    const theirs = note && { title: note.title ?? '', body: note.body }
    d.refused = null
    if (theirs && d.composing && !same(theirs, text)) {
      // Others' words are not put in under an IME: they are when it is done.
      this.#doubt(d, text, n)
      d.met = note
      this.#set(d, { sending: null, error: null, kept: doubted(kept ?? BLANK, change) })
      return
    }
    d.unclear = []
    if (note === null || theirs === null) {
      this.#another(d)
      this.#set(d, { id: null, kept: null, sending: null, error: null })
      this.#takeMissed(d)
      // Blank still, it is done with; words typed since follow.
      if (!d.cancel && (!isUnsaved(d.state) || !same(d.state.text, text))) this.flush(d)
      return
    }
    d.updatedAt = note.updatedAt
    this.#answers.set(note.id, note)
    d.host.saved(note)
    // Answered with other words too, it was put in with them, or had been before they were written.
    const now = carried(theirs, text, d.state.text)
    this.#set(d, { id: note.id, kept: theirs, text: now, sending: null, error: null })
    this.#takeMissed(d)
    // Still being typed, it waits for the pause; else the latest text follows at once.
    if (!d.cancel) this.flush(d)
  }

  /**
   * A note that is not saved, that no editor shows and that will not be sent again by itself: it
   * is said until it is saved, tried again or dismissed. One that is too long is said while it is
   * written too, but over the whole window: its editor's own words are at an end of the text, which
   * may be far off.
   */
  standing(): NoteDraft | null {
    if (this.#paused) return null
    for (const d of this.#drafts)
      if (
        !d.dismissed &&
        d.state.error &&
        (d.open
          ? !d.full && d.state.error instanceof TooLongError && overBy(d.state) > 0
          : !d.state.sending && !d.cancel)
      )
        return d
    return null
  }

  /** Written over the whole window, or no longer. */
  fills(d: NoteDraft, full: boolean): void {
    d.full = full
    this.#tell()
  }

  dismiss(d: NoteDraft): void {
    d.dismissed = true
    this.#tell()
  }

  /** Nothing left to save: it is let go, and its next editor opens from what was read. */
  #settle(d: NoteDraft): void {
    d.refused = null
    this.#drafts.delete(d)
    this.#set(d, { error: null })
    this.#takeMissed(d)
  }

  /** The connection is back: what failed goes again. */
  retry(): void {
    for (const d of [...this.#drafts]) if (d.state.error) this.flush(d)
  }

  /**
   * The page may not come back: every note is sent in a request that outlives it. It is going, or
   * hidden, when it may be ended without a word: nothing after this may run, so the latest text
   * goes now, in place of a request on its way. That one is called back, and should it arrive all
   * the same, its lower number keeps it from landing over the latest. Not when the latest is too
   * long to outlive the page: then the older words are better than neither. A note still being
   * made is made again with the latest words: by its id it is one note.
   */
  leave(): void {
    const latest: NoteChange[] = []
    const rest: NoteDraft[] = []
    for (const d of [...this.#drafts]) {
      const { text, id, kept, sending } = d.state
      if (!sending) rest.push(d)
      else if (!this.#paused) {
        if (sending.keepalive && same(sending.text, text)) continue
        const had = [sending.text, ...sending.had]
        // A first write says all it has, whatever was sent before it.
        const made = id !== null && ('patch' in d.host || kept)
        const change = made ? changeTo(text, kept ?? BLANK, ...had) : text
        const whole = { ...change, from: writtenFrom(d) }
        if (overBy(d.state) > 0 || !this.#io.outlives([...latest, whole])) continue
        latest.push(whole)
        sending.callBack()
        this.#doubt(d, sending.text, sending.n)
        void this.#send(d, { keepalive: true, also: had })
      }
    }
    // After those, whose older words were given up for them.
    for (const d of rest) this.flush(d, { keepalive: true })
  }

  /**
   * Sends everything and waits for the answers, `most` at the longest: before signing out. Whether
   * all of it was saved.
   */
  async finish(most: number): Promise<boolean> {
    for (const d of [...this.#drafts]) this.flush(d)
    const isBusy = () =>
      [...this.#drafts].some(({ state: s }) => s.sending || (isUnsaved(s) && !s.error))
    if (!isBusy()) return !this.hasUnsaved()
    await new Promise<void>((done) => {
      const end = () => {
        cancel()
        stop()
        done()
      }
      const cancel = this.#io.after(most, end)
      const stop = this.subscribe(() => {
        if (!isBusy()) end()
      })
    })
    return !this.hasUnsaved()
  }

  /** Whether something written is not known to be on the server. */
  hasUnsaved(): boolean {
    return [...this.#drafts].some((d) => this.#isLeft(d))
  }

  /** What is written and not known to be on the server, note by note; null when all of it is. */
  unsavedText(): string[] | null {
    const all = [...this.#drafts].filter((d) => this.#isLeft(d)).map((d) => d.state)
    if (all.length === 0) return null
    return all.map(({ text: { title, body } }) => [title.trim(), body].filter(Boolean).join('\n\n'))
  }

  /**
   * Whether something written would go with the page: too long, its save failed, or no connection
   * to send it by. Not a save that waits or is on its way, which outlives the page.
   */
  wouldLose(): boolean {
    const isOffline = this.#io.isOffline()
    return [...this.#drafts].some((d) => {
      const { error } = d.state
      return this.#isLeft(d) && (isOffline || Boolean(error) || overBy(d.state) > 0)
    })
  }

  /**
   * Written and not saved. Not the words of a deleted note whose notice was closed: no page has
   * them any more.
   */
  #isLeft(d: NoteDraft): boolean {
    const { error } = d.state
    const isDeleted = error instanceof NoteDeletedError || this.#io.isMissing(error)
    return isUnsaved(d.state) && !(d.dismissed && !d.open && isDeleted)
  }

  /** The note was deleted: there is nothing left to save it to. */
  deleted(id: NoteId): void {
    this.#deleted.add(id)
    // One whose create was never answered is that note too.
    for (const d of [...this.#drafts])
      if (d.state.id === id || (d.state.id === null && d.newId === id)) this.#drop(d)
    this.#answers.delete(id)
  }

  /**
   * Whose notes these are. Another account's are dropped, never sent; the same one's go on. True
   * when it was another's.
   */
  signedIn(account: string): boolean {
    const changed = this.#account !== null && this.#account !== account
    if (changed) this.#clear()
    const wasPaused = this.#paused
    this.#account = account
    this.#paused = false
    if (!wasPaused) return changed
    for (const d of [...this.#drafts]) {
      // Refused for want of a session, perhaps.
      d.refused = null
      this.flush(d)
    }
    this.#tell()
    return changed
  }

  /** The session ended under the page: nothing is sent until someone signs in. */
  signedOut(): void {
    this.#paused = true
    this.#tell()
  }

  /** Signing out: nothing of the account's stays. */
  forget(): void {
    this.#clear()
    this.#account = null
    this.#paused = true
  }

  #clear(): void {
    for (const d of [...this.#drafts]) this.#drop(d)
    this.#answers.clear()
  }

  #drop(d: NoteDraft): void {
    d.gone = true
    d.cancel?.()
    d.cancel = null
    this.#drafts.delete(d)
    this.#set(d, { sending: null })
  }

  /** The server may have it: no answer said so, or that it does not. */
  #doubt(d: NoteDraft, text: NoteText, n: number): void {
    const all = [...d.unclear.filter((u) => u.n !== n), { text, n }]
    // The first with no answer stays: it may be the only one that landed.
    d.unclear = all.length > MOST_UNCLEAR ? [all[0]!, ...all.slice(1 - MOST_UNCLEAR)] : all
  }

  #set(d: NoteDraft, next: Partial<DraftState>): void {
    if (next.kept !== undefined && next.kept?.body !== UNKNOWN) d.known = next.kept?.body ?? ''
    d.state = { ...d.state, ...next }
    this.#tell()
  }

  #tell(): void {
    for (const watcher of [...this.#watchers]) watcher()
  }
}
