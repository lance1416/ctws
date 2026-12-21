import { BIRTH_YEARS } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useEffect, useState } from 'react'
import { boxed } from '../../platform/ui/formStyles'
import { ExpandIcon } from '../../platform/ui/icons'
import { MenuTick } from '../../platform/ui/MenuTick'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'

/** How far back the list goes; an earlier year is typed. */
const LISTED = 120

/** The year typed, once it is whole and one a birth year may be. */
export function yearTyped(text: string): number | null {
  if (!/^\d{4}$/.test(text)) return null
  const year = Number(text)
  return year >= BIRTH_YEARS.min && year <= BIRTH_YEARS.max ? year : null
}

/**
 * The calendar's year, typed or chosen from a list. What is typed stays as typed until it is a
 * year; left unfinished, the box goes back to the year the calendar shows.
 */
export function YearBox({
  year,
  thisYear,
  onYear,
}: {
  year: number
  thisYear: number
  onYear: (year: number) => void
}) {
  const [text, setText] = useState(String(year))
  useEffect(() => setText(String(year)), [year])

  return (
    <span className={`inline-flex items-center gap-0.5 pr-0.5 ${boxed}`}>
      <input
        value={text}
        onChange={(e) => {
          const typed = e.target.value.replace(/\D/g, '').slice(0, 4)
          setText(typed)
          const next = yearTyped(typed)
          if (next !== null && next !== year) onYear(next)
        }}
        onBlur={() => {
          if (yearTyped(text) === null) setText(String(year))
        }}
        onKeyDown={(e) => {
          // A year half typed is not the form's to save.
          if (e.key === 'Enter' && yearTyped(text) === null) e.preventDefault()
        }}
        inputMode="numeric"
        aria-label="Year"
        aria-invalid={(text.length === 4 && yearTyped(text) === null) || undefined}
        className="w-9 self-stretch bg-transparent tabular-nums max-lg:w-11"
      />
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger
          aria-label="Choose a year"
          className="grid size-6 place-items-center rounded-control text-muted hover:bg-hover hover:text-ink max-lg:tap"
        >
          <ExpandIcon size={12} aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={4} className={MENU_SURFACE}>
            <DropdownMenu.RadioGroup value={String(year)}>
              {Array.from({ length: LISTED + 1 }, (_, i) => thisYear - i).map((y) => (
                <DropdownMenu.RadioItem
                  key={y}
                  value={String(y)}
                  // The list opens at the year it is on, not at this one.
                  ref={y === year ? (el) => el?.scrollIntoView({ block: 'center' }) : null}
                  onSelect={() => {
                    if (y !== year) onYear(y)
                  }}
                  className={`${MENU_ITEM} tabular-nums`}
                >
                  {y}
                  {y === year && (
                    <span aria-hidden="true" className="contents">
                      <MenuTick />
                    </span>
                  )}
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </span>
  )
}
