import type { ObjectType, UserId } from '@ctws/contracts'
import { memberMention, mentionLink } from '@ctws/core'
import {
  autocompletion,
  closeCompletion,
  completionStatus,
  currentCompletions,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction,
} from '@codemirror/state'
import { drawSelection, EditorView, keymap, placeholder as placeholderText } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { deleteLine, undo } from '@codemirror/commands'
import {
  editorKeys,
  history,
  leaveList,
  openAtCursor,
  pasteLink,
  readToCursor,
  linesToMark,
  toggleBold,
  toggleItalic,
  toggleLineMark,
} from './commands'
import { type AskedLink, canLink, linkPlace, putLink } from './askedLink'
import { inLiteral } from './literal'
import { clearOfRow } from './clear'
import { difference } from './difference'
import { find, findDone, findInNote, type Found, findStep } from './find'
import { follow, lineGone } from './follow'
import { lateKey } from './lateKey'
import { LineGrip } from './LineGrip'
import { followLinks } from './links'
import { lineToTask, makeLineTask, type MakeTask, taskOfLine, tintLine } from './lineToTask'
import { livePreview, stepIntoBlock } from './livePreview'
import { isBeforeKey, isNoteKey, isOpenKey, isTaskKey, type WritingKey } from './noteKeys'
import { ownText } from './ownText'
import { scrollerOf, sightOf } from './sight'
import { sourceView } from './sourceView'
import {
  type EditorAction,
  type FocusedEditor,
  holdFocus,
  type LineLink,
  lineChanged,
  passOn,
  releaseFocus,
} from './focused'
import {
  holdBlock,
  loadVim,
  reportMode,
  scrollsPage,
  useVimKeys,
  vimAtRest,
  vimEscape,
  vimHoldsEscape,
  wholeLetters,
} from './vim'
import { space } from '../http/space'
import { isMac } from '../keyboard/keys'
import { isFocusFree } from '../ui/focusFree'
import { usePhone } from '../ui/phone'
import { mentionDisplay, type MentionDisplay } from './widgets'
import './editor.css'

/**
 * One thing or member `@` offers: what it is, the words it is written with, its kind's heading, and
 * what tells it from another of its name.
 */
export type MentionOption = { title: string; section: string; detail?: string } & (
  { type: ObjectType; id: string } | { type: 'member'; id: UserId }
)

export type EditorMentions = MentionDisplay & {
  /**
   * What `@query` finds, in the order the app ranks it, and what the list says last where it
   * offers only some of it. `later` is when more is known: a list with no rows is asked for anew.
   */
  search: (query: string) => Promise<{
    options: readonly MentionOption[]
    lastLine: string | null
    later?: Promise<unknown>
  }>
  /** A row's mark in the list: the kind's icon, a person's photo or initials. */
  mark: (option: MentionOption) => HTMLElement
}

/** What was selected in the box an editor replaces, both ends the same for a caret alone. */
export type Selected = { anchor: number; head: number }

/**
 * What stays where it is in the window as an editor replaces a box: the line the box had at the top
 * of the page, or, for a box above that, its own bottom edge.
 */
export type Held = { at: number; top: number } | { bottom: number }

/** What is done as the editor arrives: where the cursor is, or a task of the line at `line`. */
export type EarlyKey = { key: Exclude<WritingKey, 'task'> } | { key: 'task'; line: number }

/** What an editor takes over from the box it replaces. */
export type TakenOver = {
  selected: Selected | null
  held: Held | null
  /** A key pressed there that only the editor can do. */
  early: EarlyKey | null
}

/** What a page may do to the editor it holds: the outline's jump to a heading. */
export type EditorHandle = {
  /** The cursor to `offset` in the text, scrolled to near the top, the editor focused. */
  goTo: (offset: number) => void
  /** The cursor to the start of the text, as Enter in the title above goes on to it. */
  enter: () => void
  /** Ctrl F's bar: finds the words, steps through them, and is done. */
  find: (query: string) => Found
  findStep: (step: 1 | -1) => Found
  findDone: () => void
  /** The phone's buttons over the keyboard, on the text where the cursor is. */
  act: (action: EditorAction) => void
  /** Where in the text the top of what shows of the editor is: the outline's section in sight. */
  inSight: () => number
}

const LINE_ACTIONS = {
  heading: toggleLineMark('## '),
  list: toggleLineMark('- '),
  task: toggleLineMark('- [ ] '),
} as const

/** The highlighting of code inside a fence, in the colours the reading side uses. */
const codeColours = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], class: 'cm-code-keyword' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], class: 'cm-code-string' },
  // Not `atom`: Markdown tags a task's `[ ]` with it, and a mark is the marks' own grey.
  { tag: [tags.number, tags.bool, tags.null], class: 'cm-code-number' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], class: 'cm-code-comment' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    class: 'cm-code-fn',
  },
  { tag: [tags.attributeName, tags.propertyName, tags.typeName], class: 'cm-code-attr' },
  { tag: [tags.punctuation, tags.bracket], class: 'cm-code-punct' },
])

/** An `@` that starts a word, and what has been typed after it to the cursor: as the text box. */
const MENTION_QUERY = /(?:^|[\s([{（，。,;；:：])@[^\s@]{1,40}$/u

/** Which thing each offered row stands for, for its mark in the list. */
const optionOf = new WeakMap<Completion, MentionOption>()

/** What the list a row is in says last, kept by its first row. */
const lastLineOf = new WeakMap<Completion, string>()

/** Puts that line under the list's rows, where no key and no press picks it. */
const listLastLine = EditorView.updateListener.of(({ view }) => {
  if (completionStatus(view.state) !== 'active') return
  view.requestMeasure({
    key: lastLineOf,
    read: () => view.dom.querySelector('.cm-tooltip-autocomplete'),
    write: (list) => {
      const first = currentCompletions(view.state)[0]
      const words = (first && lastLineOf.get(first)) ?? null
      let line = list?.querySelector('[data-more-offers]')
      if (words === null || !list) return line?.remove()
      if (!line) {
        line = document.createElement('div')
        line.setAttribute('data-more-offers', '')
        line.addEventListener('mousedown', (e) => e.preventDefault())
      }
      if (line.textContent !== words) line.textContent = words
      // New rows come in a new list, put after everything there.
      if (list.lastElementChild !== line) list.append(line)
    },
  })
})

/**
 * The `@` whose list Esc put away: it stays away for those words, as in the text box; a
 * new `@` asks again. Its place moves with the text written before it.
 */
const putAway = StateEffect.define<number>()
const awayAt = StateField.define<number | null>({
  create: () => null,
  update: (at, tr) => {
    for (const e of tr.effects) if (e.is(putAway)) return e.value
    return at === null ? null : tr.changes.mapPos(at, -1, 1)
  },
})

/** The text put in by the page, not written here: nobody is told of it. */
const fromOutside = Annotation.define<boolean>()

/** The `@` before the cursor that starts a mention being typed, if there is one. */
const mentionStart = (context: { matchBefore: CompletionContext['matchBefore'] }) => {
  const typed = context.matchBefore(MENTION_QUERY)
  // The match may start at the space before the `@`.
  return typed ? typed.from + typed.text.indexOf('@') : null
}

/** Esc on an open list: closed, and noted, so it stays away. False with none open. */
function putAwayList(view: EditorView): boolean {
  if (completionStatus(view.state) !== 'active') return false
  const head = view.state.selection.main.head
  const line = view.state.doc.lineAt(head)
  const typed = MENTION_QUERY.exec(line.text.slice(0, head - line.from))
  if (typed) {
    const at = line.from + typed.index + typed[0].indexOf('@')
    view.dispatch({ effects: putAway.of(at) })
  }
  return closeCompletion(view)
}

const putAwayKey = Prec.highest(keymap.of([{ key: 'Escape', run: putAwayList }]))

function mentionSource(mentions: EditorMentions) {
  // No `@` being typed is said at once, not as a promise: a pending list would take the next Esc
  // to close it, and vim's Esc out of INSERT with it.
  return (context: CompletionContext): Promise<CompletionResult | null> | null => {
    const from = mentionStart(context)
    if (from === null || context.state.field(awayAt, false) === from) return null
    // An `@` in code or maths is only a letter there.
    if (inLiteral(context.state, context.pos)) return null
    return offered(mentions, context, from)
  }
}

async function offered(
  mentions: EditorMentions,
  context: CompletionContext,
  from: number,
): Promise<CompletionResult | null> {
  const {
    options: found,
    lastLine,
    later,
  } = await mentions.search(context.state.sliceDoc(from + 1, context.pos))
  if (context.aborted) return null
  const { view } = context
  if (found.length === 0 && view)
    void later?.then(() => {
      const { doc, selection } = view.state
      if (view.hasFocus && doc === context.state.doc && selection.main.head === context.pos)
        startCompletion(view)
    })
  // Each kind's heading ranked where search puts it: by name alone, CodeMirror would sort them by
  // their letters, Communications before People.
  const sections = new Map<string, { name: string; rank: number }>()
  for (const o of found)
    if (!sections.has(o.section)) sections.set(o.section, { name: o.section, rank: sections.size })
  const options = found.map((o) => {
    const completion: Completion = {
      label: o.title,
      section: sections.get(o.section)!,
      type: o.type,
      ...(o.detail !== undefined && { detail: o.detail }),
      // Stored as notes store a mention, a space after it as the text box gave one; drawn as
      // its chip once the cursor leaves the line, a member as the name alone.
      apply: `${o.type === 'member' ? memberMention(o.title, o.id) : mentionLink(o.type, o.id, o.title)} `,
    }
    optionOf.set(completion, o)
    return completion
  })
  if (options[0] && lastLine !== null) lastLineOf.set(options[0], lastLine)
  return { from, filter: false, options }
}

/** Vim's keys for a line down or up. */
const LINE_STEPS: Partial<Record<string, 1 | -1>> = { j: 1, k: -1, ArrowDown: 1, ArrowUp: -1 }

/** How late words typed in the box the editor replaced may reach it: they are its own to undo. */
const ARRIVING_MS = 500

/** The editor's name, as a screen reader says it. */
const labelled = (label: string) =>
  EditorView.contentAttributes.of({ 'aria-label': label, 'aria-multiline': 'true' })

/**
 * The one Markdown editor. The value is the note as stored, mentions and all: nothing is translated
 * on the way in or out. Loaded only where writing starts (`LazyMarkdownEditor`), never where a note
 * is read.
 */
export default function MarkdownEditor({
  value,
  onChange,
  label,
  placeholder,
  autoFocus = false,
  mentions,
  className = '',
  boxed = false,
  handle,
  onCursor,
  onFind,
  onEscape,
  onBefore,
  startLine,
  takeOver,
  source = false,
  makeTask,
  askLink,
}: {
  /** Its lines ended by LF alone, as the editor counts them. */
  value: string
  onChange: (next: string) => void
  /** Its name to a screen reader: what is written here. */
  label: string
  placeholder?: string
  autoFocus?: boolean
  mentions?: EditorMentions
  className?: string
  /** In a field's box (a task's notes): the box takes the app's focus ring. */
  boxed?: boolean
  /** Filled while the editor is on the page. */
  handle?: RefObject<EditorHandle | null>
  /** Where the cursor is, as it moves: the outline's current section. */
  onCursor?: (offset: number) => void
  /** Ctrl F in the editor, where the page has a find bar; elsewhere it is the browser's. */
  onFind?: () => void
  /** Esc, where it puts the editor away (a meeting's notes); the `@` list's own Esc comes first. */
  onEscape?: () => void
  /** Backspace or ↑ with the cursor at the very start: to what is above the text. */
  onBefore?: () => void
  /** The line it opens on, from 0: the cursor in it, and in sight. */
  startLine?: number | undefined
  /** From the box it replaces: its selection, when it had the focus, and what stays in its place. */
  takeOver?: RefObject<TakenOver | null>
  /** The note as it is kept, every mark shown, nothing drawn; else the live preview. */
  source?: boolean
  /** What makes a line a task, where one can be made. */
  makeTask?: MakeTask | null
  /**
   * Asks for a link, filled in with what is known of it, and says what was answered; nothing when it
   * was put away.
   */
  askLink: (known: AskedLink, answer: (link: AskedLink) => void) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const changed = useRef(onChange)
  changed.current = onChange
  // What this editor has said its text is and has not had back yet, in order: the page's answer
  // may come a keystroke late, and an echo is not news. Each comes back once: the same words again
  // are someone else's.
  const written = useRef<string[]>([])
  // Typed in the box it replaced, words may still be on their way here: until any have come, or a
  // moment has passed and what comes is from elsewhere.
  const arriving = useRef(false)
  const moved = useRef(onCursor)
  moved.current = onCursor
  const finds = useRef(onFind)
  finds.current = onFind
  const escapes = useRef(onEscape)
  escapes.current = onEscape
  // Vim's keys, when the account has them and this is not a phone: in their own slot.
  const vimKeys = useVimKeys()
  const phone = usePhone()
  const vimOn = vimKeys && !phone
  const [vimSlot] = useState(() => new Compartment())
  const [lookSlot] = useState(() => new Compartment())
  const [labelSlot] = useState(() => new Compartment())
  const sourceAt = useRef(source)

  /** Ctrl F, where the page has a find bar; the browser's otherwise. */
  const findKey = {
    key: 'Mod-f',
    run: () => {
      if (!finds.current) return false
      finds.current()
      return true
    },
  }

  const before = useRef(onBefore)
  before.current = onBefore
  const leaveUp = (e: KeyboardEvent, v: EditorView) => {
    const { ranges, main } = v.state.selection
    if (!before.current || !isBeforeKey(e) || ranges.length > 1 || !main.empty || main.head > 0)
      return false
    e.preventDefault()
    before.current()
    return true
  }
  const makes = useRef(makeTask)
  makes.current = makeTask
  const asks = useRef(askLink)
  asks.current = askLink
  /** The link button and Ctrl Shift K. The text may change while it asks: its place is found again. */
  const linkHere = (v: EditorView) => {
    // In code and maths the key is kept, and does nothing.
    if (!canLink(v.state)) return true
    const { name, address } = linkPlace(v.state)
    asks.current({ name, address }, (link) => {
      if (view.current === v) putLink(link)(v)
    })
    return true
  }
  const linkOf = (v: EditorView): LineLink | null =>
    canLink(v.state)
      ? {
          label: linkPlace(v.state).address ? 'Edit link…' : 'Add a link…',
          run: () => void linkHere(v),
        }
      : null
  const latest = useRef(value)
  latest.current = value
  const taskAt = (v: EditorView, place: number) =>
    !!makes.current &&
    makeLineTask(
      v,
      makes.current,
      (was, text) => {
        // Written in since, in another box, that is what counts.
        if (latest.current === was) changed.current(text)
      },
      place,
    )
  const lineIsTask = (v: EditorView) => taskAt(v, v.state.selection.main.head)
  /** The line the cursor is on, for the grip beside it: its top in the box, and how tall it is. */
  const [line, setLine] = useState<{ top: number; height: number } | null>(null)

  /** While the phone's row shows: what keeps the caret's line above it. */
  const clear = useRef<ReturnType<typeof clearOfRow> | null>(null)

  /** This editor as the page reaches it while it has the focus (`useFocusedEditor`). */
  const [asFocused] = useState<FocusedEditor>(() => ({
    // Its Esc, for a layer that hears it first: its `@` list closed, or vim back to NORMAL;
    // anything else is the layer's.
    escape: () => {
      const v = view.current
      if (!v) return false
      // A list shown takes it; one only about to be asked for, as after every letter, does not
      // take vim's.
      const list = completionStatus(v.state)
      if (list) closeCompletion(v)
      if (list === 'active' || !vimHoldsEscape(v)) return list !== null
      vimEscape(v)
      return true
    },
    clearOfRow: (shows) => {
      const v = view.current
      if (shows && v) {
        clear.current ??= clearOfRow(v)
        clear.current.keep()
      } else {
        clear.current?.end()
        clear.current = null
      }
    },
    lineTask: () => {
      const v = view.current
      if (!v || !makes.current || taskOfLine(v.state) === null) return null
      return () => void lineIsTask(v)
    },
    link: () => view.current && linkOf(view.current),
    can: (action) => {
      const v = view.current
      if (!v) return true
      if (action === 'makeTask') return !!makes.current && taskOfLine(v.state) !== null
      if (action === 'link') return canLink(v.state)
      if (action === 'mention') return !inLiteral(v.state, v.state.selection.main.head)
      return action === 'undo' || linesToMark(v.state).length > 0
    },
    act: function act(action) {
      const v = view.current
      if (!v) return
      // An IME still composing: the words chosen first, then the button, after them.
      if (v.composing) {
        v.contentDOM.addEventListener('compositionend', () => setTimeout(() => act(action)), {
          once: true,
        })
        return
      }
      // It takes the focus, and gives it back.
      if (action === 'link') return void linkHere(v)
      if (action === 'makeTask') lineIsTask(v)
      else if (action === 'undo') undo(v)
      else if (action === 'mention') {
        if (inLiteral(v.state, v.state.selection.main.head)) return
        // An `@` that starts a word, so its list opens.
        const { from } = v.state.selection.main
        const before = v.state.sliceDoc(Math.max(0, from - 1), from)
        v.dispatch(v.state.replaceSelection(before === '' || /\s/.test(before) ? '@' : ' @'))
        startCompletion(v)
      } else LINE_ACTIONS[action](v)
      v.focus()
    },
  }))

  // Made in the same commit that takes the stand-in away, before the browser can hand on another
  // key: a key pressed between the two went to nothing, and was lost.
  useLayoutEffect(() => {
    const extensions = [
      vimSlot.of([]),
      // After vim's keys, before the editor's own.
      EditorView.domEventHandlers({ keydown: leaveUp }),
      // The selection drawn by the editor, in the app's select colour: vim hides the browser's
      // own, and VISUAL would show nothing.
      drawSelection(),
      lateKey,
      history(),
      keymap.of([
        findKey,
        { key: 'Shift-Mod-Enter', run: lineIsTask },
        { key: 'Shift-Mod-k', run: linkHere },
        {
          key: 'Escape',
          // With vim's keys on, vim has been asked first, below.
          run: () => {
            if (!escapes.current) return false
            escapes.current()
            return true
          },
        },
        ...editorKeys,
      ]),
      findInNote,
      // Before the language's own Enter and Backspace.
      Prec.high(
        keymap.of([
          { key: 'Enter', run: readToCursor },
          { key: 'Enter', run: leaveList },
          { key: 'Backspace', run: readToCursor },
        ]),
      ),
      // Its own paste of an address is off: `pasteLink` does it, whatever is picked.
      markdown({ base: markdownLanguage, codeLanguages: languages, pasteURLAsLink: false }),
      syntaxHighlighting(codeColours),
      lookSlot.of(sourceAt.current ? sourceView : livePreview),
      pasteLink,
      followLinks,
      EditorView.lineWrapping,
      ownText,
      lineToTask,
      EditorView.scrollMargins.of(underTheFoot),
      labelSlot.of(labelled(label)),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((t) => t.annotation(fromOutside))) {
          const text = u.state.doc.toString()
          written.current.push(text)
          arriving.current = false
          changed.current(text)
        }
        if (u.docChanged || u.selectionSet) moved.current?.(u.state.selection.main.head)
        if (u.docChanged || u.selectionSet) clear.current?.keep()
        if (u.docChanged || u.selectionSet) lineChanged(asFocused)
        if (u.selectionSet || u.focusChanged) reportMode(u.view, u.view.hasFocus)
        if (u.docChanged || u.selectionSet || u.geometryChanged || u.focusChanged)
          u.view.requestMeasure({
            key: setLine,
            read: () => gripPlace(u.view),
            write: (at) =>
              setLine((was) => (was?.top === at?.top && was?.height === at?.height ? was : at)),
          })
        if (u.focusChanged) (u.view.hasFocus ? holdFocus : releaseFocus)(asFocused)
      }),
    ]
    if (placeholder) extensions.push(placeholderText(placeholder))
    if (mentions)
      extensions.push(
        mentionDisplay.of(mentions),
        awayAt,
        putAwayKey,
        listLastLine,
        autocompletion({
          override: [mentionSource(mentions)],
          icons: false,
          tooltipClass: () => (space.team ? 'cm-at-team' : ''),
          addToOptions: [
            {
              render: (completion) => {
                const option = optionOf.get(completion)
                return option ? mentions.mark(option) : null
              },
              position: 20,
            },
          ],
        }),
      )
    // What the stand-in left, taken once: let go a moment later, as a remount in React's strict
    // mode comes straight after and takes it too.
    const given = takeOver?.current?.selected ?? null
    const early = takeOver?.current?.early ?? null
    const held = startLine === undefined ? (takeOver?.current?.held ?? null) : null
    arriving.current = given !== null
    const arrived = setTimeout(() => (arriving.current = false), ARRIVING_MS)
    if (takeOver?.current) setTimeout(() => (takeOver.current = null))
    const created = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions,
        ...(given !== null
          ? {
              selection: {
                anchor: Math.min(given.anchor, value.length),
                head: Math.min(given.head, value.length),
              },
            }
          : {}),
      }),
    })
    view.current = created
    const letGo = held && holdPlace(created, held)
    if (handle)
      handle.current = {
        goTo: (offset) => {
          const at = Math.min(offset, created.state.doc.length)
          created.dispatch({
            selection: { anchor: at },
            effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 24 }),
          })
          created.focus()
        },
        enter: () => {
          created.dispatch({ selection: { anchor: 0 }, scrollIntoView: true })
          created.focus()
        },
        find: (query) => find(created, query),
        findStep: (step) => findStep(created, step),
        findDone: () => findDone(created),
        act: asFocused.act,
        inSight: () => firstInSight(created),
      }
    if (startLine !== undefined) {
      const at = created.state.doc.line(Math.min(startLine + 1, created.state.doc.lines)).to
      created.dispatch({
        selection: { anchor: at },
        effects: EditorView.scrollIntoView(at, { y: 'center' }),
      })
      tintLine(created, at)
    }
    // Arrived late (its code is fetched on first use), it takes the focus only if nothing has it
    // since: a menu opened meanwhile stays open.
    if ((autoFocus || given !== null) && isFocusFree(host.current)) {
      created.focus()
      // Taken over in the middle of an `@`: the box's list went with the box; this one asks again.
      const caret = given !== null && given.anchor === given.head
      if (caret && mentions && completionStatus(created.state) === null) startCompletion(created)
      if (given !== null && early?.key === 'link') linkHere(created)
      // Vim's own, on its Ctrl.
      if (given !== null && (isMac || !vimOn)) {
        if (early?.key === 'bold') toggleBold(created)
        if (early?.key === 'italic') toggleItalic(created)
      }
    }
    if (takeOver?.current && early?.key === 'task') {
      // Once: made again for a remount, it would be a second task.
      takeOver.current.early = null
      taskAt(created, Math.min(early.line, created.state.doc.length))
    }
    return () => {
      clearTimeout(arrived)
      letGo?.()
      reportMode(created, false)
      releaseFocus(asFocused)
      created.destroy()
      view.current = null
      if (handle) handle.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one view per mount; `value` follows below.
  }, [])

  // The source and the drawn note swapped, the cursor where it was in the text and its line kept
  // at the height it was on the screen. Held there a moment longer, while what is drawn late (a
  // formula, the mono face) changes the height above it, until the hand moves the page itself.
  useEffect(() => {
    const v = view.current
    if (!v || sourceAt.current === source) return
    sourceAt.current = source
    const head = v.state.selection.main.head
    const top = lineTop(v, head)
    v.dispatch({ effects: lookSlot.reconfigure(source ? sourceView : livePreview) })
    reportMode(v, v.hasFocus)
    return holdLine(v, head, top)
  }, [source, lookSlot])

  // What it is called can change while it is written in: a day's note as the year turns.
  useEffect(() => {
    view.current?.dispatch({ effects: labelSlot.reconfigure(labelled(label)) })
  }, [label, labelSlot])

  // Vim's keys taken on or off; fetched the first time they are wanted.
  useEffect(() => {
    const v = view.current
    if (!v) return
    if (!vimOn) {
      // A visual block is a selection on each of its lines, and only vim may have more than one:
      // left there, the next letter would replace them all.
      v.dispatch({ selection: v.state.selection.asSingle(), effects: vimSlot.reconfigure([]) })
      reportMode(v, false)
      return
    }
    let gone = false
    void loadVim().then(({ vim, getCM }) => {
      const at = view.current
      if (gone || !at) return
      at.dispatch({
        effects: vimSlot.reconfigure([
          // The visual block is a selection on each of its lines. A press never adds one.
          EditorState.allowMultipleSelections.of(true),
          EditorView.clickAddsSelectionRange.of(() => false),
          // Ahead of vim's own, as handlers and not a keymap: one keymap here would bring all of
          // the editor's ahead of vim, and a Mac's has Emacs's Ctrl keys. What vim has no use for
          // goes on to them after it.
          Prec.highest(
            EditorView.domEventHandlers({
              keydown: (e, editor) => {
                // Ctrl K is search everywhere, never vim's: passed on untouched.
                const mod = e.ctrlKey || e.metaKey
                // So are the note page's own (the outline, the source): never vim's Ctrl V.
                if (isNoteKey(e)) {
                  passOn(e)
                  return true
                }
                if (isOpenKey(e)) return openAtCursor(editor)
                if (isTaskKey(e)) return lineIsTask(editor)
                if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
                  passOn(e)
                  return true
                }
                // Ctrl F is the page's find bar, where it has one, not vim's paging; on a Mac the
                // bar has Cmd F, and Ctrl F is vim's.
                if (!isMac && e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f')
                  return findKey.run()
                const step = LINE_STEPS[e.key]
                // Vim has one cursor: the editor's own keys for one more do nothing.
                if (step && mod && e.altKey) return true
                // Into a block drawn whole, which vim steps over.
                if (step && !mod && !e.altKey && !e.shiftKey && vimAtRest(editor))
                  return stepIntoBlock(editor, step)
                if (e.key !== 'Escape') return false
                if (putAwayList(editor)) return true
                // A list about to be asked for (CodeMirror waits a beat after each key) would take
                // a quick Esc; in INSERT that Esc is vim's.
                if (completionStatus(editor.state) === 'pending') closeCompletion(editor)
                // Done here, and goes no further: vim drops half a command but leaves the key to
                // whoever is next, and asked again then, it holds nothing any more.
                if (vimHoldsEscape(editor)) {
                  vimEscape(editor)
                  e.stopPropagation()
                  return true
                }
                if (escapes.current) {
                  escapes.current()
                  e.preventDefault()
                  return true
                }
                // Not the editor's: it goes on to the pane or layer around it, which closes.
                passOn(e)
                return true
              },
            }),
          ),
          vim(),
        ]),
      })
      const cm = getCM(at)
      if (cm) {
        scrollsPage(cm, at)
        wholeLetters(cm)
      }
      cm?.on('vim-mode-change', () => reportMode(at, at.hasFocus))
      reportMode(at, at.hasFocus)
    })
    return () => {
      gone = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the slot and its keys are this editor's.
  }, [vimOn])

  // A value from outside (a save's answer, another tab) replaces the text when it differs.
  useEffect(() => {
    const v = view.current
    if (!v) return
    const echo = written.current.indexOf(value)
    written.current.splice(0, echo + 1)
    const was = v.state.doc.toString()
    if (echo >= 0 || was === value) return
    written.current = []
    // The cursor stays in its word, wherever that is now; after the last words typed before the
    // editor arrived, it goes on from their end.
    const place = (at: number) =>
      arriving.current && at === was.length ? value.length : follow(was, value, at)
    const { ranges, main } = v.state.selection
    const { head } = main
    // Of the cursors down a block, one whose line is gone goes with it: it would write on another.
    const staying = ranges.filter((r) => r === main || !lineGone(was, value, r.head))
    const lasting =
      staying.length > 1 && lineGone(was, value, head) ? staying.filter((r) => r !== main) : staying
    // What is read or written stays where it is on the screen, whatever is put in above it; at the
    // text's start nothing is, and what is new there shows.
    const held = v.hasFocus && isInSight(v, head) ? head : firstInSight(v)
    const top = held === 0 ? null : lineTop(v, held)
    const blockHeld = holdBlock(v, place)
    v.dispatch({
      changes: difference(was, value, v.state.field(ownText)),
      // Each of them: vim's visual block is a selection on every line it takes.
      selection: EditorSelection.create(
        lasting.map((r) => EditorSelection.range(place(r.anchor), place(r.head))),
        Math.max(0, lasting.indexOf(main)),
      ),
      // Not this editor's to undo, which would save the text without it; its own late words are.
      annotations: [fromOutside.of(true), Transaction.addToHistory.of(arriving.current)],
    })
    blockHeld()
    arriving.current = false
    // Written in the box it replaced and arriving a beat late: an `@` being typed asks again.
    // Only when no list is open: asking again restarts one, and its guard against a quick Enter.
    if (v.hasFocus && mentions && completionStatus(v.state) === null) startCompletion(v)
    if (top !== null)
      return holdLine(
        v,
        held === head ? v.state.selection.main.head : follow(was, value, held),
        top,
      )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run for a new value only.
  }, [value])

  const box = (
    <div
      ref={host}
      data-markdown-editor
      {...(boxed ? { 'data-boxed': '' } : {})}
      className={className}
    />
  )
  // A field's box has no room beside its text: the key and search make a task there.
  if (boxed) return box
  const on = (run: (v: EditorView) => unknown) => () => {
    if (view.current) run(view.current)
  }
  return (
    <div className="relative">
      {box}
      <LineGrip
        at={line}
        canMake={() =>
          !!makeTask && view.current !== null && taskOfLine(view.current.state) !== null
        }
        onMake={on(lineIsTask)}
        link={() => view.current && linkOf(view.current)}
        canMark={() => view.current !== null && linesToMark(view.current.state).length > 0}
        onHeading={on(LINE_ACTIONS.heading)}
        onList={on(LINE_ACTIONS.list)}
        onDelete={on(deleteLine)}
        onClosed={on((v) => v.focus())}
      />
    </div>
  )
}

/** Where the cursor's line is in the editor's box, while it is written in. */
function gripPlace(view: EditorView): { top: number; height: number } | null {
  if (!view.hasFocus) return null
  const { head } = view.state.selection.main
  // From the top of its box, room over the text and all.
  const box = view.dom.parentElement?.getBoundingClientRect()
  if (!box || !view.coordsAtPos(head)) return null
  return {
    top: Math.round(lineTop(view, head) - box.top),
    height: Math.round(view.defaultLineHeight),
  }
}

/** Between the caret's words and the line at the foot of the window. */
const OVER_FOOT_PX = 8

/** The caret's line is kept above the line at the foot of the window (Toast) while that shows. */
function underTheFoot(view: EditorView): { bottom: number } | null {
  const foot = document.querySelector('[data-toast]')
  const box = foot && scrollerOf(view.dom)?.getBoundingClientRect()
  if (!box) return null
  return { bottom: Math.max(0, box.bottom - foot.getBoundingClientRect().top + OVER_FOOT_PX) }
}

/** Where in the text the top of what shows of the editor is. */
function firstInSight(view: EditorView): number {
  const box = view.dom.getBoundingClientRect()
  const y = Math.min(Math.max(box.top, sightOf(view.dom).top) + 1, box.bottom - 1)
  return view.lineBlockAtHeight(y - view.documentTop).from
}

/** Whether the line at `pos` shows. */
function isInSight(view: EditorView, pos: number): boolean {
  const { top, bottom } = sightOf(view.dom)
  const line = lineTop(view, pos)
  return line >= top && line < bottom
}

/**
 * Where the top of the line at `pos` is in the window: the line's own box, not the character's,
 * which sits differently in the drawn text and in the mono source.
 */
function lineTop(view: EditorView, pos: number): number {
  const { node } = view.domAtPos(view.state.doc.lineAt(pos).from)
  const line = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line')
  return line?.getBoundingClientRect().top ?? view.documentTop + view.lineBlockAt(pos).top
}

/** How long a line is held still after the view under it changed, for what is drawn late. */
const HOLD_MS = 2000

/**
 * Keeps the line at `head` `top` from the top of the window: the page scrolls by however far it
 * moved, now and at each frame drawn, until the hold runs out or the hand scrolls,
 * presses or moves the cursor. Returns the way to let go.
 */
function holdLine(view: EditorView, head: number, top: number): () => void {
  // At once, and not with the next frame: a key typed before that would let go of it.
  scrollerOf(view.dom)?.scrollBy({ top: lineTop(view, head) - top })
  return hold(view, () => lineTop(view, head), top)
}

/** Keeps in its place what the box this editor replaced had there. */
function holdPlace(view: EditorView, held: Held): () => void {
  if ('bottom' in held)
    return hold(view, () => view.dom.getBoundingClientRect().bottom, held.bottom, ARRIVING_MS)
  const at = Math.min(held.at, view.state.doc.length)
  // Drawn first, wherever it is in a long note: the lines above it have heights only guessed.
  const box = scrollerOf(view.dom)?.getBoundingClientRect().top ?? 0
  view.dispatch({
    effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: held.top - Math.max(0, box) }),
  })
  return hold(view, () => lineTop(view, at), held.top, ARRIVING_MS)
}

/** `holdLine` for anything: `place` reads where it is now. */
function hold(view: EditorView, place: () => number, top: number, ms = HOLD_MS): () => void {
  let over = false
  let frame = 0
  const keep = () =>
    view.requestMeasure({
      read: place,
      write: (now) => {
        if (over) return
        if (Math.abs(now - top) > 0.5) scrollerOf(view.dom)?.scrollBy({ top: now - top })
        // The editor moves the page itself for lines it has now measured, its own size the same.
        frame = requestAnimationFrame(keep)
      },
    })
  keep()
  const done = () => {
    over = true
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    for (const type of LET_GO) window.removeEventListener(type, done, true)
  }
  const timer = setTimeout(done, ms)
  for (const type of LET_GO) window.addEventListener(type, done, true)
  return done
}

/** What the hand does that ends a hold: it is moving the page or the cursor itself. */
const LET_GO = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const
