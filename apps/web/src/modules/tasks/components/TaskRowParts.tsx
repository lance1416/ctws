import type { MouseEvent, ReactNode } from 'react'
import { shortDay } from '../../../platform/time/dates'
import { KIND_ICON, LockIcon, RemindIcon } from '../../../platform/ui/icons'
import { ThingName } from '../../../shell/inspector'

/** The row parts only the task lists use; the shared anatomy is `shell/rows/RowParts`. */

/** A click on a row opens it unless it landed on one of the row's own buttons. */
export const opensOnClick = (e: MouseEvent) => !(e.target as HTMLElement).closest('button')

/**
 * The tree's columns: name, status, stage, progress, planned, due, the due day flush with the tree's
 * right edge. The row's hover controls sit at the end of its name; where nothing hovers they always
 * show. The columns go by the tree's own width, not the window's: 1060 and over, all of them; under
 * that, narrower ones, the progress as its count; under 900, no stage (the detail and the board have
 * it); under 800, the planned day goes under the name; under 700, no status either (the mark says
 * it); under 520 the name alone, the due day under it too. Fixed widths and top-aligned, so a
 * two-line title moves no column.
 */
export const TREE_ROW =
  'grid min-h-9 grid-cols-[minmax(0,1fr)] items-start gap-x-3 px-3 @[520px]/tree:grid-cols-[minmax(0,1fr)_68px_112px] @[700px]/tree:grid-cols-[minmax(0,1fr)_112px_68px_112px] @[800px]/tree:grid-cols-[minmax(0,1fr)_112px_68px_96px_112px] @[900px]/tree:grid-cols-[minmax(0,1fr)_112px_108px_68px_96px_112px] @[1060px]/tree:grid-cols-[minmax(0,1fr)_112px_108px_132px_104px_112px]'

/** The same, on the list of what has a reminder: its day before the due one, where all fit. */
export const REMIND_ROW =
  'grid min-h-9 grid-cols-[minmax(0,1fr)] items-start gap-x-3 px-3 @[520px]/tree:grid-cols-[minmax(0,1fr)_68px_112px] @[700px]/tree:grid-cols-[minmax(0,1fr)_112px_68px_112px] @[800px]/tree:grid-cols-[minmax(0,1fr)_112px_68px_96px_112px] @[900px]/tree:grid-cols-[minmax(0,1fr)_112px_108px_68px_96px_112px] @[1060px]/tree:grid-cols-[minmax(0,1fr)_112px_108px_68px_104px_104px_112px]'

/** Room at a row's right end for its "…", which its column heads leave too. */
export const MORE_ROOM = 'pr-11'

/** The tree's block, which the columns measure. */
export const TREE_BOX = '@container/tree'

/** Which column shows at which width of the tree. */
export const TREE_COL = {
  status: 'hidden @[700px]/tree:flex',
  stage: 'hidden @[900px]/tree:flex',
  progress: 'hidden @[520px]/tree:flex',
  bar: 'hidden @[1060px]/tree:block',
  planned: 'hidden @[800px]/tree:flex',
  due: 'hidden @[520px]/tree:flex',
  remind: 'hidden @[1060px]/tree:flex',
  remindUnder: '@[1060px]/tree:hidden',
  /** The days under the title, where the tree is too narrow for their columns. */
  under: 'flex flex-wrap items-center gap-x-3 gap-y-0.5 @[800px]/tree:hidden',
  plannedUnder: 'flex @[800px]/tree:hidden',
  dueUnder: 'flex @[520px]/tree:hidden',
} as const

/** The day of a task's reminder, in a list. */
export function RemindDay({ day, today }: { day: string; today: string }) {
  return (
    <span
      data-remind-on
      className="inline-flex shrink-0 items-center gap-1 text-meta whitespace-nowrap text-muted tabular-nums"
    >
      <RemindIcon size={12} aria-hidden="true" />
      <span className="sr-only">Reminder on </span>
      {shortDay(day, today)}
    </span>
  )
}

/** One level deeper in the tree; a drag sideways by this much moves a row a level. */
export const INDENT_PX = 24

/** Where a row's mark (its status or its square) starts at `depth`: past its indent and fold. */
export const markStart = (depth: number) => (depth - 1) * INDENT_PX + 16 + 6

/** Where a row's title starts, past its mark: the inline new-task boxes start there too. */
export const titleStart = (depth: number) => markStart(depth) + 16 + 6 + 4

/** The date marks share one canvas, stroke and size, so only their silhouettes differ. */
function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 12 12"
      width="14"
      height="14"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      {children}
    </svg>
  )
}

/**
 * A deadline's glyph: an upright flag, filled once the line has been crossed. A deadline and a plan
 * differ by word, by colour family and by this silhouette, never by hue alone.
 */
export function DeadlineMark({ filled }: { filled: boolean }) {
  return (
    <Glyph>
      <path d="M3.25 1.5V11" />
      <path d="M3.25 2.6L9.75 4.4 3.25 6.2z" fill={filled ? 'currentColor' : 'none'} />
    </Glyph>
  )
}

/** A plan's glyph: a tick on a timeline, horizontal so it differs from the flag by silhouette. */
export function PlanMark() {
  return (
    <Glyph>
      <path d="M1 8.75h10" />
      <path d="M6 4.25v4.5" />
    </Glyph>
  )
}

/**
 * A lock on the status mark's corner, for a leaf something unfinished holds up. Inside the 28px
 * status button that sits at -6px, so it lands on the glyph's own corner; on a bare 16px mark (a
 * board card) it hangs 4px past it.
 */
export function WaitingBadge({ bare = false }: { bare?: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-waiting-badge
      className={`pointer-events-none absolute grid size-[11px] place-items-center rounded-full bg-panel text-warn ${
        bare ? '-right-1 -bottom-1' : 'right-0.5 bottom-0.5'
      }`}
    >
      <LockIcon size={9} />
    </span>
  )
}

const ORGANISATION =
  'inline-grid size-5 shrink-0 place-items-center rounded-control bg-organisation-bg text-organisation'

/**
 * The organisations a node is linked to: the kind's building on its tint, so a company's card is
 * told from a role's at a glance. Their names, on hover and said.
 */
export function OrganisationMark({ names }: { names: readonly string[] }) {
  const Building = KIND_ICON.organisation
  const said = names.join(', ')
  return (
    <span data-row-organisation title={said} className={ORGANISATION}>
      <Building size={12} aria-hidden="true" />
      <span className="sr-only">, {said}</span>
    </span>
  )
}

/** The same mark on a row, for one of them, opening it. */
export function OrganisationLink({ id, title }: { id: string; title: string }) {
  const Building = KIND_ICON.organisation
  return (
    <span data-row-organisation className="flex shrink-0">
      <ThingName
        type="organisation"
        id={id}
        title={title}
        className="grid size-6 place-items-center"
      >
        <span className={ORGANISATION}>
          <Building size={12} aria-hidden="true" />
        </span>
        <span className="sr-only">{title}</span>
      </ThingName>
    </span>
  )
}
