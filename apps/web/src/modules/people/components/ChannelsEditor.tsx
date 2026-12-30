import {
  channelProblem,
  type ChannelKind,
  type PersonChannel,
  type PersonId,
} from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useId, useMemo, useState } from 'react'
import { boxed, label } from '../../../platform/ui/formStyles'
import { AlertIcon, CloseIcon, ExpandIcon, NewIcon, REACH_ICON } from '../../../platform/ui/icons'
import { MenuTick } from '../../../platform/ui/MenuTick'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { useTimeZone } from '../../../shell/auth'
import { byKind, KIND_CHOICES, KIND_LABEL, VALUE_LABEL } from '../logic/channels'
import type { ChannelRow } from '../logic/channelRows'
import { usePeople } from '../hooks/usePeople'
import { usePhone } from '../hooks/usePhone'
import { CountryPick } from './CountryPick'

const written = (c: ChannelRow) => c.value.trim() !== ''

/** The contract's words for what is wrong with an address, as a sentence. */
const sentence = (s: string) => `${s[0]!.toUpperCase()}${s.slice(1)}.`

/**
 * A form's channel rows: a phone as its country and the number that country writes, saved as
 * E.164, and each row judged only once it has been left. The form holds them (`held`).
 */
export function useChannelRows(
  held: ChannelRow[],
  setRows: (change: (rows: ChannelRow[]) => ChannelRow[]) => void,
  /** Whose rows they are: their own numbers are not other people's. */
  person: PersonId | null = null,
) {
  const phone = usePhone()
  const zone = useTimeZone()
  const people = usePeople().data
  const { used, start } = useMemo(() => {
    const others = (people ?? []).filter((p) => p.id !== person).flatMap((p) => p.channels)
    const used =
      phone?.countriesUsed(others.filter((c) => c.kind === 'phone').map((c) => c.value)) ?? []
    return { used, start: phone?.startCountry(used, zone, phone.browserLocales()) ?? '' }
  }, [phone, zone, people, person])

  // Once the phone module is here, a row it has not seen is shown in its two boxes. An edit keeps
  // the settled row.
  const settled = (row: ChannelRow): ChannelRow => {
    if (!phone || row.kind !== 'phone' || row.country !== undefined) return row
    return { ...row, country: start, ...phone.withCode(row.value) }
  }
  const rows = held.map(settled)
  const save = (list: ChannelRow[]): PersonChannel[] =>
    byKind(list.map(settled))
      .filter(written)
      .map((c) => ({
        kind: c.kind,
        value: phone && c.country ? phone.toE164(c.value, c.country) : c.value.trim(),
        label: c.label?.trim() || null,
      }))
  const problemOf = (c: ChannelRow): string | null => {
    // An empty row is not a problem: adding one and changing your mind must not block Save.
    if (!written(c)) return null
    if (phone && c.kind === 'phone')
      return c.country ? phone.phoneProblem(c.value, c.country) : 'Choose a country.'
    const problem = channelProblem(c.kind, c.value)
    return problem && sentence(problem)
  }
  const edit = (at: number, change: (row: ChannelRow) => ChannelRow) =>
    setRows((all) => all.map((row, i) => (i === at ? change(settled(row)) : row)))

  return {
    rows,
    /** The countries of other people's numbers, the most used first. */
    used,
    /** What is wrong with each row, left or not; null for nothing. */
    problems: rows.map(problemOf),
    setKind: (at: number, kind: ChannelKind) =>
      edit(at, ({ label, value }) => settled({ kind, label: label ?? null, value })),
    // Typing again takes the warning away: a fix should show at once.
    type: (at: number, now: string) =>
      edit(at, (row) => ({
        ...row,
        ...(phone && row.country !== undefined
          ? phone.retype(row.value, now, row.country)
          : { value: now }),
        touched: false,
      })),
    setCountry: (at: number, country: string) =>
      edit(at, (row) => ({
        ...row,
        country,
        value: phone?.formatPhone(row.value, country) ?? row.value,
      })),
    leave: (at: number) =>
      edit(at, (row) => ({
        ...row,
        // A whole number is written as its country writes it, its first 0 with it.
        ...(phone && row.country && written(row) && problemOf(row) === null
          ? phone.withCode(phone.toE164(row.value, row.country))
          : {}),
        ...(row.country ? { country: row.country } : {}),
        touched: true,
      })),
    /** "Personal", "WeChat": said beside the value on their page. */
    setLabel: (at: number, label: string) => edit(at, (row) => ({ ...row, label })),
    add: () => setRows((all) => [...all, { kind: 'email', value: '', label: null }]),
    remove: (at: number) => setRows((all) => all.filter((_, i) => i !== at)),
    /**
     * The rows worth saving, in kind order, phones as E.164. Two lists are compared read this way,
     * so a stored number in an older spelling is not a change once the phone module has normalised
     * it.
     */
    save,
  }
}

/** Where a row's box is, for what the form says of it. */
export const channelBox = (id: string, at: number) => `${id}-${at}`

/**
 * The ways to reach someone: each row its kind, the value (a phone's country in a box of its own)
 * and a label, every box under its name; "Add a way to reach them" adds a row, as Another name and Another role
 * do. On a phone each stands on a line of its own.
 */
export function ChannelsEditor({
  id,
  channels,
  asked,
}: {
  /** Its boxes' ids are made from this (`channelBox`). */
  id: string
  channels: ReturnType<typeof useChannelRows>
  /** Create or Save was pressed: every row says what is wrong with it, left or not. */
  asked: boolean
}) {
  // The row Add a way to reach them just added: its box takes the typing.
  const [added, setAdded] = useState<number | null>(null)
  const ids = useId()
  return (
    <>
      <ul className="@container/ways flex flex-col gap-3 max-lg:gap-5">
        {channels.rows.map((c, i) => {
          const box = channelBox(id, i)
          const why = asked || c.touched ? channels.problems[i] : null
          return (
            <li
              key={i}
              className="grid min-w-0 grid-cols-[auto_auto_minmax(0,1fr)_8rem_auto] items-end gap-x-1.5 max-lg:grid-cols-[auto_minmax(0,1fr)_auto] max-lg:gap-y-2"
            >
              <div className="flex flex-col gap-1 max-lg:col-span-2">
                <span className={label}>Type</span>
                <KindButton kind={c.kind} onPick={(kind) => channels.setKind(i, kind)} />
              </div>
              {c.kind === 'phone' && (
                <div className="flex flex-col gap-1 max-lg:row-start-2">
                  <span className={label}>Country</span>
                  <CountryPick
                    value={c.country ?? ''}
                    used={channels.used}
                    onPick={(country) => channels.setCountry(i, country)}
                  />
                </div>
              )}
              <div
                className={`flex min-w-0 flex-col gap-1 max-lg:row-start-2 ${
                  c.kind === 'phone'
                    ? 'max-lg:col-span-2 lg:@max-[34rem]/ways:col-span-2'
                    : 'col-span-2 max-lg:col-span-3'
                }`}
              >
                <label htmlFor={box} className={label}>
                  {VALUE_LABEL[c.kind]}
                </label>
                <input
                  id={box}
                  autoFocus={i === added}
                  value={c.value}
                  type={c.kind === 'phone' ? 'tel' : 'text'}
                  inputMode={c.kind === 'phone' ? 'tel' : c.kind === 'url' ? 'url' : 'email'}
                  autoComplete="off"
                  aria-invalid={why ? true : undefined}
                  aria-describedby={why ? `${box}-why` : undefined}
                  onChange={(e) => channels.type(i, e.target.value)}
                  // Judged on leaving: `077` is not yet a number, and unfinished is not wrong.
                  onBlur={() => channels.leave(i)}
                  className={`${boxed} w-full min-w-0 ${c.kind === 'phone' ? 'tabular-nums' : ''}`}
                />
              </div>
              {why && (
                <p
                  id={`${box}-why`}
                  role="alert"
                  className={`mt-1 flex items-start gap-1 text-meta text-stop-t max-lg:col-span-3 max-lg:row-start-3 max-lg:mt-0 lg:row-start-2 ${
                    c.kind === 'phone'
                      ? 'lg:col-span-3 lg:col-start-3'
                      : 'lg:col-span-4 lg:col-start-2'
                  }`}
                >
                  <AlertIcon size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
                  {why}
                </p>
              )}
              <div
                className={`flex min-w-0 flex-col gap-1 max-lg:col-span-3 max-lg:row-start-4 ${
                  // A country's box takes the room: the number has the line, its label the next.
                  c.kind === 'phone'
                    ? 'lg:@max-[34rem]/ways:col-span-2 lg:@max-[34rem]/ways:col-start-3 lg:@max-[34rem]/ways:row-start-3 lg:@max-[34rem]/ways:mt-2'
                    : ''
                }`}
              >
                <label htmlFor={`${ids}-label-${i}`} className={label}>
                  Label
                </label>
                <input
                  id={`${ids}-label-${i}`}
                  value={c.label ?? ''}
                  placeholder="Home, work"
                  onChange={(e) => channels.setLabel(i, e.target.value)}
                  className={`${boxed} w-full min-w-0`}
                />
              </div>
              <button
                type="button"
                aria-label={`Remove ${KIND_LABEL[c.kind].toLowerCase()}${c.value.trim() ? ` ${c.value.trim()}` : ''}`}
                onClick={() => channels.remove(i)}
                className="inline-grid h-7.5 w-7 shrink-0 place-items-center rounded-control text-muted hover:bg-hover hover:text-ink lg:col-start-5 lg:row-start-1 max-lg:col-start-3 max-lg:row-start-1 max-lg:size-11"
              >
                <CloseIcon size={14} aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </ul>
      <button
        type="button"
        onClick={() => {
          setAdded(channels.rows.length)
          channels.add()
        }}
        className="inline-flex items-center gap-1.5 self-start rounded-control px-1 py-0.5 text-ui text-muted hover:text-ink max-lg:tap"
      >
        <NewIcon size={14} aria-hidden="true" />
        Add a way to reach them
      </button>
    </>
  )
}

/** The row's kind; pressed, the kinds to change it to. */
export function KindButton({
  kind,
  onPick,
}: {
  kind: ChannelKind
  onPick: (kind: ChannelKind) => void
}) {
  const Icon = REACH_ICON[kind]
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        aria-label={`Type: ${KIND_LABEL[kind]}`}
        className={`${boxed} flex w-26 items-center gap-2 max-lg:w-full`}
      >
        <Icon size={14} aria-hidden="true" className="shrink-0 text-muted" />
        <span className="flex-1 text-left">{KIND_LABEL[kind]}</span>
        <ExpandIcon size={12} aria-hidden="true" className="shrink-0 text-muted" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="start" sideOffset={4} className={MENU_SURFACE}>
          {KIND_CHOICES.map((choice) => {
            const ChoiceIcon = REACH_ICON[choice.value]
            return (
              <DropdownMenu.Item
                key={choice.value}
                onSelect={() => {
                  if (choice.value !== kind) onPick(choice.value)
                }}
                className={MENU_ITEM}
              >
                <ChoiceIcon size={14} aria-hidden="true" className="text-muted" />
                <span>{choice.label}</span>
                {choice.value === kind && <MenuTick />}
              </DropdownMenu.Item>
            )
          })}
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
