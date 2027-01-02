import { useRef, useState, type ReactNode } from 'react'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { CloseIcon, type IconComponent } from '../../platform/ui/icons'
import { MENU_ITEM } from '../../platform/ui/menuSurface'
import { Popover } from '../../platform/ui/Popover'

const CHIP =
  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control border border-line-strong px-2 text-meta font-medium whitespace-nowrap max-lg:h-8 max-lg:px-2.5'
/** Dashed until it is on; on, solid, first in a phone's line so that it is not off its edge. */
const OFF = `${CHIP} border-dashed text-muted hover:bg-hover hover:text-ink`
const ON = `${CHIP} bg-panel text-ink max-lg:-order-1`

/** Its room is there before it is known, so the chips after it stay where they are. */
const Count = ({ children }: { children: number | undefined }) => (
  <span className="min-w-[2ch] text-left font-normal text-muted tabular-nums">
    {children?.toLocaleString('en-US')}
  </span>
)

/**
 * A filter that is on or off: pressed, it says so and takes an ×; off, how many it would leave.
 */
export function FilterChip({
  icon: Icon,
  count,
  on,
  onToggle,
  children,
}: {
  icon: IconComponent
  count: number | undefined
  on: boolean
  onToggle: () => void
  children: string
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      className={`${on ? ON : OFF} max-lg:tap`}
    >
      <Icon size={12} aria-hidden="true" />
      {children}
      {on ? <CloseIcon size={12} aria-hidden="true" /> : <Count>{count}</Count>}
    </button>
  )
}

/**
 * A filter with a value to choose: its button opens the choices under it. On, it says the value and
 * takes an × of its own.
 */
export function FilterPop({
  icon: Icon,
  name,
  value,
  onRemove,
  className = 'w-64',
  children,
}: {
  icon: IconComponent
  name: string
  /** What it is on; null while it is off. */
  value: string | null
  onRemove: () => void
  className?: string
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const chip = useRef<HTMLSpanElement>(null)
  const on = value !== null
  return (
    <span
      ref={chip}
      className={on ? ON : `${OFF} ${open ? 'border-solid border-task text-ink' : ''}`}
    >
      <Popover
        title={`Filter by ${name.toLocaleLowerCase()}`}
        under={chip}
        side="left"
        open={open}
        setOpen={setOpen}
        className={className}
        trigger={
          <button type="button" className="inline-flex h-full items-center gap-1.5 max-lg:tap">
            <Icon size={12} aria-hidden="true" />
            <span className={on ? 'font-normal text-muted' : undefined}>{name}</span>
            {on && <span className="max-w-48 truncate">{value}</span>}
          </button>
        }
      >
        {children(() => setOpen(false))}
      </Popover>
      {on && (
        <button
          type="button"
          aria-label={`Remove the ${name} filter`}
          onClick={onRemove}
          className={`${ICON_BUTTON} -mr-1.5 size-6 max-lg:-mr-2.5 max-lg:w-9`}
        >
          <CloseIcon size={12} aria-hidden="true" />
        </button>
      )}
    </span>
  )
}

/** A filter's values, the current one marked; picking it again turns the filter off. */
export function FilterChoices<T extends string | number>({
  current,
  choices,
  onPick,
}: {
  current: T | null
  choices: readonly {
    value: T
    label: string
    icon?: IconComponent
    mark?: ReactNode
    count?: number
    /** Said at the right of it: of a member, that it is the reader. */
    note?: string
    /** A line above parts it from the others. */
    apart?: boolean
  }[]
  onPick: (value: T | null) => void
}) {
  return (
    <ul role="listbox" aria-label="Choices" className="p-1">
      {choices.map(({ value, label, icon: Icon, mark, count, note, apart }) => (
        <li
          key={String(value)}
          role="none"
          className={apart ? 'mt-1 border-t border-line pt-1' : undefined}
        >
          <button
            type="button"
            role="option"
            aria-selected={value === current}
            onClick={() => onPick(value === current ? null : value)}
            className={`${MENU_ITEM} w-full hover:bg-hover aria-selected:bg-select aria-selected:font-medium`}
          >
            {Icon && <Icon size={14} aria-hidden="true" className="text-muted" />}
            {mark}
            <span title={label} className="truncate">
              {label}
            </span>
            {note && <span className="ml-auto shrink-0 text-meta text-muted">{note}</span>}
            {count !== undefined && (
              <span className={`${note ? '' : 'ml-auto'} text-meta`}>
                <Count>{count}</Count>
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}
