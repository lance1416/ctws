import {
  idFrom,
  MAX_CHANNELS,
  personId,
  type Channel,
  type Direction,
  type MeAs,
  type PartyRole,
  type PersonResponse,
} from '@ctws/contracts'
import { avatarInitials, splitName } from '@ctws/core'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Fragment, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { makeOnce } from '../../../platform/forms/saves'
import { OneLine } from '../../../platform/ui/OneLine'
import { ApiError } from '../../../platform/http/api'
import { refusalText } from '../../../platform/http/retry'
import { useComposing } from '../../../platform/keyboard/composition'
import { NameAndFact } from '../../../platform/ui/NameAndFact'
import { Avatar } from '../../../platform/ui/Avatar'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { field } from '../../../platform/ui/formStyles'
import {
  AddressIcon,
  CloseIcon,
  InfoIcon,
  NewIcon,
  OnePersonIcon,
} from '../../../platform/ui/icons'
import { LAYER } from '../../../platform/ui/layers'
import { useUnder } from '../../../platform/ui/useUnder'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { Modal } from '../../../platform/ui/Modal'
import { MoreOffers } from '../../../platform/ui/MoreOffers'
import { Segmented } from '../../../platform/ui/Segmented'
import { initialsOf, useMe } from '../../../shell/auth'
import { NewWords } from '../../../shell/connections'
import { OrganisationMark, useOrganisations } from '../../organisations'
import { createPerson, patchPerson, usePeople } from '../../people'
import { addressPersonQuery, assignAddress, communicationKeys } from '../api'
import { ROLE_NAME } from '../logic/filters'
import {
  canBeName,
  emailsOf,
  fitsWords,
  formPartyName,
  isFullAddress,
  isRelated,
  newPerson,
  sameParty,
  withParty,
  type FormParty,
  type PartyRow,
} from '../logic/parties'

/** How many matches the list offers while a name is typed. */
const OFFERED = 8

/**
 * Who a message was with, a row for each place they stood: To, with Cc and Bcc once used or asked
 * for, on an email sent; one From, To and Cc, and where you were, on one received; one With row on
 * anything else. Where a person works now comes along, on its own row.
 */
export function PartyRows({
  direction,
  channel,
  parties,
  onChange,
  typed,
  onType,
  meAs,
  onMeAs,
  problem,
  problemAt = null,
  grouped = false,
  caret = false,
  also,
}: {
  direction: Direction
  channel: Channel
  parties: readonly FormParty[]
  onChange: (next: FormParty[]) => void
  /** Each row's words that are nobody's yet: the form's, so sending it reads them too. */
  typed: Partial<Record<PartyRow, string>>
  onType: (row: PartyRow, words: string) => void
  meAs: MeAs
  onMeAs: (meAs: MeAs) => void
  /** What is wrong with them, said under the row it is about. */
  problem: string | null
  /** The row it is about; the first when it is about them all. */
  problemAt?: PartyRow | null
  /** A phone's: the rows in one card, parted by lines, each name on its row's left. */
  grouped?: boolean
  /** The first row takes the caret as the rows are first drawn: nobody is on the message yet. */
  caret?: boolean
  /** A row asked for from outside: drawn though nobody is on it yet. */
  also?: PartyRole
}) {
  const box = useRef<HTMLDivElement>(null)
  // Once: turned round, the rows are drawn anew and the caret stays where it was put.
  useEffect(() => {
    if (caret) box.current?.querySelector('input')?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const problemId = useId()
  const said = useRef<HTMLParagraphElement>(null)
  const look = grouped ? GROUPED : SPACED
  const [asked, setAsked] = useState<ReadonlySet<PartyRole>>(() => new Set(also ? [also] : []))
  const email = channel === 'email'
  const people = usePeople().data ?? []
  const has = (role: PartyRole) => parties.some((p) => p.role === role)
  const shows = (role: PartyRole) => has(role) || asked.has(role) || !!typed[role]
  const rows: { role: PartyRole | null; label: string }[] = !email
    ? [{ role: null, label: 'With' }]
    : direction === 'sent'
      ? [
          { role: 'to', label: 'To' },
          ...(shows('cc') ? [{ role: 'cc' as const, label: 'Cc' }] : []),
          ...(shows('bcc') ? [{ role: 'bcc' as const, label: 'Bcc' }] : []),
        ]
      : [
          { role: 'from', label: 'From' },
          { role: 'to', label: 'To' },
          { role: 'cc', label: 'Cc' },
        ]
  const extras: PartyRole[] = !email
    ? []
    : direction === 'sent'
      ? (['cc', 'bcc'] as const).filter((r) => !shows(r))
      : []
  const wrong = (role: PartyRole | null, i: number) =>
    problem !== null && (problemAt ? problemAt === (role ?? 'with') : i === 0)
  const related = parties.filter((p) => isRelated(p, parties))
  // On an email recorded before there were roles.
  const unplaced = email ? parties.filter((p) => p.role === null && !isRelated(p, parties)) : []
  const add = (p: FormParty) => onChange(withParty(parties, p, people))
  const replace = (was: FormParty, by: FormParty) =>
    onChange(parties.map((p) => (sameParty(p, was) ? by : p)))
  /** One From only: whoever had it is listed without a role again. */
  const place = (p: FormParty, role: PartyRole) =>
    onChange(
      parties.map((o) => {
        if (sameParty(o, p)) return { ...o, role }
        return role === 'from' && o.role === 'from' ? { ...o, role: null } : o
      }),
    )
  const remove = (gone: FormParty) => {
    const left = parties.filter((p) => !sameParty(p, gone))
    // Its organisation goes with the last person who brought it.
    onChange(
      left.filter((p) => !(p.type === 'organisation' && p.role === null) || isRelated(p, left)),
    )
  }
  return (
    <div ref={box} className={look.box}>
      {rows.map(({ role, label }, i) => (
        <Fragment key={label}>
          <div data-party-row={role ?? 'with'} className={look.row}>
            <span className={look.label}>{label}</span>
            <PartyBox
              bare={grouped}
              label={label}
              role={role}
              all={parties}
              typed={typed[role ?? 'with'] ?? ''}
              onType={(words) => onType(role ?? 'with', words)}
              invalid={wrong(role, i)}
              why={problemId}
              said={said}
              problem={problem}
              onAdd={add}
              onReplace={replace}
              onRemove={remove}
              you={email && direction === 'received' && role === meAs}
            />
            {i === 0 && extras.length > 0 && (
              <span className={`flex shrink-0 gap-1 ${grouped ? '' : 'pt-1.5'}`}>
                {extras.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setAsked((was) => new Set([...was, r]))}
                    className={ROLE_BUTTON}
                  >
                    {r === 'cc' ? 'Cc' : 'Bcc'}
                  </button>
                ))}
              </span>
            )}
          </div>
          {parties
            .filter((p) => p.type === 'address' && p.role === role)
            .map((p) => (
              <AddressHint
                grouped={grouped}
                key={formPartyName(p)}
                party={p as Extract<FormParty, { type: 'address' }>}
                onUse={(by) => replace(p, by)}
              />
            ))}
          {wrong(role, i) && (
            <p ref={said} id={problemId} role="alert" className={look.alert}>
              {problem}
            </p>
          )}
        </Fragment>
      ))}
      {unplaced.length > 0 && (
        <div className={look.row}>
          <span className={look.label}>With</span>
          <ul aria-label="With" className="flex min-w-0 flex-1 flex-col gap-1 py-1">
            {unplaced.map((p) => (
              <li
                key={formPartyName(p)}
                className="flex items-center gap-1 text-ui text-ink max-lg:min-h-11"
              >
                {p.type !== 'address' && <ChipMark party={p} />}
                <span
                  className={`mr-auto ml-1 truncate ${p.type === 'address' ? 'font-mono text-meta' : ''}`}
                >
                  {formPartyName(p)}
                </span>
                {ROLES[direction].map((role) => (
                  <button
                    key={role}
                    type="button"
                    aria-label={`${ROLE_NAME[role]}: ${formPartyName(p)}`}
                    onClick={() => place(p, role)}
                    className={ROLE_BUTTON}
                  >
                    {ROLE_NAME[role]}
                  </button>
                ))}
                <button
                  type="button"
                  aria-label={`Remove ${formPartyName(p)}`}
                  onClick={() => remove(p)}
                  className="inline-grid size-6 shrink-0 place-items-center rounded-small text-muted hover:bg-hover hover:text-ink max-lg:tap"
                >
                  <CloseIcon size={12} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {email && direction === 'received' && (
        <div className={look.row}>
          <span className={look.label}>You</span>
          <Segmented
            label="Where you were on it"
            picks
            current={meAs}
            onPick={(id) => onMeAs(id as MeAs)}
            segments={[
              { id: 'to', label: 'To' },
              { id: 'cc', label: 'Cc' },
              { id: 'bcc', label: 'Bcc’d' },
            ]}
          />
        </div>
      )}
      {related.length > 0 && (
        <div className={look.row}>
          <span className={look.label}>Also</span>
          <ul className="flex min-w-0 flex-1 flex-col gap-1">
            {related.map((o) => (
              <li key={formPartyName(o)} className="flex items-center gap-2 text-ui text-ink">
                <OrganisationMark name={formPartyName(o)} />
                <span className="flex min-w-0 flex-col">
                  <span title={formPartyName(o)} className="truncate">
                    {formPartyName(o)}
                  </span>
                  <span className="text-meta text-muted">{throughWhom(o, parties, people)}</span>
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${formPartyName(o)}`}
                  onClick={() => onChange(parties.filter((p) => !sameParty(p, o)))}
                  className="ml-auto inline-grid size-6 place-items-center rounded-small text-muted hover:bg-hover hover:text-ink"
                >
                  <CloseIcon size={12} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** The places on an email of each direction. */
const ROLES: Record<Direction, readonly PartyRole[]> = {
  sent: ['to', 'cc', 'bcc'],
  received: ['from', 'to', 'cc'],
}

const ROLE_BUTTON =
  'h-6 shrink-0 rounded-control px-1.5 text-ui text-task-t hover:bg-hover max-lg:tap'

/** The rows spaced apart, each box framed: the desk. */
const SPACED = {
  box: 'flex flex-col gap-1.5',
  row: 'flex items-start gap-2',
  label: 'w-10 shrink-0 pt-2 text-meta text-muted',
  alert: 'pl-12 text-meta text-stop-t',
}

/** The rows in one card, parted by lines: a phone. */
export const GROUPED = {
  box: 'flex flex-col divide-y divide-line rounded-container border border-line bg-panel',
  row: 'flex min-h-14 items-center gap-3 px-3.5 py-1.5',
  label: 'w-16 shrink-0 text-ui text-muted',
  alert: 'px-3.5 py-2.5 text-meta text-stop-t',
}

/** "Through Sarah Whitfield": who brought an organisation along. */
function throughWhom(o: FormParty, all: readonly FormParty[], people: readonly PersonResponse[]) {
  if (o.type !== 'organisation') return ''
  const by = all.find(
    (p) =>
      p.type === 'person' &&
      people
        .find((x) => x.id === p.id)
        ?.roles.some((r) => r.organisationId === o.id && r.to === null),
  )
  return by ? `Through ${formPartyName(by)}` : 'Related'
}

/** A row's chips and the box to find more in. */
function PartyBox({
  label,
  role,
  all,
  typed,
  onType,
  invalid,
  why,
  said,
  problem,
  onAdd,
  onReplace,
  onRemove,
  you,
  bare = false,
}: {
  label: string
  role: PartyRole | null
  /** No frame of its own: its row in a card is the field. */
  bare?: boolean
  /** I stood on this row of a received email: a "You" chip leads it. */
  you: boolean
  all: readonly FormParty[]
  typed: string
  onType: (words: string) => void
  invalid: boolean
  /** The id of what says why it is invalid. */
  why: string
  /** That line itself, under the row: the list opens below it. */
  said: RefObject<HTMLElement | null>
  /** What is wrong with the rows: said, it moves them. */
  problem: string | null
  onAdd: (p: FormParty) => void
  onReplace: (was: FormParty, by: FormParty) => void
  onRemove: (p: FormParty) => void
}) {
  const peopleKnown = usePeople().data
  const people = peopleKnown ?? []
  const organisationsKnown = useOrganisations().data
  const organisations = organisationsKnown ?? []
  const composing = useComposing()
  const [at, setAt] = useState(0)
  // The list is the box's while it is typed in: left open, it would cover the field under it.
  const [focused, setFocused] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  const listId = useId()
  const here = all.filter((p) => p.role === role && !(role === null && isRelated(p, all)))
  const words = typed.trim()
  type Offer = { party: FormParty; email: string | null; avatar: PersonResponse | null }
  const fitting: Offer[] =
    words === ''
      ? []
      : [
          ...people.flatMap((p): Offer[] => {
            const emails = emailsOf(p)
            if (!fitsWords(words, p.name, emails)) return []
            const email = emails.find((e) => fitsWords(words, e)) ?? emails[0] ?? null
            return [
              {
                party: {
                  type: 'person',
                  id: p.id,
                  name: p.name,
                  role,
                  address: role ? email : null,
                },
                email,
                avatar: p,
              },
            ]
          }),
          ...organisations
            .filter((o) => fitsWords(words, o.name))
            .map((o): Offer => ({
              party: { type: 'organisation', id: o.id, name: o.name, role },
              email: null,
              avatar: null,
            })),
        ].filter((o) => !here.some((h) => sameParty(h, o.party)))
  const offers = fitting.slice(0, OFFERED)
  const asAddress = role !== null && isFullAddress(typed)
  // Not before it is known who there is.
  const asNew = peopleKnown !== undefined && organisationsKnown !== undefined && canBeName(typed)
  const count = offers.length + (asAddress || asNew ? 1 : 0)
  const active = Math.min(at, Math.max(count - 1, 0))
  const choose = (p: FormParty) => {
    onAdd(p)
    onType('')
    setAt(0)
    box.current?.focus()
  }
  const pick = (i: number) =>
    i < offers.length
      ? choose(offers[i]!.party)
      : choose(asAddress ? { type: 'address', address: words, role } : newPerson(words, role, all))
  const row = useRef<HTMLDivElement>(null)
  const listed = focused && count > 0
  const list = useUnder<HTMLUListElement>(row, listed, {
    side: 'left',
    match: true,
    moved: problem,
    ...(invalid ? { past: said } : {}),
  })
  return (
    <div className="min-w-0 flex-1">
      <div
        ref={row}
        // A press in a chip's menu or dialog comes here too, though neither is in it.
        onClick={(e) => {
          if (e.currentTarget.contains(e.target as Node)) box.current?.focus()
        }}
        aria-invalid={invalid || undefined}
        data-field={bare || undefined}
        className={
          bare
            ? `flex min-h-11 flex-wrap items-center gap-1.5 rounded-control ${invalid ? 'ring-1 ring-stop' : ''}`
            : `${field} flex h-auto min-h-9 flex-wrap items-center gap-1.5 py-1 max-lg:h-auto max-lg:min-h-11`
        }
      >
        {you && <YouChip />}
        {here.map((p) => (
          <Chip
            key={formPartyName(p)}
            party={p}
            onRemove={() => onRemove(p)}
            onReplace={(by) => onReplace(p, by)}
          />
        ))}
        <input
          ref={box}
          role="combobox"
          aria-label={label}
          aria-expanded={listed}
          aria-controls={listId}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? why : undefined}
          aria-activedescendant={listed ? `${listId}-${active}` : undefined}
          value={typed}
          onChange={(e) => {
            onType(e.target.value)
            setAt(0)
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          {...composing.bind}
          onKeyDown={(e) => {
            if (composing.composingNow(e)) return
            if (e.key === 'ArrowDown' && count > 0) {
              e.preventDefault()
              setAt((active + 1) % count)
            } else if (e.key === 'ArrowUp' && count > 0) {
              e.preventDefault()
              setAt((active - 1 + count) % count)
            } else if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey) && count > 0) {
              e.preventDefault()
              pick(active)
            } else if (e.key === 'Backspace' && typed === '' && here.length > 0) {
              onRemove(here.at(-1)!)
            } else if (e.key === 'Escape' && typed !== '') {
              e.preventDefault()
              onType('')
            }
          }}
          placeholder={here.length === 0 ? 'Add people' : ''}
          data-bare
          // Beside a chip it takes what is left of the line, and a line of its own once typed in.
          className={`${here.length > 0 && typed === '' ? 'min-w-6' : 'min-w-24'} flex-1 bg-transparent text-ui text-ink placeholder:text-muted`}
        />
      </div>
      {listed && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-label={`${label}: matches`}
          className={`fixed top-0 left-0 ${LAYER.menu} max-h-(--free) min-w-80 overflow-y-auto rounded-container bg-float py-1 shadow-float`}
        >
          {offers.map((o, i) => (
            <li
              key={formPartyName(o.party)}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(i)}
              onMouseMove={() => setAt(i)}
              className={`flex min-h-9 cursor-pointer items-center gap-2.5 px-3 text-ui text-ink max-lg:min-h-11 ${i === active ? 'bg-select' : ''}`}
            >
              {o.avatar ? (
                <Avatar photo={o.avatar.avatarId} initials={avatarInitials(o.avatar)} />
              ) : (
                <OrganisationMark name={formPartyName(o.party)} />
              )}
              <NameAndFact
                className="flex-1"
                name={<OneLine>{formPartyName(o.party)}</OneLine>}
                fact={o.email && <OneLine className="font-mono">{o.email}</OneLine>}
              />
            </li>
          ))}
          <MoreOffers more={fitting.length - offers.length} />
          {asAddress && (
            <li
              id={`${listId}-${offers.length}`}
              role="option"
              aria-selected={active === offers.length}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(offers.length)}
              onMouseMove={() => setAt(offers.length)}
              className={`flex min-h-9 cursor-pointer items-center gap-2.5 border-t border-line px-3 text-ui text-ink max-lg:min-h-11 ${
                active === offers.length ? 'bg-select' : ''
              }`}
            >
              <span className="inline-grid size-6 place-items-center rounded-full border border-dashed border-line-strong text-muted">
                <AddressIcon size={12} aria-hidden="true" />
              </span>
              <span>Use as an address</span>
              <span className="ml-auto truncate font-mono text-meta text-muted">
                {typed.trim()}
              </span>
            </li>
          )}
          {asNew && (
            <li
              id={`${listId}-${offers.length}`}
              role="option"
              aria-selected={active === offers.length}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(offers.length)}
              onMouseMove={() => setAt(offers.length)}
              className={`flex min-h-9 cursor-pointer items-center gap-2.5 px-3 text-ui text-ink max-lg:min-h-11 ${
                offers.length > 0 ? 'border-t border-line' : ''
              } ${active === offers.length ? 'bg-select' : ''}`}
            >
              <NewWords type="person" words={words} />
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

/** The longest leaves the box its narrowest beside it, so one name is one line. */
const CHIP =
  'inline-flex h-6 max-w-[calc(100%-1.875rem)] min-w-0 items-center gap-1 rounded-control pr-1 pl-1.5 text-meta'

/** Me, on the row of a received email I stood on. */
function YouChip() {
  const me = useMe().data
  return (
    <span className={`${CHIP} rounded-full border border-line pr-2 pl-0.5 font-medium text-ink`}>
      <span className="flex scale-[0.84]">
        <Avatar initials={me ? initialsOf(me) : null} photo={me?.avatarId ?? null} />
      </span>
      You
    </span>
  )
}

/** A chip's mark: the person's initials or photo, the organisation's square. */
function ChipMark({ party }: { party: Exclude<FormParty, { type: 'address' }> }) {
  const person = usePeople().data?.find((p) => p.id === party.id)
  if (party.type === 'organisation') return <OrganisationMark name={party.name} />
  return (
    <Avatar
      photo={person?.avatarId ?? null}
      initials={
        person ? avatarInitials(person) : party.isNew ? avatarInitials(splitName(party.name)) : null
      }
    />
  )
}

/** One on a row: a person or organisation by name; an address, mono and dashed, with its menu. */
function Chip({
  party,
  onRemove,
  onReplace,
}: {
  party: FormParty
  onRemove: () => void
  onReplace: (by: FormParty) => void
}) {
  const known = useQuery({
    ...addressPersonQuery(party.type === 'address' ? party.address : ''),
    enabled: party.type === 'address',
  }).data
  const [asking, setAsking] = useState<'make' | 'add' | null>(null)
  const [full, setFull] = useState<string | null>(null)
  const name = formPartyName(party)
  const x = (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onRemove()
      }}
      aria-label={`Remove ${name}`}
      className="inline-grid size-4.5 place-items-center rounded-small hover:bg-hover"
    >
      <CloseIcon size={12} aria-hidden="true" />
    </button>
  )
  if (party.type !== 'address')
    return (
      <span
        title={party.deleted && 'Deleted'}
        className={`${CHIP} rounded-full border border-line pl-0.5 font-medium ${party.deleted ? 'text-muted' : 'text-ink'}`}
      >
        <span className="flex scale-[0.84]">
          <ChipMark party={party} />
        </span>
        <OneLine>{name}</OneLine>
        {x}
      </span>
    )
  return (
    <>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            className={`${CHIP} border border-dashed font-mono text-ink ${known ? 'border-warn' : 'border-line-strong'}`}
          >
            <OneLine>{name}</OneLine>
            <span
              role="button"
              tabIndex={-1}
              aria-label={`Remove ${name}`}
              onPointerDown={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onRemove()
              }}
              className="inline-grid size-4.5 place-items-center rounded-small hover:bg-hover"
            >
              <CloseIcon size={12} aria-hidden="true" />
            </span>
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <MenuContent align="start" sideOffset={4} className={`${MENU_SURFACE} w-56`}>
            <DropdownMenu.Item onSelect={() => setAsking('make')} className={MENU_ITEM}>
              <NewIcon size={14} aria-hidden="true" />
              Make a person…
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => setAsking('add')} className={MENU_ITEM}>
              <OnePersonIcon size={14} aria-hidden="true" />
              Add to a person…
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-line" />
            <DropdownMenu.Item onSelect={onRemove} className={MENU_ITEM}>
              <CloseIcon size={14} aria-hidden="true" />
              Remove
            </DropdownMenu.Item>
          </MenuContent>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {full && (
        <span role="alert" className="text-meta text-stop-t">
          {full} already has {MAX_CHANNELS} ways to be reached. Remove one of theirs to add this
          address.
        </span>
      )}
      {asking && (
        <AddressToPerson
          address={party.address}
          make={asking === 'make'}
          onClose={() => setAsking(null)}
          onFull={(personName) => {
            setAsking(null)
            setFull(personName)
          }}
          onDone={(id, personName) => {
            setAsking(null)
            onReplace({
              type: 'person',
              id,
              name: personName,
              role: party.role,
              address: party.address,
            })
          }}
        />
      )}
    </>
  )
}

/** "j.okoro@acme.com is James Okoro's email." with "Use James Okoro". */
function AddressHint({
  party,
  onUse,
  grouped,
}: {
  party: Extract<FormParty, { type: 'address' }>
  onUse: (by: FormParty) => void
  grouped: boolean
}) {
  const known = useQuery(addressPersonQuery(party.address)).data
  if (!known) return null
  return (
    <p
      className={`flex items-start gap-2 bg-band px-3 py-2 text-ui text-ink ${
        grouped ? 'px-3.5' : 'ml-12 rounded-control border border-line'
      }`}
    >
      <InfoIcon size={14} aria-hidden="true" className="mt-0.75 shrink-0 text-muted" />
      <span className="min-w-0 flex-1 wrap-anywhere">
        {party.address} is {known.name}’s email.
      </span>
      <button
        type="button"
        onClick={() =>
          onUse({
            type: 'person',
            id: known.id,
            name: known.name,
            role: party.role,
            address: party.address,
          })
        }
        className={`${BUTTON.small} shrink-0`}
      >
        Use {known.name}
      </button>
    </p>
  )
}

/**
 * Make a person of an address, or give it to one: every message with it is theirs from then on.
 */
function AddressToPerson({
  address,
  make,
  onClose,
  onFull,
  onDone,
}: {
  address: string
  make: boolean
  onClose: () => void
  /** The person has every way to be reached they may have: said at the chip, not here. */
  onFull: (name: string) => void
  onDone: (id: PersonResponse['id'], name: string) => void
}) {
  const people = usePeople().data ?? []
  const [typed, setTyped] = useState(make ? (address.split('@')[0] ?? '') : '')
  const [makeOnlyOnce] = useState(() => makeOnce({ ids: {} }))
  const save = useMutation({
    mutationFn: async (to: { id: PersonResponse['id']; name: string } | { name: string }) => {
      const person =
        'id' in to
          ? to
          : await makeOnlyOnce(
              'person',
              (id) =>
                createPerson({
                  id: idFrom(personId, id),
                  name: to.name,
                  channels: [{ kind: 'email', value: address }],
                }),
              (there) => patchPerson(there.id, { name: to.name }),
            )
      await assignAddress(address, person.id)
      return { id: person.id, name: 'id' in to ? to.name : (person as PersonResponse).name }
    },
    meta: {
      changes: ['communication', 'person'],
      awaits: [communicationKeys.all],
      ownsError: true,
    },
    onSuccess: ({ id, name }) => onDone(id, name),
    onError: (error, to) => {
      if (error instanceof ApiError && error.status === 422 && 'id' in to) onFull(to.name)
    },
  })
  const words = typed.trim().toLocaleLowerCase()
  const fitting = make
    ? []
    : people.filter((p) => words !== '' && p.name.toLocaleLowerCase().includes(words))
  const found = fitting.slice(0, OFFERED)
  return (
    <Modal title={make ? 'Make a person' : 'Add to a person'} onClose={onClose} narrow>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          // Its own form: the message's form around it in the tree is not sent with it.
          e.stopPropagation()
          if (make && typed.trim()) save.mutate({ name: typed.trim() })
          else if (found[0]) save.mutate({ id: found[0].id, name: found[0].name })
        }}
        className="flex flex-col gap-3 px-5 pt-4 pb-4"
      >
        <p className="text-ui text-muted">
          Every message with <span className="font-mono wrap-anywhere text-ink">{address}</span>{' '}
          becomes theirs.
        </p>
        <input
          autoFocus
          aria-label={make ? 'Name' : 'Find a person'}
          data-finds={!make || undefined}
          placeholder={make ? 'Name' : 'Find a person'}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className={field}
        />
        {!make && (
          <ul className="flex flex-col">
            {found.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => save.mutate({ id: p.id, name: p.name })}
                  className="flex min-h-9 w-full items-center gap-2.5 rounded-control px-2 text-left text-ui text-ink hover:bg-hover"
                >
                  <Avatar photo={p.avatarId} initials={avatarInitials(p)} />
                  <span className="truncate">{p.name}</span>
                </button>
              </li>
            ))}
            <MoreOffers more={fitting.length - found.length} />
          </ul>
        )}
        {save.isError && (
          <p role="alert" className="text-meta text-stop-t">
            {refusalText(save.error) ?? 'Couldn’t save it. Try again.'}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={BUTTON.quiet}>
            Cancel
          </button>
          {make && (
            <button
              type="submit"
              disabled={save.isPending || !typed.trim()}
              className={BUTTON.primary}
            >
              Make a person
            </button>
          )}
        </div>
      </form>
    </Modal>
  )
}
