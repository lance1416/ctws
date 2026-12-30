import { useId, useRef, useState } from 'react'
import { useComposing } from '../../../platform/keyboard/composition'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { boxed } from '../../../platform/ui/formStyles'
import { ExpandIcon } from '../../../platform/ui/icons'
import { MenuTick } from '../../../platform/ui/MenuTick'
import { usePhone as useNarrow } from '../../../platform/ui/phone'
import { Popover } from '../../../platform/ui/Popover'
import { usePhone } from '../hooks/usePhone'

/** A phone number's country, by its code; pressed, a list to find another in. */
export function CountryPick({
  value,
  used,
  onPick,
}: {
  /** `GB`; empty while none is known. */
  value: string
  /** The countries of other people's numbers, the most used first: offered before the rest. */
  used: readonly string[]
  onPick: (country: string) => void
}) {
  const phone = usePhone()
  const narrow = useNarrow()
  const [open, setOpen] = useState(false)
  const button = (
    <button
      type="button"
      disabled={!phone}
      aria-haspopup="dialog"
      aria-label={`Country: ${phone && value ? `${phone.countryName(value)} ${phone.callingCode(value)}` : 'not chosen'}`}
      onClick={narrow ? () => setOpen(true) : undefined}
      className={`${boxed} flex min-w-24 items-center gap-1.5 whitespace-nowrap`}
    >
      {phone && value ? (
        <>
          {value} <span className="tabular-nums">{phone.callingCode(value)}</span>
        </>
      ) : (
        <span className="text-muted">Choose</span>
      )}
      <ExpandIcon size={12} aria-hidden="true" className="ml-auto shrink-0 text-muted" />
    </button>
  )
  const list = (
    <Countries
      value={value}
      used={used}
      onPick={(country) => {
        onPick(country)
        setOpen(false)
      }}
    />
  )
  if (narrow)
    return (
      <>
        {button}
        {open && (
          <BottomSheet title="Country" onClose={() => setOpen(false)}>
            {list}
          </BottomSheet>
        )}
      </>
    )
  return (
    <Popover
      title="Country"
      side="left"
      open={open}
      setOpen={setOpen}
      trigger={button}
      className="w-72"
    >
      {list}
    </Popover>
  )
}

/** The box to find one in, over the list: those in use first, then every one by name. */
function Countries({
  value,
  used,
  onPick,
}: {
  value: string
  used: readonly string[]
  onPick: (country: string) => void
}) {
  const phone = usePhone()
  const composing = useComposing()
  const listId = useId()
  const list = useRef<HTMLDivElement>(null)
  const [words, setWords] = useState('')
  const [pointed, setPointed] = useState(0)
  if (!phone) return null
  const asked = words.trim().toLowerCase()
  const code = asked.replace(/^\+/, '')
  const fits = (c: string) =>
    asked === '' ||
    phone.countryName(c).toLowerCase().includes(asked) ||
    c.toLowerCase() === asked ||
    (/^\d+$/.test(code) && phone.callingCode(c).startsWith(`+${code}`))
  const groups = [
    { name: 'On other people', countries: used.filter(fits) },
    { name: 'All countries', countries: phone.allCountries().filter(fits) },
  ].filter((g) => g.countries.length > 0)
  const rows = groups.flatMap((g) => g.countries)
  const active = Math.min(pointed, Math.max(rows.length - 1, 0))
  const point = (to: number) => {
    const next = Math.max(0, Math.min(to, rows.length - 1))
    setPointed(next)
    list.current?.querySelectorAll('[role=option]')[next]?.scrollIntoView({ block: 'nearest' })
  }
  let at = -1
  return (
    <div className="flex min-h-0 flex-col p-1 max-lg:px-3">
      <input
        autoFocus
        role="combobox"
        aria-label="Find a country"
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={rows.length > 0 ? `${listId}-${active}` : undefined}
        placeholder="Find a country"
        autoComplete="off"
        value={words}
        onChange={(e) => {
          setWords(e.target.value)
          setPointed(0)
        }}
        {...composing.bind}
        onKeyDown={(e) => {
          if (composing.composingNow(e)) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            point(active + (e.key === 'ArrowDown' ? 1 : -1))
          } else if (e.key === 'Enter') {
            // The list's, not the form's under it.
            e.preventDefault()
            e.stopPropagation()
            const row = rows[active]
            if (row) onPick(row)
          }
        }}
        className={`${boxed} mx-1 mt-1 shrink-0`}
      />
      <div
        ref={list}
        id={listId}
        role="listbox"
        aria-label="Countries"
        className="relative mt-1 max-h-[calc(var(--free)-3.5rem)] min-h-0 overflow-y-auto max-lg:max-h-[60dvh]"
      >
        {groups.map((g) => (
          <div key={g.name} role="group" aria-label={g.name}>
            <p aria-hidden="true" className="px-2 pt-2 pb-1 text-meta text-muted">
              {g.name}
            </p>
            {g.countries.map((c) => {
              at += 1
              const row = at
              return (
                <div
                  key={c}
                  id={`${listId}-${row}`}
                  role="option"
                  aria-selected={c === value}
                  onMouseMove={() => setPointed(row)}
                  onClick={() => onPick(c)}
                  className={`flex min-h-8 cursor-default items-center gap-2 rounded-control px-2 text-ui text-ink max-lg:min-h-11 ${
                    row === active ? 'bg-hover' : ''
                  }`}
                >
                  <span className="min-w-0 truncate">{phone.countryName(c)}</span>
                  {c === value && (
                    <span aria-hidden="true" className="contents">
                      <MenuTick />
                    </span>
                  )}
                  <span className="ml-auto text-meta text-muted tabular-nums">
                    {phone.callingCode(c)}
                  </span>
                </div>
              )
            })}
          </div>
        ))}
        {rows.length === 0 && (
          <p className="px-2 py-2 text-ui text-muted">No country by that name</p>
        )}
      </div>
    </div>
  )
}
