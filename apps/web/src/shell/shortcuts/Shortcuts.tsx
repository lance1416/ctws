import { useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { ABOUT, useActions } from '../actions'
import type { Creator } from '../contract'
import { useInspector } from '../layout/inspectorAddress'
import type { Subject } from '../layout/subject'
import { remindersList } from '../reminders/RemindersToday'
import { KIND_WORDS } from '../search/view'
import { lineLinkNow, lineTaskNow } from '../../platform/editor/focused'
import { LINK_KEYS, TASK_KEYS } from '../../platform/editor/noteKeys'
import { usePhone } from '../../platform/ui/phone'
import {
  FlagIcon,
  FORMAT_ICON,
  KeyboardIcon,
  KIND_ICON,
  LinkIcon,
  NewIcon,
  RemindIcon,
  SidePanelIcon,
} from '../../platform/ui/icons'
import { useRegistry } from '../registry'
import { CHORD_TIMEOUT_MS, JUMP_PREFIX, NEW_PREFIX, PIN_LINK_KEY } from './chords'
import { useDocumentKeys } from '../../platform/keyboard/keyTable'
import { SearchDialog } from '../search/SearchDialog'
import { stepInList } from './listRows'
import { ShortcutHelp } from './ShortcutHelp'

/**
 * The document-level keys, and the two overlays they open. The top bar's buttons do the same jobs
 * from the same state, which is the layout's: the `?` overlay holds the switch that turns the keys
 * off, so it cannot be reachable only by a key. `G` and `N` are prefixes: the next key is a
 * jump's or a creator's, and is consumed even when it names none.
 */
export function Shortcuts({
  search,
  setSearch,
  help,
  setHelp,
  about,
  onSidebar,
  onLink,
  onRemind,
  onNew,
  onPinLink,
}: {
  search: boolean
  setSearch: (open: boolean) => void
  help: boolean
  setHelp: (open: boolean) => void
  /** What the page or the inspector is on: what L links and R reminds of. */
  about: Subject | null
  onSidebar: () => void
  onLink: () => void
  onRemind: (thing: Subject) => void
  onNew: (creator: Creator) => void
  /** N L: a link, hung where you are. */
  onPinLink: () => void
}) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const registry = useRegistry()
  // A pending prefix, forgotten after a timeout so a stray `g` does not make a later `t` navigate.
  const pending = useRef<typeof JUMP_PREFIX | typeof NEW_PREFIX | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const forget = () => {
    pending.current = null
    if (timer.current) clearTimeout(timer.current)
  }
  const expect = (prefix: typeof JUMP_PREFIX | typeof NEW_PREFIX) => {
    pending.current = prefix
    timer.current = setTimeout(forget, CHORD_TIMEOUT_MS)
  }

  useDocumentKeys(
    registry.anywhere,
    {
      search: () => setSearch(true),
      help: () => setHelp(true),
      sidebar: onSidebar,
      link: () => {
        if (about) onLink()
      },
      remind: () => {
        if (about) onRemind(about)
      },
      nextRow: (e) => stepInList(e, 1),
      previousRow: (e) => stepInList(e, -1),
      jump: () => expect(JUMP_PREFIX),
      new: () => expect(NEW_PREFIX),
    },
    {
      claim: (e) => {
        const prefix = pending.current
        if (prefix === null) return false
        forget()
        // The key after a prefix is the chord's, named or not: it reaches nothing else.
        e.preventDefault()
        if (prefix === JUMP_PREFIX) {
          const chord = registry.chordFor(e.key)
          if (chord) {
            e.preventDefault()
            const to = chord.resolve({ queryClient: qc })
            if (to) navigate(to)
          }
        } else if (e.key === PIN_LINK_KEY) {
          onPinLink()
        } else {
          const creator = registry.creatorFor(e.key)
          if (creator) {
            e.preventDefault()
            onNew(creator)
          }
        }
        return true
      },
      skipped: forget,
      yields: true,
    },
  )

  const phone = usePhone()
  const { show } = useInspector()
  useActions(() => {
    if (!about) return null
    const kind = ABOUT[about.type]
    const on = `This ${kind}`
    return {
      at: 'page',
      title: `On this ${kind}`,
      actions: [
        {
          id: 'remind',
          label: 'Remind me…',
          icon: RemindIcon,
          on,
          // R replies on a message's page.
          ...(about.type === 'communication' ? {} : { keys: 'R' }),
          run: () => onRemind(about),
        },
        { id: 'link', label: 'Connect…', icon: LinkIcon, on, keys: 'L', run: onLink },
      ],
    }
  })
  useActions(() => {
    const make = lineTaskNow()
    const link = lineLinkNow()
    if (!make && !link) return null
    const on = 'This line'
    return {
      at: 'page',
      title: 'On this line',
      actions: [
        ...(make
          ? [
              {
                id: 'line.task',
                label: 'Make a task',
                icon: KIND_ICON.task,
                on,
                keys: TASK_KEYS,
                run: make,
              },
            ]
          : []),
        ...(link
          ? [{ id: 'line.link', ...link, icon: FORMAT_ICON.link, on, keys: LINK_KEYS }]
          : []),
      ],
    }
  })
  useActions(() => ({
    at: 'anywhere',
    title: 'Anywhere',
    actions: [
      ...registry.creates.map((c) => ({
        id: `new.${c.kind}`,
        label: c.says ?? `New ${KIND_WORDS[c.kind].one.toLocaleLowerCase()}`,
        icon: NewIcon,
        keys: `${NEW_PREFIX.toUpperCase()} ${c.key.toUpperCase()}`,
        run: () => onNew(c),
      })),
      {
        id: 'new.link',
        label: 'New web link',
        icon: NewIcon,
        keys: `${NEW_PREFIX.toUpperCase()} ${PIN_LINK_KEY.toUpperCase()}`,
        run: onPinLink,
      },
      {
        id: 'reminders',
        label: 'Reminders',
        icon: RemindIcon,
        run: () => show({ type: 'list', id: remindersList.name }),
      },
      {
        id: 'late',
        label: 'Late tasks',
        also: 'overdue',
        icon: FlagIcon,
        run: () => navigate('/tasks?due=late'),
      },
      // A phone has neither.
      ...(phone
        ? []
        : [
            {
              id: 'sidebar',
              label: 'Hide or show the left column',
              icon: SidePanelIcon,
              keys: '[',
              run: onSidebar,
            },
            {
              id: 'help',
              label: 'Shortcuts',
              icon: KeyboardIcon,
              keys: '?',
              run: () => setHelp(true),
            },
          ]),
    ],
  }))

  return (
    <>
      {search && <SearchDialog onClose={() => setSearch(false)} />}
      {help && <ShortcutHelp onClose={() => setHelp(false)} />}
    </>
  )
}
