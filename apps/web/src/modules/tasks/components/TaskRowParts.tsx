import type { MouseEvent } from 'react'
import { space } from '../../../platform/http/space'
import { shortDay } from '../../../platform/time/dates'
import { KIND_ICON, LockIcon, RemindIcon } from '../../../platform/ui/icons'
import { isOwnPress } from '../../../platform/ui/ownPress'
import { ThingName } from '../../../shell/inspector'

/** The row parts only the task lists use; the shared anatomy is `shell/rows/RowParts`. */

/**
 * A click on a row opens it unless it landed on one of the row's own buttons, or in a menu one of
 * them opened, which React tells the row of too.
 */
export const opensOnClick = (e: MouseEvent) =>
  isOwnPress(e) && !(e.target as HTMLElement).closest('button')

/**
 * The tree's columns: name, status, stage, progress, planned, due, the due day flush with the tree's
 * right edge. The row's hover controls and its "…" have the right end to themselves. The columns go by the tree's own width, not the window's: 1060 and over, all of them; under
 * that a parent's count stands in the status column, which it leaves empty, so the title is not
 * squeezed to the left of the row's middle; under 900, no stage (the detail and the board have it)
 * and the planned day goes under the name; under 700, no status either (the mark says it); under
 * 520 the name alone, the due day under it too. Fixed widths and top-aligned, so a two-line title
 * moves no column.
 */
const TREE_ROW =
  'grid min-h-9 grid-cols-[minmax(0,1fr)] items-start gap-x-3 px-3 @[520px]/tree:grid-cols-[minmax(0,1fr)_68px_112px] @[700px]/tree:grid-cols-[minmax(0,1fr)_112px_112px] @[900px]/tree:grid-cols-[minmax(0,1fr)_112px_108px_96px_112px] @[1060px]/tree:grid-cols-[minmax(0,1fr)_112px_108px_132px_104px_112px]'

/** The same, on the list of what has a reminder: its day before the due one, where all fit. */
const REMIND_ROW =
  'grid min-h-9 grid-cols-[minmax(0,1fr)] items-start gap-x-3 px-3 @[520px]/tree:grid-cols-[minmax(0,1fr)_68px_112px] @[700px]/tree:grid-cols-[minmax(0,1fr)_112px_112px] @[900px]/tree:grid-cols-[minmax(0,1fr)_112px_108px_96px_112px] @[1060px]/tree:grid-cols-[minmax(0,1fr)_112px_108px_68px_104px_104px_112px]'

/** Room at a row's right end for its hover controls and its "…", which its column heads leave too. */
export const MORE_ROOM = 'pr-25'

/** The tree's block, which the columns measure. */
export const TREE_BOX = '@container/tree'

/** Which column shows at which width of the tree. */
const TREE_COL = {
  status: 'hidden @[700px]/tree:flex',
  /** A parent's, empty: its count has the place while there is no column for it. */
  noStatus: 'hidden @[1060px]/tree:flex',
  stage: 'hidden @[900px]/tree:flex',
  progress:
    'hidden @[520px]/tree:flex @[700px]/tree:col-start-2 @[700px]/tree:row-start-1 @[1060px]/tree:col-start-auto @[1060px]/tree:row-start-auto',
  /** A leaf's, empty, and the column's head. */
  noProgress: 'hidden @[520px]/tree:flex @[700px]/tree:hidden @[1060px]/tree:flex',
  bar: 'hidden @[1060px]/tree:block',
  planned: 'hidden @[900px]/tree:flex',
  due: 'hidden @[520px]/tree:flex',
  remind: 'hidden @[1060px]/tree:flex',
  remindUnder: '@[1060px]/tree:hidden',
  /** Whose it is, in a team. */
  person: 'hidden @[700px]/tree:flex',
  personUnder: 'flex max-w-full @[700px]/tree:hidden',
  /** The days under the title, where the tree is too narrow for their columns. */
  under: 'flex flex-wrap items-center gap-x-3 gap-y-0.5 @[900px]/tree:hidden',
  plannedUnder: 'flex @[900px]/tree:hidden',
  dueUnder: 'flex @[520px]/tree:hidden',
} as const

/**
 * In a team a column more, whose each task is, after the name. All the columns then need 1180; under
 * that the count stands in the status column, as a narrower tree of one's own has it, and under 700
 * the person goes under the name.
 */
const TEAM_ROW =
  'grid min-h-9 grid-cols-[minmax(0,1fr)] items-start gap-x-3 px-3 @[520px]/tree:grid-cols-[minmax(0,1fr)_68px_112px] @[700px]/tree:grid-cols-[minmax(0,1fr)_92px_104px_112px] @[900px]/tree:grid-cols-[minmax(0,1fr)_92px_104px_84px_96px_112px] @[1180px]/tree:grid-cols-[minmax(0,1fr)_104px_112px_108px_132px_104px_112px]'
const TEAM_REMIND_ROW =
  'grid min-h-9 grid-cols-[minmax(0,1fr)] items-start gap-x-3 px-3 @[520px]/tree:grid-cols-[minmax(0,1fr)_68px_112px] @[700px]/tree:grid-cols-[minmax(0,1fr)_92px_104px_112px] @[900px]/tree:grid-cols-[minmax(0,1fr)_92px_104px_84px_96px_112px] @[1180px]/tree:grid-cols-[minmax(0,1fr)_104px_112px_108px_68px_104px_104px_112px]'

const TEAM_COL: Record<keyof typeof TREE_COL, string> = {
  ...TREE_COL,
  noStatus: 'hidden @[1180px]/tree:flex',
  progress:
    'hidden @[520px]/tree:flex @[700px]/tree:col-start-3 @[700px]/tree:row-start-1 @[1180px]/tree:col-start-auto @[1180px]/tree:row-start-auto',
  noProgress: 'hidden @[520px]/tree:flex @[700px]/tree:hidden @[1180px]/tree:flex',
  bar: 'hidden @[1180px]/tree:block',
  remind: 'hidden @[1180px]/tree:flex',
  remindUnder: '@[1180px]/tree:hidden',
}

/** The same columns, as the workspace of the page has them. */
export const treeRow = (reminded = false) =>
  space.team ? (reminded ? TEAM_REMIND_ROW : TEAM_ROW) : reminded ? REMIND_ROW : TREE_ROW
export const treeCol = () => (space.team ? TEAM_COL : TREE_COL)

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
