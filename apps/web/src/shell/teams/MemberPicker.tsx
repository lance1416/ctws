import type { UserId, Who, WorkspaceId } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useEffect, useRef } from 'react'
import { isUnread } from '../../platform/http/gone'
import { useFormSpace } from '../../platform/http/formSpace'
import { SkeletonRows } from '../../platform/ui/Block'
import { boxed } from '../../platform/ui/formStyles'
import { AlertIcon, EditIcon, ExpandIcon, OnePersonIcon, RetryIcon } from '../../platform/ui/icons'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'
import { MenuTick } from '../../platform/ui/MenuTick'
import { useMe } from '../auth'
import { meFirst, useMembers } from './api'
import { NO_PERSON, personName, usePersonShort } from './person'
import { PersonMark } from './PersonMark'

/** The radio value of nobody: a radio's value is a string. */
const NOBODY = 'nobody'

/** How the button looks: a field of a panel, a cell of a row, a box of a form, or an act on several. */
const LOOK = {
  field:
    '-mx-1.5 flex h-8 min-w-0 items-center gap-1.5 rounded-control px-1.5 text-ui text-ink hover:bg-hover max-lg:tap',
  row: '-mx-1 inline-flex h-5 max-w-full min-w-0 items-center gap-1.5 rounded-control px-1 text-meta whitespace-nowrap text-ink hover:shadow-[inset_0_0_0_1px_var(--color-line-strong)] data-[state=open]:shadow-[inset_0_0_0_1px_var(--color-line-strong)]',
  box: `${boxed} flex h-8 w-55 items-center gap-2 max-lg:text-prose`,
  act: '-mx-1.5 flex h-8 min-w-0 items-center gap-2 rounded-control px-1.5 text-ui text-ink hover:bg-hover disabled:opacity-50 max-lg:tap',
  /** Among the chips of Capture, whose look is around it. */
  chip: 'inline-flex h-6.5 min-w-0 items-center gap-1.5 rounded-control px-2 text-meta font-medium whitespace-nowrap max-lg:h-11 max-lg:text-ui',
  /** Nothing to see: its list opens under the button that is there. */
  hidden: 'pointer-events-none absolute inset-0 opacity-0',
} as const

/**
 * One member of the team of this page, or of the one a form goes to, or nobody. Picking who it is already reports nothing.
 * In a private workspace there is none to pick.
 */
export function MemberPicker({
  value,
  onPick,
  look = 'field',
  of,
  placeholder,
  disabled = false,
  startOpen = false,
  onClose,
}: {
  /** Undefined where there is no one answer yet: for several things at once. */
  value: Who | null | undefined
  onPick: (person: Who | null) => void
  look?: keyof typeof LOOK
  /** Whose person it is, in a list of them: the name says so. */
  of?: string
  /** Said while there is no answer. */
  placeholder?: string
  disabled?: boolean
  /** Asked for already: its list is open as it comes. */
  startOpen?: boolean
  onClose?: () => void
}) {
  const me = useMe().data?.id
  const short = usePersonShort()
  const team = useFormSpace()
  if (!team) return null
  const isRow = look === 'row'
  const said = value === undefined ? (placeholder ?? '') : personName(value, me)
  return (
    // Not modal: in a dialog a modal list takes every press for the dialog's scrim.
    <DropdownMenu.Root
      modal={false}
      defaultOpen={startOpen}
      onOpenChange={(open) => {
        if (!open) onClose?.()
      }}
    >
      <DropdownMenu.Trigger
        disabled={disabled}
        aria-label={`Person${of ? ` of “${of}”` : ''}: ${said}`}
        {...(isRow && { tabIndex: -1, title: value ? value.name : 'Change person' })}
        {...(look === 'hidden' && { tabIndex: -1 })}
        onPointerDown={(e) => {
          // Shift with a press is the row's, which it picks.
          if (isRow && e.shiftKey) e.preventDefault()
        }}
        // Who has none leaves the room beside it: one press from there takes the task.
        className={`${LOOK[look]} ${look === 'field' && value ? 'flex-1' : ''}`}
      >
        {look !== 'hidden' && (
          <>
            {look === 'chip' && !value ? (
              <OnePersonIcon size={12} aria-hidden="true" className="shrink-0" />
            ) : (
              value !== undefined && <PersonMark person={value} />
            )}
            <span
              className={`min-w-0 truncate ${value || look === 'box' || look === 'chip' ? '' : 'text-muted'} ${look === 'box' ? 'flex-1 text-left' : ''}`}
            >
              {look === 'chip' && !value
                ? 'Person'
                : isRow && value !== undefined
                  ? short(value)
                  : said}
            </span>
            {look === 'field' && value && (
              <EditIcon size={14} aria-hidden="true" className="ml-auto shrink-0 text-muted" />
            )}
            {(look === 'box' || look === 'act') && (
              <ExpandIcon size={12} aria-hidden="true" className="shrink-0 text-muted" />
            )}
          </>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent
          align="start"
          sideOffset={4}
          className={`${MENU_SURFACE} w-58 max-lg:w-75`}
          // Drawn elsewhere, its clicks still reach the row it belongs to, which would open.
          onClick={(e) => e.stopPropagation()}
        >
          <Members team={team} me={me} value={value} onPick={onPick} />
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function Members({
  team,
  me,
  value,
  onPick,
}: {
  team: WorkspaceId
  me: UserId | undefined
  value: Who | null | undefined
  onPick: (person: Who | null) => void
}) {
  const members = useMembers(team)
  const isFailed = isUnread(members)
  /** The menu, from the press on "Try again" until that row is gone. */
  const menu = useRef<HTMLElement>(null)
  useEffect(() => {
    if (isFailed) return
    // The row had the focus, and without it the keys would do nothing in the menu.
    menu.current?.focus()
    menu.current = null
  }, [isFailed])
  if (isFailed)
    return (
      <>
        <p role="alert" className="flex items-start gap-2 px-2 py-1.5 text-ui text-stop-t">
          <AlertIcon size={14} aria-hidden="true" className="mt-0.75 shrink-0" />
          Couldn’t load the members.
        </p>
        {/* A row of the menu, as its arrow keys go from row to row only. */}
        <DropdownMenu.Item
          className={MENU_ITEM}
          onSelect={(e) => {
            e.preventDefault()
            menu.current = (e.target as Element).closest<HTMLElement>('[role=menu]')
            void members.refetch()
          }}
        >
          <RetryIcon size={14} aria-hidden="true" className="text-muted" />
          Try again
        </DropdownMenu.Item>
      </>
    )
  if (!members.data) return <SkeletonRows rows={3} />
  const current = value === undefined ? '' : (value?.id ?? NOBODY)
  const row = (person: Who | null) => {
    const id = person?.id ?? NOBODY
    return (
      <DropdownMenu.RadioItem
        key={id}
        value={id}
        onSelect={() => {
          if (id === current) return
          onPick(person && { id: person.id, name: person.name, avatarId: person.avatarId })
        }}
        className={`${MENU_ITEM} h-9 gap-2.5 max-lg:text-prose data-[state=checked]:bg-select`}
      >
        <PersonMark person={person} size={24} />
        <span title={person?.name} className="min-w-0 truncate">
          {person?.name ?? NO_PERSON}
        </span>
        {person && person.id === me && (
          <span className={`shrink-0 text-meta text-muted ${id === current ? '' : 'ml-auto'}`}>
            You
          </span>
        )}
        {/* The radio says it is checked. */}
        {id === current && (
          <span aria-hidden="true" className="contents">
            <MenuTick />
          </span>
        )}
      </DropdownMenu.RadioItem>
    )
  }
  return (
    <DropdownMenu.RadioGroup value={current}>
      {meFirst(members.data, me).map(row)}
      <DropdownMenu.Separator className="my-1 h-px bg-line" />
      {row(null)}
    </DropdownMenu.RadioGroup>
  )
}
