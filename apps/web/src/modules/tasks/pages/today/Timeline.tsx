import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { Link } from 'react-router-dom'
import { space } from '../../../../platform/http/space'
import { BlockFailed } from '../../../../platform/ui/Block'
import { BUTTON } from '../../../../platform/ui/buttonStyles'
import { FlagIcon, JoinIcon, KIND_ICON } from '../../../../platform/ui/icons'
import { LAYER } from '../../../../platform/ui/layers'
import {
  clockOf as clock,
  dayTimeline,
  lengthOf,
  placeNames,
  USUAL_PX,
  type TimedItem,
} from './dayLine'

const pad = (n: number) => String(n).padStart(2, '0')
const pct = (share: number) => `${(share * 100).toFixed(3)}%`

/** Where the first line of names begins under the track, and from one to the next: 24 and a gap. */
const NAMES_TOP = 44
const LANE_PX = 26
/** How wide "+12 more" is. */
const MORE_PX = 72

/**
 * The day on one line: the hours from 08 to 20, the past hatched, a line at now, the stretch free
 * until the next timed thing, meetings as spans with Join, and timed deadlines as flags. When a
 * module's meetings or other timed things could not be read, it says so instead of drawing a day
 * that looks free.
 */
export function Timeline({
  items,
  nowMinutes,
  failed,
  onRetry,
}: {
  items: TimedItem[]
  nowMinutes: number
  failed: boolean
  onRetry: () => void
}) {
  // Its own width, and each name's: where a name stands depends on both.
  const holder = useRef<HTMLDivElement>(null)
  const width = useWidth(holder)
  const names = useRef(new Map<string, HTMLElement>())
  const widths = useNameWidths(names, items, nowMinutes)
  if (failed)
    return (
      <section
        aria-label="Timeline of the day"
        className="rounded-container border border-line bg-panel"
      >
        <BlockFailed what="timeline" onRetry={onRetry} />
      </section>
    )
  const line = dayTimeline(items, nowMinutes, width)
  const across = width ?? USUAL_PX
  const { placed, more, lanes } = placeNames(
    line.nodes.map(({ key, item, at }) => ({
      key,
      at: at * across,
      // Before it is measured, by its letters.
      width: Math.min(across, widths[key] ?? 60 + item.title.length * 7),
    })),
    across,
    MORE_PX,
  )
  const axis = NAMES_TOP + (lanes > 0 ? lanes * LANE_PX : 4)
  return (
    <section
      aria-label="Timeline of the day"
      className="rounded-container border border-line bg-panel px-4 pt-3 pb-2.5"
    >
      <div ref={holder} className="relative" style={{ height: axis + 18 }}>
        {/* The track rounds what lies flush on it; the hours gone are square inside it. */}
        <div className="absolute inset-x-0 top-0 h-10 overflow-hidden rounded-container bg-hover">
          {line.now !== null && (
            <div
              data-past
              className="absolute inset-y-0 left-0 bg-[repeating-linear-gradient(135deg,var(--color-select)_0_4px,transparent_4px_8px)]"
              style={{ width: pct(line.now) }}
            />
          )}
        </div>
        {/* A team's line has what each member has: a gap in it is nobody's free time. */}
        {line.free && !space.team && (
          <div
            data-free
            className="absolute top-0 grid h-10 place-items-center overflow-hidden bg-go-bg"
            style={{ left: pct(line.free.at), width: pct(line.free.until - line.free.at) }}
          >
            <span className="truncate text-meta font-medium whitespace-nowrap text-go-t">
              {lengthOf(line.free.minutes)} free
            </span>
          </div>
        )}
        {/* The hairs before every name: one to a lower line passes behind the names above it. */}
        {line.nodes.map(({ key, item, at }) => {
          const place = placed.get(key)
          return (
            place && (
              <span
                key={key}
                aria-hidden="true"
                className={`absolute top-10 w-px ${item.kind === 'meeting' ? 'bg-line-strong' : 'bg-warn'}`}
                style={{
                  left: `calc(${pct(at)} + 4px)`,
                  height: NAMES_TOP + place.lane * LANE_PX - 40,
                }}
              />
            )
          )
        })}
        {line.nodes.map(({ key, item, at, until }) => (
          <Thing
            key={key}
            item={item}
            at={at}
            until={until}
            nowMinutes={nowMinutes}
            place={placed.get(key)}
            nameRef={(el) => {
              if (el) names.current.set(key, el)
              else names.current.delete(key)
            }}
          />
        ))}
        {more && (
          <div
            className="absolute flex h-6 items-center"
            style={{ left: more.left, top: NAMES_TOP + (lanes - 1) * LANE_PX }}
          >
            <Cluster
              items={more.keys.map((key) => line.nodes.find((n) => n.key === key)!.item)}
              nowMinutes={nowMinutes}
            />
          </div>
        )}
        {line.now !== null && (
          <div
            data-now-line
            className="absolute -top-1 h-12 w-0.5 bg-ink"
            style={{ left: pct(line.now) }}
          >
            <span className="sr-only">Now, {clock(nowMinutes)}</span>
          </div>
        )}
        {line.ticks.map((t) => (
          <span
            key={t.hour}
            data-hour
            aria-hidden="true"
            className={`absolute font-mono text-meta text-muted ${
              t.at === 0 ? '' : t.at === 1 ? '-translate-x-full' : '-translate-x-1/2'
            }`}
            style={{ left: pct(t.at), top: axis }}
          >
            {pad(t.hour)}
          </span>
        ))}
        {line.now !== null && (
          <span
            data-now-time
            aria-hidden="true"
            className="absolute -translate-x-1/2 bg-panel px-1 font-mono text-meta font-medium text-ink"
            style={{ left: pct(line.now), top: axis }}
          >
            {clock(nowMinutes)}
          </span>
        )}
      </div>
    </section>
  )
}

/**
 * One thing: its mark on the line, and under it its time and name, on the line given. A press on
 * either opens it.
 */
function Thing({
  item,
  at,
  until,
  nowMinutes,
  place,
  nameRef,
}: {
  item: TimedItem
  at: number
  until: number
  nowMinutes: number
  /** Where its name stands; none where it is gathered behind "+N more". */
  place: { lane: number; left: number } | undefined
  nameRef: (el: HTMLElement | null) => void
}) {
  const meeting = item.kind === 'meeting'
  const Meeting = KIND_ICON.meeting
  const joinable = meeting && item.joinUrl && (item.end ?? item.start) > nowMinutes
  const top = NAMES_TOP + (place?.lane ?? 0) * LANE_PX
  return (
    <div {...(meeting ? { 'data-timeline-meeting': true } : { 'data-timeline-due': true })}>
      <Mark
        to={item.to}
        className={
          meeting
            ? 'absolute top-0 grid h-10 min-w-6 place-items-center rounded-control bg-meet-solid text-on-meet'
            : 'absolute top-0 flex h-10 w-6 items-center gap-0.5 border-l-2 border-warn pl-0.5 text-warn-t'
        }
        style={{
          left: pct(at),
          ...(meeting && { width: pct(until - at) }),
        }}
      >
        {meeting ? (
          <Meeting size={14} aria-hidden="true" />
        ) : (
          <FlagIcon size={14} aria-hidden="true" />
        )}
      </Mark>
      <div
        ref={nameRef}
        className={`absolute flex h-6 w-max max-w-full items-center gap-1.5 bg-panel pr-0.5 whitespace-nowrap ${place ? '' : 'invisible'}`}
        style={{ left: place?.left ?? 0, top }}
      >
        <Opens to={item.to} className="flex min-w-0 items-center gap-1.5">
          <span className={`font-mono text-meta ${meeting ? 'text-muted' : 'text-warn-t'}`}>
            {clock(item.start)}
          </span>
          <span
            className={`truncate text-meta font-medium group-hover/opens:underline ${meeting ? 'text-meeting-t' : 'text-warn-t'}`}
          >
            {item.title}
          </span>
        </Opens>
        {joinable && (
          <a
            href={item.joinUrl!}
            target="_blank"
            rel="noreferrer noopener"
            // As high as the line of names, which the usual small button is not.
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-control border border-line-strong px-1.5 text-meta font-medium text-ink hover:bg-hover"
          >
            <JoinIcon size={12} aria-hidden="true" />
            Join
          </a>
        )}
      </div>
    </div>
  )
}

/** A thing's mark: it opens the thing to a pointer; the name under it is what a keyboard finds. */
function Mark({
  to,
  className,
  style,
  children,
}: {
  to: string | undefined
  className: string
  style: CSSProperties
  children: ReactNode
}) {
  if (!to)
    return (
      <div className={className} style={style}>
        {children}
      </div>
    )
  return (
    <Link to={to} tabIndex={-1} aria-hidden="true" className={className} style={style}>
      {children}
    </Link>
  )
}

/** The words of one thing on the line: a press on them opens it, where it has somewhere to go. */
function Opens({
  to,
  className,
  children,
}: {
  to: string | undefined
  className: string
  children: ReactNode
}) {
  if (!to) return <span className={className}>{children}</span>
  return (
    <Link to={to} className={`group/opens rounded-control ${className}`}>
      {children}
    </Link>
  )
}

/**
 * The things whose names have no room: how many, which lists them on hover and on a press, so a
 * keyboard and a screen reader reach each one too (WCAG 2.1.1, 1.4.13). Esc and a press elsewhere
 * put the list away.
 */
function Cluster({ items, nowMinutes }: { items: TimedItem[]; nowMinutes: number }) {
  const [pressed, setPressed] = useState(false)
  const [hovered, setHovered] = useState(false)
  const open = pressed || hovered
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!pressed) return
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setPressed(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [pressed])
  const last = Math.max(...items.map((i) => i.end ?? i.start))
  const [from, to] = [clock(items[0]!.start), clock(last)]
  const name = `${items.length} more`
  return (
    <span
      ref={box}
      className="relative flex min-w-0"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.preventDefault()
        e.stopPropagation()
        setPressed(false)
        setHovered(false)
      }}
    >
      <button
        type="button"
        data-timeline-cluster
        aria-expanded={open}
        aria-label={`${name}, ${from}–${to}`}
        onClick={() => setPressed(!pressed)}
        className="h-6 rounded-control bg-hover px-1.5 text-meta font-medium whitespace-nowrap text-ink"
      >
        +{name}
      </button>
      {open && (
        <ul
          aria-label={name}
          className={`absolute top-full left-0 ${LAYER.menu} mt-1.5 w-72 rounded-container bg-float p-1.5 shadow-float`}
        >
          {items.map((m) => {
            const joinable = m.joinUrl && (m.end ?? m.start) > nowMinutes
            return (
              <li key={m.key} className="flex min-h-8 items-center gap-2.5 rounded-control px-2">
                <span className="font-mono text-meta text-muted">{clock(m.start)}</span>
                {m.kind === 'due' && (
                  <FlagIcon size={12} aria-label="Due" className="shrink-0 text-warn-t" />
                )}
                {m.to ? (
                  <Link
                    to={m.to}
                    className="min-w-0 flex-1 truncate text-ui text-ink hover:underline"
                  >
                    {m.title}
                  </Link>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-ui text-ink">{m.title}</span>
                )}
                {joinable && (
                  <a
                    href={m.joinUrl!}
                    target="_blank"
                    rel="noreferrer noopener"
                    aria-label={`Join ${m.title}`}
                    className={`${BUTTON.small} h-6.5 shrink-0 px-2 text-meta`}
                  >
                    <JoinIcon size={14} aria-hidden="true" />
                    Join
                  </a>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </span>
  )
}

/** An element's width, kept current as it is resized; undefined until it is measured. */
function useWidth(ref: RefObject<HTMLElement | null>): number | undefined {
  const [width, setWidth] = useState<number>()
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth || undefined)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [ref])
  return width
}

/** Each name's width, measured as it is drawn and again once the letters are loaded. */
function useNameWidths(
  names: RefObject<Map<string, HTMLElement>>,
  /** What changes what a name says, and so its width. */
  items: TimedItem[],
  nowMinutes: number,
): Record<string, number> {
  const [widths, setWidths] = useState<Record<string, number>>({})
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    void document.fonts?.ready.then(() => setLoaded(true))
  }, [])
  useLayoutEffect(() => {
    const next: Record<string, number> = {}
    for (const [key, el] of names.current) if (el.offsetWidth) next[key] = el.offsetWidth
    setWidths((was) =>
      Object.keys(next).length === Object.keys(was).length &&
      Object.entries(next).every(([key, w]) => was[key] === w)
        ? was
        : next,
    )
  }, [names, items, nowMinutes, loaded])
  return widths
}
