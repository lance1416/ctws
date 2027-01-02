import type { Deletion } from '@ctws/contracts'
import { useId, useRef, useState } from 'react'
import { dayPhrase, ymd } from '../../platform/time/dates'
import { ActionMenu, ActionSheet } from '../../platform/ui/ActionMenu'
import { Button } from '../../platform/ui/Button'
import { GATED } from '../../platform/ui/buttonStyles'
import { DeleteIcon, RestoreIcon } from '../../platform/ui/icons'
import { OneLine } from '../../platform/ui/OneLine'
import { usePhone } from '../../platform/ui/phone'
import { useAccountToday, useTimeZone } from '../auth'
import type { ListHead } from '../lists'
import { DoneBy } from '../teams/MadeBy'
import { DeletedMark } from './DeletedMark'
import { isSoon, leftWords, whatWords } from './words'

/**
 * Lookups, not templates: Tailwind only emits classes it can see. A team's list has one column more,
 * so where it is not at its full width a row says the rest under the name.
 */
const COLS = {
  own: 'grid-cols-[minmax(0,1.1fr)_minmax(0,1.2fr)_6rem_4.5rem_8.5rem]',
  owner:
    'grid-cols-[minmax(0,1fr)_auto] @min-[880px]/table:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)_8rem_5rem_4.5rem_8.5rem]',
  member:
    'grid-cols-[minmax(0,1fr)_auto] @min-[880px]/table:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)_8rem_5rem_4.5rem_5.5rem]',
}
/** Only a reader hears the head of a column that is under the name. */
const UNDER = '@max-[879px]/table:sr-only'

/** Whose list it is: the person's own, or a team's, where only its owner deletes for ever. */
export type DeletedOf = keyof typeof COLS

export function deletedTable(of: DeletedOf): { cols: string; heads: readonly ListHead[] } {
  const shows = of === 'own' ? undefined : UNDER
  return {
    cols: COLS[of],
    heads: [
      ['Name'],
      ['What', shows],
      ...(of === 'own' ? [] : [['By', shows] as const]),
      ['Deleted', shows],
      ['Left', shows],
      ['Actions', undefined, true],
    ],
  }
}

/** What of a row takes the focus once another row has gone. */
export const RESTORE = 'data-restore'
export const MORE = 'data-more'

/** One deleted thing: what it was, how long it can still come back, and Restore. */
export function DeletionRow(row: {
  deletion: Deletion
  of: DeletedOf
  /** Being brought back. */
  busy: boolean
  onRestore: (row: HTMLElement | null) => void
  onForEver: (row: HTMLElement | null) => void
}) {
  const zone = useTimeZone()
  const today = useAccountToday()
  const { deletion: d } = row
  const says = {
    what: whatWords(d, today),
    day: dayPhrase(ymd(new Date(d.deletedAt), zone), today),
    left: leftWords(d.daysLeft),
    tone: isSoon(d.daysLeft) ? 'font-medium text-warn-t' : 'text-muted',
  }
  const Row = usePhone() ? DeletionCard : DeletionLine
  return <Row {...row} says={says} />
}

type Drawn = Parameters<typeof DeletionRow>[0] & {
  says: { what: string; day: string; left: string; tone: string }
}

const forEver = (run: () => void) =>
  ({ label: 'Delete for ever…', icon: DeleteIcon, danger: true, run }) as const

function RestoreButton({
  name,
  busy,
  onPress,
  className,
}: {
  name: string
  busy: boolean
  onPress: () => void
  className: string
}) {
  return (
    <Button
      look="small"
      aria-label={`Restore ${name}`}
      aria-disabled={busy}
      onClick={() => {
        if (!busy) onPress()
      }}
      className={`${className} ${GATED}`}
      {...{ [RESTORE]: '' }}
    >
      <RestoreIcon size={14} aria-hidden="true" className="max-lg:hidden" />
      Restore
    </Button>
  )
}

function DeletionLine({ deletion: d, of, says, busy, onRestore, onForEver }: Drawn) {
  const at = useRef<HTMLDivElement>(null)
  const own = of === 'own'
  return (
    <div
      ref={at}
      role="row"
      data-deletion={d.id}
      className={`grid min-h-11 items-center gap-x-3 border-b border-line px-3 text-ui last:border-b-0 hover:bg-hover ${own ? '' : '@max-[879px]/table:py-1.5'} ${COLS[of]}`}
    >
      <span role="rowheader" className="flex min-w-0 items-center gap-2.5">
        <DeletedMark deletion={d} />
        <OneLine className="font-medium text-ink">{d.title}</OneLine>
      </span>
      <span
        className={
          own
            ? 'contents'
            : 'col-start-1 row-start-2 flex min-w-0 flex-wrap items-center gap-x-4 pl-8.5 @max-[879px]/table:text-meta @min-[880px]/table:contents'
        }
      >
        <span role="cell" className="flex min-w-0">
          <OneLine className="text-muted">{says.what}</OneLine>
        </span>
        {!own && (
          <span role="cell" className="flex min-w-0">
            {d.by && <DoneBy who={d.by} />}
          </span>
        )}
        <span role="cell" className="text-muted">
          {says.day}
        </span>
        <span role="cell" className={says.tone}>
          {says.left}
          {!own && d.daysLeft > 0 && <span className="@min-[880px]/table:hidden"> left</span>}
        </span>
      </span>
      <span
        role="cell"
        className={`flex items-center justify-end gap-1 ${own ? '' : '@max-[879px]/table:col-start-2 @max-[879px]/table:row-span-2 @max-[879px]/table:row-start-1'}`}
      >
        <RestoreButton
          name={d.title}
          busy={busy}
          onPress={() => onRestore(at.current)}
          className="bg-panel lg:h-7 lg:px-2.5"
        />
        {of !== 'member' && (
          <span {...{ [MORE]: '' }} className="contents">
            <ActionMenu
              label={`More for ${d.title}`}
              about={{ title: d.title }}
              groups={[[forEver(() => onForEver(at.current))]]}
            />
          </span>
        )}
      </span>
    </div>
  )
}

/** On a phone the row is the way to what else can be done with it, where there is anything. */
function DeletionCard({ deletion: d, of, says, busy, onRestore, onForEver }: Drawn) {
  const at = useRef<HTMLLIElement>(null)
  const about = useId()
  const [open, setOpen] = useState(false)
  const card = 'flex min-h-15 min-w-0 flex-1 items-center gap-3 py-2 pl-3 text-left'
  const words = (
    <>
      <DeletedMark deletion={d} />
      <span className="flex min-w-0 flex-col">
        <span className="line-clamp-2 text-row-head wrap-anywhere text-ink">{d.title}</span>
        <span id={about} className="flex min-w-0 flex-col text-meta text-muted">
          <span className="line-clamp-2 wrap-anywhere">{says.what}</span>
          {d.by && (
            <span className="flex min-w-0 py-0.5">
              <DoneBy who={d.by} />
            </span>
          )}
          <span className="flex gap-3">
            <span>{says.day}</span>
            <span className={says.tone}>
              {says.left}
              {d.daysLeft > 0 && ' left'}
            </span>
          </span>
        </span>
      </span>
    </>
  )
  return (
    <li
      ref={at}
      data-deletion={d.id}
      className="flex items-center gap-2 border-b border-line pr-3 last:border-b-0"
    >
      {of === 'member' ? (
        <div className={card}>{words}</div>
      ) : (
        <button
          type="button"
          aria-label={`More for ${d.title}`}
          aria-describedby={about}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className={`${card} active:bg-hover`}
          {...{ [MORE]: '' }}
        >
          {words}
        </button>
      )}
      <RestoreButton
        name={d.title}
        busy={busy}
        onPress={() => onRestore(at.current)}
        className="min-h-11"
      />
      {open && (
        <ActionSheet
          about={{ mark: <DeletedMark deletion={d} />, title: d.title, says: says.what }}
          groups={[[forEver(() => onForEver(at.current))]]}
          onClose={() => setOpen(false)}
        />
      )}
    </li>
  )
}
