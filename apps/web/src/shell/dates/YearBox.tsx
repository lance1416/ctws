import { BIRTH_YEARS } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useEffect, useRef, useState } from 'react'
import { boxed } from '../../platform/ui/formStyles'
import { ExpandIcon } from '../../platform/ui/icons'
import { MenuTick } from '../../platform/ui/MenuTick'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'

/** How far back the list goes; an earlier year is typed. */
const LISTED = 120

/** The list opens at the year it is on: in the middle, and where the arrow keys go from. */
const startHere = (item: HTMLElement | null) => {
  item?.scrollIntoView({ block: 'center' })
  item?.focus({ preventScroll: true })
}

/** The year typed, once it is whole and one a birth year may be. */
export function yearTyped(text: string): number | null {
  if (!/^\d{4}$/.test(text)) return null
  const year = Number(text)
  return year >= BIRTH_YEARS.min && year <= BIRTH_YEARS.max ? year : null
}

/**
 * The calendar's year, typed or chosen from a list. What is typed stays as typed until it is a
 * year; left unfinished, the box goes back to the year the calendar shows. The year shown is a
 * choice like any other: paged to, it is not yet the birthday's. A whole year no birth can have
 * stays as typed, and once left the picker says under it which years there are.
 */
export function YearBox({
  year,
  thisYear,
  onYear,
  saysWhy,
  onRefused,
}: {
  year: number
  thisYear: number
  onYear: (year: number) => void
  /** The id of the picker's line for a year refused. */
  saysWhy: string
  /** The box while its year is refused, for the form to go to; null once it is not. */
  onRefused: (box: HTMLInputElement | null) => void
}) {
  const box = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(String(year))
  const [left, setLeft] = useState(false)
  useEffect(() => setText(String(year)), [year])
  const wrong = text.length === 4 && yearTyped(text) === null
  const refused = left && yearTyped(text) === null
  useEffect(() => {
    onRefused(refused ? box.current : null)
    return () => onRefused(null)
  }, [refused, onRefused])

  return (
    <span
      data-field
      className={`inline-flex items-center gap-0.5 pr-0.5 has-aria-invalid:border-stop ${boxed}`}
    >
      <input
        ref={box}
        value={text}
        onChange={(e) => {
          const typed = e.target.value.replace(/\D/g, '').slice(0, 4)
          setText(typed)
          setLeft(false)
          const next = yearTyped(typed)
          if (next !== null) onYear(next)
        }}
        onBlur={() => {
          if (wrong) setLeft(true)
          else if (yearTyped(text) === null) {
            setText(String(year))
            setLeft(false)
          }
        }}
        onKeyDown={(e) => {
          // A year half typed or refused is not the form's to save, by Enter or by its own keys.
          if (e.key !== 'Enter' || yearTyped(text) !== null) return
          e.preventDefault()
          e.stopPropagation()
          setLeft(true)
        }}
        inputMode="numeric"
        aria-label="Year"
        aria-invalid={wrong || refused || undefined}
        aria-describedby={refused ? saysWhy : undefined}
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
          <MenuContent align="end" sideOffset={4} className={MENU_SURFACE}>
            <DropdownMenu.RadioGroup value={String(year)}>
              {Array.from({ length: LISTED + 1 }, (_, i) => thisYear - i).map((y) => (
                <DropdownMenu.RadioItem
                  key={y}
                  value={String(y)}
                  ref={y === year ? startHere : null}
                  onSelect={() => {
                    setText(String(y))
                    onYear(y)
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
          </MenuContent>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </span>
  )
}
