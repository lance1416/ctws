import type { LinkCandidate } from '@ctws/contracts'
import { memberAddress, mentionAddress } from '@ctws/core'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
  type TextareaHTMLAttributes,
} from 'react'
import { mentionsAsLinks, mentionsAsWords } from '../../platform/notes/mention'
import { useComposing } from '../../platform/keyboard/composition'
import { useDebouncedValue } from '../../platform/time/useDebouncedValue'
import { space } from '../../platform/http/space'
import { caretPoint } from '../../platform/ui/caretPoint'
import { KIND_ICON } from '../../platform/ui/icons'
import { KIND_TEXT } from '../../platform/ui/kinds'
import { LAYER } from '../../platform/ui/layers'
import { MoreOffers } from '../../platform/ui/MoreOffers'
import { useUnder } from '../../platform/ui/useUnder'
import { useRegistry } from '../registry'
import { useMe } from '../auth/useMe'
import { everythingQuery } from '../search/api'
import { recentList } from '../search/recent'
import { KIND_ORDER, KIND_WORDS } from '../search/view'
import { useMembers } from '../teams/api'
import { PersonMark } from '../teams/PersonMark'
import { MEMBERS, MEMBERS_WAIT_MS, membersNamed, type OfferedMember } from './members'

/** How many of each kind the list offers. */
const PER_KIND = 4

/** An `@` that starts a word, and what has been typed after it up to the caret. */
const TYPING = /(?:^|[\s([{（，。,;；:：])@([^\s@]{1,40})$/u

type Asked = { from: number; words: string }

/** The `@words` being typed at the caret, if the caret is in one. */
function askedAt(text: string, caret: number): Asked | null {
  const m = TYPING.exec(text.slice(0, caret))
  return m ? { from: caret - m[1]!.length - 1, words: m[1]! } : null
}

/**
 * A text box where `@` names something: typing `@Mi` opens search's list under the caret, by
 * kind; the one chosen is written as `@Mira Chen`, and `onMention` learns where those words go.
 * The words stay plain in the box; where the text is read, they are a chip.
 */
export function MentionArea({
  value,
  onText,
  onMention,
  onKeyDown,
  onBlur,
  ref,
  ...box
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string
  onText: (text: string) => void
  onMention: (words: string, address: string) => void
  ref?: Ref<HTMLTextAreaElement>
}) {
  const area = useRef<HTMLTextAreaElement | null>(null)
  const composing = useComposing()
  const listId = useId()
  const [asked, setAsked] = useState<Asked | null>(null)
  // Esc puts the list away until the caret leaves those words.
  const [dismissed, setDismissed] = useState<number | null>(null)
  const [pointed, setPointed] = useState(0)
  const [point, setPoint] = useState({ left: 0, top: 0, height: 0 })
  // Where the caret goes once the chosen words are in the box.
  const caretAfter = useRef<number | null>(null)

  const words = useDebouncedValue(asked?.words ?? '')
  // What was opened lately comes first among equally good matches.
  const userId = useMe().data?.id
  const [recent] = useState(() => (userId ? recentList(userId).map((r) => r.id) : []))
  const hits = useQuery({
    ...everythingQuery(words, recent),
    enabled: words !== '',
    placeholderData: keepPreviousData,
  })
  // Asked for with the first letter after an `@`, as the things are. Their rows are first and would
  // push the others down under a press: the things wait a moment for them, and where they come
  // later than that, they are offered from the next letter on.
  const all = useMembers(words === '' ? null : space.team)
  const isLate = useLate(all.isLoading, MEMBERS_WAIT_MS)
  const open =
    asked !== null && asked.from !== dismissed && words !== '' && (!all.isLoading || isLate)
  const hasThings = hits.data?.groups.some((g) => g.items.length > 0) ?? false
  const [without, setWithout] = useState<string | null>(null)
  const nowWithout =
    open && all.isLoading && hasThings ? words : without === words && open ? without : null
  if (nowWithout !== without) setWithout(nowWithout)
  const members =
    open && hits.data && !(nowWithout === words && hasThings)
      ? membersNamed(words, all.data ?? [], userId)
      : []
  const groups: { heading: string; items: (LinkCandidate | OfferedMember)[] }[] = open
    ? [
        { heading: MEMBERS, items: members.slice(0, PER_KIND) },
        ...KIND_ORDER.map((type) => ({
          heading: KIND_WORDS[type].many,
          items: hits.data?.groups.find((g) => g.type === type)?.items.slice(0, PER_KIND) ?? [],
        })),
      ].filter((g) => g.items.length > 0)
    : []
  const rows = groups.flatMap((g) => g.items)
  const fitting = hits.data?.groups.reduce((n, g) => n + g.total, members.length) ?? 0
  const active = Math.min(pointed, Math.max(rows.length - 1, 0))
  const shown = open && rows.length > 0

  // Where the list opens: the word it is for.
  const caret = useRef<HTMLSpanElement>(null)
  const list = useUnder<HTMLUListElement>(caret, shown, { side: 'left', moved: point })

  /** What the caret is in, read after each change of the text or of the caret. */
  const look = (el: HTMLTextAreaElement) => {
    const next = el.selectionStart === el.selectionEnd ? askedAt(el.value, el.selectionStart) : null
    if (next?.from !== asked?.from || next?.words !== asked?.words) setPointed(0)
    setAsked(next)
    if (next === null || next.from !== dismissed) setDismissed(null)
    if (next) {
      const at = caretPoint(el, next.from)
      setPoint({
        left: el.offsetLeft + at.left,
        top: el.offsetTop + at.top,
        height: at.bottom - at.top,
      })
    }
  }

  const choose = (thing: LinkCandidate | OfferedMember) => {
    if (!asked) return
    const said = `@${thing.title}`
    const caret = area.current?.selectionStart ?? asked.from + asked.words.length + 1
    onMention(
      said,
      thing.type === 'member' ? memberAddress(thing.id) : mentionAddress(thing.type, thing.id),
    )
    onText(`${value.slice(0, asked.from)}${said} ${value.slice(caret)}`)
    caretAfter.current = asked.from + said.length + 1
    setAsked(null)
  }

  useLayoutEffect(() => {
    const el = area.current
    if (caretAfter.current === null || !el) return
    el.setSelectionRange(caretAfter.current, caretAfter.current)
    caretAfter.current = null
  })

  return (
    <div className="relative">
      <textarea
        {...box}
        ref={(el) => {
          area.current = el
          if (typeof ref === 'function') ref(el)
          else if (ref) ref.current = el
        }}
        value={value}
        // Still a text box while the list is up: what is typed is prose, the list a help to it.
        aria-controls={shown ? listId : undefined}
        aria-autocomplete={shown ? 'list' : undefined}
        aria-activedescendant={shown ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          onText(e.target.value)
          look(e.target)
        }}
        onSelect={(e) => look(e.currentTarget)}
        {...composing.bind}
        onKeyDown={(e) => {
          if (shown && !composing.composingNow(e)) {
            const plain = !(e.ctrlKey || e.metaKey || e.altKey)
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setPointed((active + 1) % rows.length)
              return
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setPointed((active - 1 + rows.length) % rows.length)
              return
            }
            if ((e.key === 'Enter' || e.key === 'Tab') && plain && !e.shiftKey) {
              e.preventDefault()
              // Words not yet asked would choose from the last words' list.
              if (words === asked.words && !hits.isPlaceholderData) choose(rows[active]!)
              return
            }
            if (e.key === 'Escape') {
              // The list goes; the editor it sits in stays.
              e.preventDefault()
              e.stopPropagation()
              setDismissed(asked.from)
              return
            }
          }
          onKeyDown?.(e)
        }}
        onBlur={(e) => {
          setAsked(null)
          onBlur?.(e)
        }}
      />
      <span ref={caret} aria-hidden="true" className="pointer-events-none absolute" style={point} />
      {shown && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-label="Mention"
          className={`fixed top-0 left-0 ${LAYER.menu} max-h-(--free) w-72 max-w-full overflow-y-auto rounded-container bg-float py-1 shadow-float`}
        >
          {groups.map((g) => (
            <li key={g.heading} role="presentation">
              <div className="px-3 pt-1.5 pb-0.5 text-meta text-muted">{g.heading}</div>
              <ul role="presentation">
                {g.items.map((thing) => {
                  const i = rows.indexOf(thing)
                  return (
                    <MentionRow
                      key={`${thing.type}:${thing.id}`}
                      id={`${listId}-${i}`}
                      thing={thing}
                      active={i === active}
                      onPoint={() => setPointed(i)}
                      onChoose={() => choose(thing)}
                    />
                  )
                })}
              </ul>
            </li>
          ))}
          <MoreOffers more={fitting - rows.length} />
        </ul>
      )}
    </div>
  )
}

/** Whether `waiting` has been so for `ms`. */
function useLate(waiting: boolean, ms: number): boolean {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setLate(true), ms)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [waiting, ms])
  return waiting && late
}

function MentionRow({
  id,
  thing,
  active,
  onPoint,
  onChoose,
}: {
  id: string
  thing: LinkCandidate | OfferedMember
  active: boolean
  onPoint: () => void
  onChoose: () => void
}) {
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      // `onMouseDown`: the box keeps focus, so the caret is where the words go.
      onMouseDown={(e) => {
        e.preventDefault()
        onChoose()
      }}
      onMouseMove={onPoint}
      className={`flex h-8 cursor-pointer items-center gap-2 px-3 text-ui text-ink ${
        active ? 'bg-select' : ''
      }`}
    >
      {thing.type === 'member' ? <PersonMark person={memberOf(thing)} /> : <ThingMark of={thing} />}
      <span className="truncate">{thing.title}</span>
      {thing.type === 'member' && thing.detail !== undefined && (
        <span className="ml-auto shrink-0 text-muted">{thing.detail}</span>
      )}
    </li>
  )
}

const memberOf = ({ title, avatarId }: OfferedMember) => ({ name: title, avatarId })

/** Each kind's own mark, as search draws it: a person's initials, a project's square. */
function ThingMark({ of: thing }: { of: LinkCandidate }) {
  const { Mark } = useRegistry().relationFor(thing.type)
  const Icon = KIND_ICON[thing.type]
  if (Mark) return <Mark thing={thing} />
  return <Icon size={14} aria-hidden="true" className={`shrink-0 ${KIND_TEXT[thing.type]}`} />
}

/**
 * A stored text's mentions as words in the box and links in what is saved: the box gets `value`,
 * `onText` and `onMention`; `stored` gets the text with each mention its link again.
 */
export function useMentionText(stored: string, onStored: (next: string) => void) {
  const links = useRef(new Map<string, string>())
  const { text, mentions } = mentionsAsWords(stored)
  for (const m of mentions) if (!links.current.has(m.words)) links.current.set(m.words, m.href)
  return {
    value: text,
    onText: (next: string) => onStored(mentionsAsLinks(stored, next, links.current)),
    onMention: (words: string, address: string) => links.current.set(words, address),
  }
}
