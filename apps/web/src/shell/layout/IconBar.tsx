import { Fragment, useRef, useState, type FocusEvent, type MouseEvent } from 'react'
import { NavLink } from 'react-router-dom'
import { KEY } from '../../platform/ui/buttonStyles'
import { BarCollapseIcon, BarExpandIcon } from '../../platform/ui/icons'
import { PAGES_BEFORE_THE_LINE, PLACES } from './places'
import { KIND_TEXT } from '../../platform/ui/kinds'
import { LAYER } from '../../platform/ui/layers'
import { useEscHides } from '../../platform/ui/useEscHides'

/**
 * What a cell says beside it while the bar shows icons only: the keyboard on it at once; the
 * pointer once it has rested `REST` ms, then at once on each cell it moves to until it leaves the
 * bar, so sweeping across does not flash a tip at each. The browser's own `title` takes a second
 * to come and sometimes never does. It stays while the pointer is on it, over the gap between too,
 * and Esc puts it away, as it lies over the page.
 */
const TIP = `absolute before:absolute before:inset-y-0 before:-left-2.5 before:w-2.5 top-1/2 left-full ml-2.5 hidden -translate-y-1/2 items-center gap-2 rounded-control bg-float px-2 py-1 text-ui whitespace-nowrap text-ink shadow-float data-shown:flex ${LAYER.menu}`
const REST = 300

/** Which cell's tip the pointer has brought up, and the handlers each cell and the bar take. */
function usePointerTip() {
  const [shown, setShown] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // A tip has shown since the pointer came onto the bar: the next cell's comes at once.
  const warm = useRef(false)
  const hide = () => {
    clearTimeout(timer.current)
    setShown(null)
  }
  useEscHides(shown !== null, hide)
  return {
    shown,
    // A press on the tip is on what is under it: it goes, and nothing opens.
    onClick: (e: MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      hide()
    },
    cell: (id: string) => ({
      onPointerEnter: () => {
        clearTimeout(timer.current)
        if (warm.current) setShown(id)
        else
          timer.current = setTimeout(() => {
            warm.current = true
            setShown(id)
          }, REST)
      },
      onPointerLeave: hide,
      onFocus: (e: FocusEvent) => {
        if (e.currentTarget.matches(':focus-visible')) setShown(id)
      },
      onBlur: hide,
    }),
    bar: {
      onPointerLeave: () => {
        clearTimeout(timer.current)
        warm.current = false
        setShown(null)
      },
    },
  }
}

/**
 * Icons only until the button at the foot expands it to names and keys; expanded, it is wide
 * enough for "Communication" and its key. Expanding it leaves the sidebar where it is; `[` is what
 * hides that.
 */
export function IconBar({
  expanded,
  setExpanded,
}: {
  expanded: boolean
  setExpanded: (v: boolean) => void
}) {
  const Foot = expanded ? BarCollapseIcon : BarExpandIcon
  const tip = usePointerTip()
  return (
    <nav
      {...tip.bar}
      aria-label="Modules"
      className={`flex shrink-0 flex-col gap-1 border-r border-line bg-chrome pt-2 pb-2 ${
        expanded ? 'w-54' : 'w-icon-bar'
      }`}
    >
      {PLACES.map((p, i) => (
        <Fragment key={p.id}>
          {i === PAGES_BEFORE_THE_LINE && (
            <hr aria-hidden="true" className="mx-3.5 my-1.5 border-0 border-t border-line" />
          )}
          <NavLink
            to={p.to}
            end={p.to === '/'}
            aria-label={p.label}
            {...tip.cell(p.id)}
            className={({ isActive }) =>
              `group relative mx-2 flex h-9 items-center gap-2.5 rounded-control px-2 text-ui text-muted hover:bg-hover hover:text-ink ${
                isActive ? 'bg-select font-medium text-ink' : ''
              }`
            }
          >
            <p.icon size={20} aria-hidden="true" className={p.kind ? KIND_TEXT[p.kind] : ''} />
            {expanded && <span className="flex-1 truncate">{p.label}</span>}
            {expanded && <kbd className={KEY}>G {p.key.toUpperCase()}</kbd>}
            {!expanded && (
              <span
                aria-hidden="true"
                data-icon-tip
                onClick={tip.onClick}
                data-shown={tip.shown === p.id || undefined}
                className={TIP}
              >
                {p.label}
                <kbd className={KEY}>G {p.key.toUpperCase()}</kbd>
              </span>
            )}
          </NavLink>
        </Fragment>
      ))}
      <span aria-hidden="true" className="flex-1" />
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        // "Collapse" alone is what a tree's row says.
        aria-label={expanded ? 'Collapse the icon bar' : 'Show names'}
        aria-expanded={expanded}
        {...tip.cell('expand')}
        className="group relative mx-2 flex h-9 items-center gap-2.5 rounded-control px-2 text-ui text-muted hover:bg-hover hover:text-ink"
      >
        <Foot size={16} aria-hidden="true" className="mx-0.5" />
        {expanded && <span className="flex-1 truncate text-left">Collapse</span>}
        {!expanded && (
          <span
            aria-hidden="true"
            data-icon-tip
            onClick={tip.onClick}
            data-shown={tip.shown === 'expand' || undefined}
            className={TIP}
          >
            Show names
          </span>
        )}
      </button>
    </nav>
  )
}
