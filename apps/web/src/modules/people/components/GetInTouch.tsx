import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useQuery } from '@tanstack/react-query'
import { useContext, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { useSaveGate } from '../../../platform/http/online'
import { Avatar } from '../../../platform/ui/Avatar'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { GATED, ICON_BUTTON, SWIPE } from '../../../platform/ui/buttonStyles'
import { KeepInTouchIcon, KIND_ICON, MoreIcon, PLACE_ICON } from '../../../platform/ui/icons'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { usePhone } from '../../../platform/ui/phone'
import { PhoneSection } from '../../../platform/ui/PhoneSection'
import { SwipeRow } from '../../../platform/ui/SwipeRow'
import { useAccountToday } from '../../../shell/auth'
import type { InspectorList } from '../../../shell/contract'
import { NewContext } from '../../../shell/creates'
import {
  AllInInspector,
  AmongContext,
  ListHead,
  OpensBeside,
  useCloseInspector,
  useInspectorGo,
} from '../../../shell/inspector'
import { useRegistry } from '../../../shell/registry'
import { useSaysEmpty } from '../../../shell/rows'
import { getInTouchQuery, type GetInTouch } from '../api'
import { useLater } from '../hooks/useLater'
import { PEOPLE_ID } from '../logic/id'
import { EVERY, lastWords } from '../logic/rhythm'
import { DueTag } from './DueTag'
import { LaterButton, LaterSheet, ROW_BUTTON } from './LaterDays'

const BADGE = { icon: KeepInTouchIcon, tint: 'bg-person-bg text-person-t' }
const TITLE = 'Get in touch'
const WHAT = 'people to get in touch with'

/** Today's Get in touch names its full list by this. */
const LIST = 'today-get-in-touch'

/** A block's rows before its "All N". */
const SHOWN = 5

/** A block's "All N", a row at its foot. */
const ALL_ROW =
  'flex h-9 max-lg:h-11 w-full items-center border-t border-line px-4 text-ui text-muted hover:bg-hover hover:text-ink'

type RowOf = { person: GetInTouch; today: string }

/**
 * Get in touch on Today, after Reminders: whoever has gone longer without a word than you want,
 * the longest first, each with the last time and how often. Later puts one off, this once; a
 * message logged takes them off.
 */
export function GetInTouchToday({ today }: { today: string }) {
  const due = useQuery(getInTouchQuery(today))
  const rows = due.data ?? []
  const none = due.data !== undefined && rows.length === 0
  useSaysEmpty(none)
  if (isUnread(due))
    return (
      <Block badge={BADGE} title={TITLE}>
        <BlockFailed what={WHAT} onRetry={() => void due.refetch()} />
      </Block>
    )
  if (due.isPending)
    return (
      <Block badge={BADGE} title={TITLE}>
        <SkeletonRows rows={2} />
      </Block>
    )
  if (none) return null
  return (
    <Block badge={BADGE} title={TITLE} count={rows.length}>
      <AmongContext.Provider
        value={rows.slice(0, SHOWN).map((r) => ({ type: 'person', id: r.personId }))}
      >
        <ul aria-label={TITLE} className="flex flex-col">
          {rows.slice(0, SHOWN).map((r) => (
            <DeskRow key={r.personId} person={r} today={today} />
          ))}
        </ul>
      </AmongContext.Provider>
      {rows.length > SHOWN && (
        <AllInInspector list={LIST} count={rows.length} className={ALL_ROW} />
      )}
    </Block>
  )
}

/** The whole of Get in touch, in the inspector beside Today. */
function GetInTouchList() {
  const today = useAccountToday()
  const due = useQuery(getInTouchQuery(today))
  const rows = due.data ?? []
  const Row = usePhone() ? PhoneRow : DeskRow
  return (
    <>
      <ListHead badge={BADGE} title={TITLE} count={due.data?.length} />
      {isUnread(due) && <BlockFailed what={WHAT} onRetry={() => void due.refetch()} />}
      <AmongContext.Provider value={rows.map((r) => ({ type: 'person', id: r.personId }))}>
        <ul aria-label={TITLE} className="flex flex-col">
          {rows.map((r) => (
            <Row key={r.personId} person={r} today={today} />
          ))}
        </ul>
      </AmongContext.Provider>
    </>
  )
}

export const getInTouchList: InspectorList = {
  name: LIST,
  label: 'Today',
  icon: KeepInTouchIcon,
  Body: GetInTouchList,
}

/** A phone's Today: the same people, drawn only when someone is due, or when that is not known. */
export function GetInTouchPhone({ today }: { today: string }) {
  const due = useQuery(getInTouchQuery(today))
  const rows = due.data ?? []
  useSaysEmpty(due.data !== undefined && rows.length === 0)
  const icon = <KeepInTouchIcon size={14} className="text-person" />
  if (isUnread(due))
    return (
      <PhoneSection icon={icon} title={TITLE}>
        <li>
          <BlockFailed what={WHAT} onRetry={() => void due.refetch()} />
        </li>
      </PhoneSection>
    )
  if (rows.length === 0) return null
  return (
    <PhoneSection
      icon={icon}
      title={TITLE}
      count={rows.length}
      foot={
        rows.length > SHOWN && (
          <AllInInspector list={LIST} count={rows.length} className={ALL_ROW} />
        )
      }
    >
      {rows.slice(0, SHOWN).map((r) => (
        <PhoneRow key={r.personId} person={r} today={today} />
      ))}
    </PhoneSection>
  )
}

/** Log a message with someone, when Communication is here; null when it is not. */
function useLogWith({ personId: id, name }: GetInTouch) {
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'communication')
  if (!creator) return null
  return () => openNew(creator, { opens: false, about: { type: 'person', id, title: name } })
}

function DeskRow({ person, today }: RowOf) {
  const row = useRef<HTMLLIElement>(null)
  const [picking, setPicking] = useState(false)
  const later = useLater(today)
  const log = useLogWith(person)
  const { personId: id, name } = person
  return (
    <li
      ref={row}
      data-get-in-touch={id}
      // The row its days are open under stays marked.
      className={`flex flex-col gap-2 border-b border-line px-3 py-2.5 last:border-b-0 hover:bg-hover ${picking ? 'bg-hover' : ''}`}
    >
      <OpensBeside
        thing={{ type: 'person', id }}
        to={`/${PEOPLE_ID}/${id}`}
        className="flex min-w-0 items-center gap-2.5"
      >
        <Avatar photo={person.avatarId} initials={person.initials} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span title={name} className="truncate text-ui text-ink">
            {name}
          </span>
          <span className="flex flex-wrap gap-x-3 text-meta text-muted">
            <span>{lastWords(person.lastInTouch, today)}</span>
            <span>{EVERY[person.every]}</span>
          </span>
        </span>
        <DueTag on={person.dueOn} today={today} />
      </OpensBeside>
      <div className="flex justify-end gap-2">
        <LaterButton
          name={name}
          today={today}
          row={row}
          open={picking}
          setOpen={setPicking}
          onPick={(day) => {
            setPicking(false)
            later(person, day)
          }}
        />
        {log && (
          <button
            type="button"
            onClick={log}
            aria-label={`Log a message with ${name}`}
            className={ROW_BUTTON}
          >
            <KIND_ICON.communication size={14} aria-hidden="true" />
            Log a message
          </button>
        )}
      </div>
    </li>
  )
}

function PhoneRow({ person, today }: RowOf) {
  const row = useRef<HTMLLIElement>(null)
  const [picking, setPicking] = useState(false)
  const later = useLater(today)
  const save = useSaveGate()
  const inInspector = useInspectorGo() !== null
  const closeInspector = useCloseInspector()
  const logWith = useLogWith(person)
  const log =
    logWith &&
    (() => {
      // The form is the page's: the sheet with the whole list would lie over it.
      if (inInspector) closeInspector()
      logWith()
    })
  const pick = save.gate(() => setPicking(true))
  const { personId: id, name } = person
  const Log = KIND_ICON.communication
  return (
    <li ref={row} data-get-in-touch={id}>
      <SwipeRow
        actions={[
          <button
            key="later"
            type="button"
            onClick={pick}
            {...save.props}
            aria-label={`Later: another day for ${name}`}
            className={`${SWIPE.later} ${GATED}`}
          >
            <PLACE_ICON.calendar size={16} aria-hidden="true" />
            Later
          </button>,
          log && (
            <button
              key="log"
              type="button"
              onClick={log}
              aria-label={`Log a message with ${name}`}
              className={SWIPE.pick}
            >
              <Log size={16} aria-hidden="true" />
              Log
            </button>
          ),
        ]}
      >
        <div className="flex min-h-15 items-center gap-1 pr-1 pl-3.5">
          <Link
            to={`/${PEOPLE_ID}/${id}`}
            // The browser's own drag of a link would take the swipe.
            draggable={false}
            className="flex min-w-0 flex-1 items-center gap-3 py-2"
          >
            <Avatar photo={person.avatarId} initials={person.initials} size={32} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-row text-ink">{name}</span>
              <span className="truncate text-row-sub text-muted">
                {lastWords(person.lastInTouch, today)}
              </span>
            </span>
            <DueTag on={person.dueOn} today={today} />
          </Link>
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger aria-label={`More for ${name}`} className={ICON_BUTTON}>
              <MoreIcon size={16} aria-hidden="true" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <MenuContent align="end" sideOffset={4} className={MENU_SURFACE}>
                <DropdownMenu.Item
                  onSelect={pick}
                  disabled={!save.online}
                  {...save.props}
                  className={`${MENU_ITEM} ${GATED}`}
                >
                  <PLACE_ICON.calendar size={14} aria-hidden="true" className="text-muted" />
                  Later…
                </DropdownMenu.Item>
                {log && (
                  <DropdownMenu.Item onSelect={log} className={MENU_ITEM}>
                    <Log size={14} aria-hidden="true" className="text-muted" />
                    Log a message
                  </DropdownMenu.Item>
                )}
              </MenuContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </SwipeRow>
      {picking && (
        <LaterSheet
          name={name}
          today={today}
          row={row}
          onClose={() => setPicking(false)}
          onPick={(day) => {
            setPicking(false)
            later(person, day)
          }}
        />
      )}
    </li>
  )
}
