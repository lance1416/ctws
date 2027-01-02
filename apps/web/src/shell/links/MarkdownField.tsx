import { follow, lineGone } from '../../platform/editor/follow'
import { isBeforeKey, type WritingKey, writingKey } from '../../platform/editor/noteKeys'
import type { LinkCandidate, ObjectType, TeamMember, WorkspaceId } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
  type TextareaHTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'
import type {
  EarlyKey,
  EditorHandle,
  EditorMentions,
  Held,
  MentionOption,
  Selected,
  TakenOver,
} from '../../platform/editor/MarkdownEditor'
import { sightOf } from '../../platform/editor/sight'
import { space } from '../../platform/http/space'
import { storedRange } from '../../platform/notes/mention'
import { caretPoint, lineAtHeight } from '../../platform/ui/caretPoint'
import { isFocusFree } from '../../platform/ui/focusFree'
import { KIND_ICON } from '../../platform/ui/icons'
import { KIND_TEXT } from '../../platform/ui/kinds'
import { moreOffersWords } from '../../platform/ui/MoreOffers'
import { useMe } from '../auth/useMe'
import { useInspectorGo } from '../inspector/narrow'
import { useInspector } from '../layout/inspectorAddress'
import { useRegistry } from '../registry'
import { everythingQuery } from '../search/api'
import { recentList } from '../search/recent'
import { KIND_ORDER, KIND_WORDS } from '../search/view'
import { membersQuery } from '../teams/api'
import { PersonMark } from '../teams/PersonMark'
import { AskLink } from './AskLink'
import { MEMBERS, MEMBERS_WAIT_MS, membersNamed, type OfferedMember } from './members'
import { MentionChip } from './MentionChip'
import { MentionArea, useMentionText } from './MentionArea'
import { type LineTasks, useLineTask } from './useLineTask'

/** The editor's code, fetched where writing starts and nowhere a note is only read. */
const MarkdownEditor = lazy(() => import('../../platform/editor/MarkdownEditor'))

/** How many of each kind `@` offers, as the text box does. */
const PER_KIND = 4

/** For how long the members read for one letter after `@` are those for the next. */
const MEMBERS_MS = 10_000

type Field = {
  /** The text as stored, mentions as links. */
  value: string
  onChange: (next: string) => void
  /** Its name to a screen reader. */
  label: string
  placeholder?: string
  autoFocus?: boolean
  className?: string
  /** In a field's box: the box takes the focus ring. */
  boxed?: boolean
  /** The editor's own controls, once it has arrived (the outline's jump). */
  handle?: RefObject<EditorHandle | null>
  /** Where the cursor is, as it moves. */
  onCursor?: (offset: number) => void
  /** Ctrl F in the editor, where the page has a find bar. */
  onFind?: () => void
  /** Esc, where it puts the editor away. */
  onEscape?: () => void
  /** Backspace or ↑ with the cursor at the very start: to what is above the text. */
  onBefore?: () => void
  /** The line it opens on, from 0. */
  startLine?: number | undefined
  /** The note as it is kept, nothing drawn: a whole page's choice. */
  source?: boolean
  /** Where a line made a task goes; the Inbox unless said. */
  lineTasks?: LineTasks
  /** The stand-in text box's own look, while the editor loads or where it could not. */
  fallback?: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>
}

const TO_INBOX: LineTasks = { projectId: null }

/**
 * Where markdown is written: the one editor, fetched on first use. Until it has arrived, and if
 * it never does (offline, a deploy between), the text box
 * the app had stands in: the same text, saved the same way, so nothing written is lost.
 */
export function MarkdownField({ fallback, value, lineTasks = TO_INBOX, ...rest }: Field) {
  // A pasted or imported text may end its lines with CR LF. The text box and the editor count a
  // line end as one: given it as one, their places are places in the text.
  const field = { ...rest, value: useMemo(() => value.replace(/\r\n?/g, '\n'), [value]) }
  const mentions = useEditorMentions()
  const [asked, setAsked] = useState<ComponentProps<typeof AskLink> | null>(null)
  const makeTask = useLineTask(lineTasks, (id) => mentions.editor.open('task', id))
  // What the stand-in had selected if it had the focus as the editor arrived, and what was at the
  // top of the page: the editor takes over there, and no word typed or line read is lost.
  const handover = useRef<TakenOver | null>(null)
  // The same for the text box that is drawn anew where the editor could not be had.
  const cursor = useRef<Cursor | null>(null)
  const standIn = <StandIn {...field} box={fallback ?? {}} handover={handover} cursor={cursor} />
  return (
    <>
      <StandInOnFailure standIn={standIn}>
        <Suspense fallback={standIn}>
          <MarkdownEditor
            {...field}
            mentions={mentions.editor}
            makeTask={makeTask}
            askLink={(known, onAnswer) =>
              setAsked({ known, onAnswer, onClose: () => setAsked(null) })
            }
            takeOver={handover}
          />
        </Suspense>
      </StandInOnFailure>
      {mentions.portals}
      {asked && <AskLink {...asked} />}
    </>
  )
}

/** What a text box with the focus has selected, in its own words. */
type Cursor = Parameters<HTMLTextAreaElement['setSelectionRange']>

/** The text box the editor stands on, its mentions as words. */
function StandIn({
  value,
  onChange,
  label,
  placeholder,
  autoFocus,
  onBefore,
  box,
  handover,
  cursor,
}: Field & {
  box: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>
  handover: RefObject<TakenOver | null>
  cursor: RefObject<Cursor | null>
}) {
  // The last key pressed here that only the editor can do, which does it as it arrives.
  const early = useRef<Pressed | null>(null)
  const mentioned = useMentionText(value, (next) => {
    // A task is of its line, whatever is written since.
    if (early.current?.key === 'task') {
      const { line } = early.current
      early.current = lineGone(value, next, line)
        ? null
        : { key: 'task', line: follow(value, next, line) }
    }
    onChange(next)
  })
  const stored = useRef(value)
  stored.current = value
  const area = useRef<HTMLTextAreaElement | null>(null)
  // As the editor does, and not by `autoFocus`: drawn late, as once a note is read, it takes the
  // focus only if nothing has it.
  useLayoutEffect(() => {
    const box = area.current
    if (cursor.current && box) {
      box.focus({ preventScroll: true })
      box.setSelectionRange(...cursor.current)
    } else if (autoFocus && isFocusFree(box)) box?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as it is drawn.
  }, [])
  // As it goes, not as it is typed in: the editor has arrived, or will not.
  useLayoutEffect(() => {
    const box = area.current
    return () => {
      if (!box) return
      const isIn = document.activeElement === box
      cursor.current = isIn ? [box.selectionStart, box.selectionEnd, box.selectionDirection] : null
      handover.current = {
        selected: isIn ? selectedIn(box, stored.current) : null,
        held: heldIn(box, stored.current),
        early: early.current && stillMeant(early.current, box),
      }
    }
  }, [handover, cursor])
  return (
    <MentionArea
      {...box}
      {...mentioned}
      ref={area}
      aria-label={label}
      onKeyDown={(e) => {
        const { selectionStart, selectionEnd } = e.currentTarget
        const key = writingKey(e.nativeEvent)
        if (onBefore && isBeforeKey(e.nativeEvent) && selectionStart + selectionEnd === 0) {
          e.preventDefault()
          onBefore()
        } else if (key) {
          e.preventDefault()
          early.current = pressed(key, e.currentTarget, stored.current, early.current)
        } else box.onKeyDown?.(e)
      }}
      {...(placeholder ? { placeholder } : {})}
    />
  )
}

/** A key for the editor to do: a task's with its line, any other with what was selected. */
type Pressed =
  { key: 'task'; line: number } | { key: Exclude<WritingKey, 'task'>; from: number; to: number }

function pressed(
  key: WritingKey,
  { selectionStart: from, selectionEnd: to }: HTMLTextAreaElement,
  stored: string,
  before: Pressed | null,
): Pressed | null {
  if (key === 'task') {
    const [at] = storedRange(stored, from, from)
    return { key, line: stored.slice(0, at).lastIndexOf('\n') + 1 }
  }
  // Bold and then not, as the editor has it.
  const isOff = key !== 'link' && before?.key === key && before.from === from && before.to === to
  return isOff ? null : { key, from, to }
}

/** Words typed since, or the cursor moved, show that the writing has gone on; a task stays its line's. */
function stillMeant(early: Pressed, box: HTMLTextAreaElement): EarlyKey | null {
  if (early.key === 'task') return early
  return early.from === box.selectionStart && early.to === box.selectionEnd
    ? { key: early.key }
    : null
}

/**
 * What `box` has selected, in the text as stored: the box shows mentions as their words, and its
 * offsets count those. At the end, the end, however long the text is by the time it arrives.
 */
function selectedIn(box: HTMLTextAreaElement, stored: string): Selected {
  const at = (offset: number) => (offset >= stored.length ? Number.MAX_SAFE_INTEGER : offset)
  const [start, end] = storedRange(stored, box.selectionStart, box.selectionEnd)
  const [from, to] = [at(start), at(end)]
  return box.selectionDirection === 'backward'
    ? { anchor: to, head: from }
    : { anchor: from, head: to }
}

/** What stays in its place as `box` goes; nothing while its first line shows, which stays by itself. */
function heldIn(box: HTMLTextAreaElement, stored: string): Held | null {
  // Not drawn, as in a part of the page that waits for the one over it: it has no place to keep.
  if (box.getClientRects().length === 0) return null
  const { top, bottom } = box.getBoundingClientRect()
  const sight = sightOf(box).top
  if (bottom <= sight) return { bottom }
  if (top >= sight && box.scrollTop === 0) return null
  const line = lineAtHeight(box, Math.max(sight, top) - top)
  return { at: storedRange(stored, line, line)[0], top: top + caretPoint(box, line).top }
}

/** The editor that failed to load gives way to the text box, for the rest of the visit. */
class StandInOnFailure extends Component<{ standIn: ReactNode; children: ReactNode }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    return this.state.failed ? this.props.standIn : this.props.children
  }
}

/** The members of a team being read, and what is known of them once that has taken too long. */
type MembersRead = {
  team: WorkspaceId
  members: Promise<readonly TeamMember[]>
  late: Promise<readonly TeamMember[] | null>
}

/**
 * What `@` needs from the app: search's ranking, each kind's mark and the chip the reader draws.
 * The marks and chips are React, drawn into the editor's own elements through portals, so they
 * keep the app's router, data and inspector.
 */
function useEditorMentions(): { editor: EditorMentions; portals: ReactNode[] } {
  const qc = useQueryClient()
  const registry = useRegistry()
  const userId = useMe().data?.id
  const { show } = useInspector()
  const go = useInspectorGo()
  const [recent] = useState(() => (userId ? recentList(userId).map((r) => r.id) : []))
  const [drawn, setDrawn] = useState<ReadonlyMap<HTMLElement, ReactNode>>(() => new Map())
  // What search said of each thing offered, for its mark in the list.
  const [found] = useState(() => new Map<string, LinkCandidate | OfferedMember>())

  const host = useCallback((node: ReactNode) => {
    const el = document.createElement('span')
    // Rows of a list the editor has closed are gone from the page: their portals go with the next.
    setDrawn((was) => new Map([...[...was].filter(([e]) => e.isConnected), [el, node]]))
    return el
  }, [])
  const release = useCallback((el: HTMLElement) => {
    setDrawn((was) => new Map([...was].filter(([e]) => e !== el)))
  }, [])

  const [read] = useState<{ now: MembersRead | null }>({ now: null })
  /** The one read of them under way, so that its wait is over once and not with every letter. */
  const membersRead = (team: WorkspaceId): MembersRead => {
    if (read.now?.team === team) return read.now
    const query = membersQuery(team)
    const known = () => qc.getQueryData(query.queryKey)
    const now: MembersRead = {
      team,
      // The things are offered whether or not the members could be read.
      members: qc
        .fetchQuery({ ...query, staleTime: MEMBERS_MS })
        .catch(() => known() ?? [])
        .finally(() => {
          if (read.now === now) read.now = null
        }),
      late: new Promise((done) => setTimeout(() => done(known() ?? null), MEMBERS_WAIT_MS)),
    }
    return (read.now = now)
  }

  const editor: EditorMentions = {
    search: async (words) => {
      const { team } = space
      const reading = team ? membersRead(team) : null
      const [hits, inTime] = await Promise.all([
        qc.fetchQuery(everythingQuery(words, recent)),
        reading && Promise.race([reading.members, reading.late]),
      ])
      const members = membersNamed(words, inTime ?? [], userId)
      const people = members.slice(0, PER_KIND).map((m): MentionOption => {
        found.set(`member:${m.id}`, m)
        return { ...m, section: MEMBERS }
      })
      const things = KIND_ORDER.flatMap((type) =>
        (hits.groups.find((g) => g.type === type)?.items.slice(0, PER_KIND) ?? []).map(
          (t): MentionOption => {
            found.set(`${t.type}:${t.id}`, t)
            return { type: t.type, id: t.id, title: t.title, section: KIND_WORDS[t.type].many }
          },
        ),
      )
      const options = [...people, ...things]
      const more = hits.groups.reduce((n, g) => n + g.total, members.length) - options.length
      return {
        options,
        lastLine: more > 0 ? moreOffersWords(more) : null,
        // Late, they come in with the next letter: in a list that is up every row would move down.
        ...(reading && !inTime && { later: reading.members }),
      }
    },
    mark: (option) => {
      const thing = found.get(`${option.type}:${option.id}`)
      if (option.type === 'member')
        return host(
          <PersonMark
            person={{
              name: option.title,
              avatarId: thing?.type === 'member' ? thing.avatarId : null,
            }}
          />,
        )
      // Each kind's own mark, as search draws it: a person's initials, a project's square.
      const { Mark } = registry.relationFor(option.type)
      const Icon = KIND_ICON[option.type]
      return host(
        Mark && thing && thing.type !== 'member' ? (
          <Mark thing={thing} />
        ) : (
          <Icon size={14} aria-hidden="true" className={`shrink-0 ${KIND_TEXT[option.type]}`} />
        ),
      )
    },
    draw: (type: ObjectType, id: string, words: string, line?: string) =>
      host(<MentionChip type={type} id={id} words={words} line={line} />),
    release,
    open: (type, id) => (go ? go({ type, id }) : show({ type, id })),
  }
  return { editor, portals: [...drawn].map(([el, node], i) => createPortal(node, el, String(i))) }
}
