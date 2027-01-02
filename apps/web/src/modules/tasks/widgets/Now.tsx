import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { space } from '../../../platform/http/space'
import { AllOfThem } from '../../../platform/ui/AllOfThem'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { usePhone } from '../../../platform/ui/phone'
import { useAllHere } from '../../../platform/ui/useAllHere'
import { FlagIcon, GoOnIcon, InProgressIcon, ToDoIcon } from '../../../platform/ui/icons'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { BackFromCard } from '../../../shell/webLinks'
import { Offer, useRowsThatFit } from '../../../shell/workbench'
import { readyQuery, todayQuery } from '../api'
import { LATE_TASKS, useLateCount } from '../hooks/useLate'
import { useTaskActions } from '../hooks/useTaskActions'
import { nowRows } from '../logic/nowRows'
import { offeredReady, todaySegments } from '../logic/today'
import { DoneButton, DueChip, PathAndPerson, TaskPath, TitleOver } from '../pages/today/TaskLine'
import { PersonTag } from '../components/TaskPerson'
import { RowAction } from '../components/RowAction'

/** Where Now has no height of its own (one column, on a phone): this many rows. */
const ROWS_UNFIXED = 9
/** One row of two lines; and what is not rows: a caption over each list shown, and the gap. */
const ROW_PX = 50
const CAPTION_PX = 22
const GAP_PX = 10

/**
 * Status, title over where it sits, its deadline, what to do: Today's columns, a little narrower.
 * Both lists share them, so the last is as wide as Start, the widest thing in it.
 */
const ROW = `grid min-h-9.5 ${
  // A team's rows have whose it is before the deadline; on a phone it is on the second line.
  space.team
    ? 'grid-cols-[16px_minmax(0,1fr)_104px_112px_56px]'
    : 'grid-cols-[16px_minmax(0,1fr)_112px_56px]'
} items-center gap-x-3 rounded-control px-3 py-1.5 hover:bg-hover max-lg:grid-cols-[16px_minmax(0,1fr)_auto]`
const CAPTION = 'px-3 pb-1.5 text-overline text-muted uppercase'

const opens = (t: { id: string; projectId: string }) => `/projects/${t.projectId}?task=${t.id}`

/** How many are late, to the late tasks. */
function LateTag({ count }: { count: number }) {
  return (
    <Link
      to={LATE_TASKS}
      className="inline-flex h-6 items-center gap-1.5 rounded-control bg-stop-bg px-2 font-medium text-stop-t max-lg:tap"
    >
      <FlagIcon size={12} aria-hidden="true" />
      {count} late
    </Link>
  )
}

/**
 * Now on the workbench: coming back from a web link, then the leaves in progress, each with the
 * tick that finishes it, then the leaves ready to start, each with Start; as many as the place
 * holds, shared by `nowRows`. A list with nothing in it is left out.
 */
export function NowWidget() {
  const today = useAccountToday()
  const timeZone = useTimeZone()
  const listed = useQuery(todayQuery(today))
  const ready = useQuery(readyQuery(today))
  const actions = useTaskActions()
  const inProgress = todaySegments(listed.data ?? []).inProgress.filter((t) => !t.children)
  const startable = offeredReady(ready.data ?? [], listed.data ?? [])
  const lists = (inProgress.length > 0 ? 1 : 0) + (startable.length > 0 ? 1 : 0)
  // What is left after the captions is rows, shared between the two lists.
  const [measured, rows] = useRowsThatFit(
    ROW_PX,
    ROWS_UNFIXED,
    lists * CAPTION_PX + (lists === 2 ? GAP_PX : 0),
    true,
  )
  const total = inProgress.length + startable.length
  // A phone's Today has no Ready to start: the rest opens here, not there.
  const phone = usePhone()
  const Under = phone ? PathAndPerson : TaskPath
  const here = useAllHere(total)
  const fits = nowRows(rows, inProgress.length, startable.length)
  const more = fits.inProgress + fits.ready < total
  const share =
    phone && here.whole ? { inProgress: inProgress.length, ready: startable.length } : fits
  const working = inProgress.slice(0, share.inProgress)
  const next = startable.slice(0, share.ready)
  const failed = isUnread(listed) || isUnread(ready)
  const late = useLateCount()

  return (
    <div ref={here.place} className="flex flex-col *:min-h-0 *:flex-1">
      <Block
        badge={{ icon: InProgressIcon, tint: 'bg-go-bg text-go' }}
        title="Now"
        {...(late ? { count: <LateTag count={late} /> } : {})}
        actions={more && (phone ? here.button : <AllOfThem to="/today" count={total} />)}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
          <BackFromCard />
          {failed ? (
            <BlockFailed
              what="tasks"
              onRetry={() => {
                void listed.refetch()
                void ready.refetch()
              }}
            />
          ) : !listed.data || !ready.data ? (
            <SkeletonRows rows={4} />
          ) : (
            <div ref={measured} className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
              {lists === 0 && (
                <div className="flex flex-col items-start gap-2.5 px-3">
                  <p className="text-ui text-muted">Nothing in progress or ready to start.</p>
                  <Offer kind="task" label="New task" />
                </div>
              )}
              {inProgress.length > 0 && (
                <section aria-label="In progress" className="flex flex-col">
                  <h3 className={CAPTION}>
                    In progress <span className="ml-1.5 tabular-nums">{inProgress.length}</span>
                  </h3>
                  <ul>
                    {working.map((t) => (
                      <li key={t.id} data-now-working={t.id} className={ROW}>
                        <InProgressIcon size={16} className="text-go" />
                        {/* On a phone the title's press is 44 tall, reaching over the line under it. */}
                        <TitleOver
                          title={
                            <Link
                              to={opens(t)}
                              className="max-w-full truncate text-ui font-medium text-ink max-lg:-my-3 max-lg:min-w-11 max-lg:py-3"
                            >
                              {t.title}
                            </Link>
                          }
                          under={<Under task={t} person={t.assignee} />}
                        />
                        {!phone && <PersonTag person={t.assignee} />}
                        <DueChip dueAt={t.dueAt} today={today} timeZone={timeZone} />
                        <span className="justify-self-end">
                          <DoneButton
                            id={t.id}
                            title={t.title}
                            onDone={() => actions.setStatus(t.id, 'done')}
                          />
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {startable.length > 0 && (
                <section aria-label="Ready to start" className="flex flex-col">
                  <h3 className={CAPTION}>
                    Ready to start <span className="ml-1.5 tabular-nums">{startable.length}</span>
                  </h3>
                  <ul>
                    {next.map((t) => (
                      <li key={t.id} data-now-ready={t.id} className={ROW}>
                        <ToDoIcon size={16} aria-hidden="true" className="text-muted" />
                        <TitleOver
                          title={
                            <Link
                              to={opens(t)}
                              className="max-w-full truncate text-ui text-ink max-lg:-my-3 max-lg:min-w-11 max-lg:py-3"
                            >
                              {t.title}
                            </Link>
                          }
                          under={
                            <Under
                              task={{ ...t, parentTitle: t.path.at(-1)?.title ?? null }}
                              person={t.assignee}
                            />
                          }
                        />
                        {!phone && <PersonTag person={t.assignee} />}
                        <DueChip dueAt={t.dueAt} today={today} timeZone={timeZone} />
                        <RowAction
                          label={`Start “${t.title}”`}
                          onPress={() => actions.setStatus(t.id, 'in_progress')}
                          className="justify-self-end"
                        >
                          Start
                        </RowAction>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
          <Link
            to="/today"
            className="mt-auto flex shrink-0 items-center gap-1.5 px-3 text-ui text-muted hover:text-ink max-lg:min-h-11"
          >
            <span className="flex-1">Everything for today is in Today</span>
            <GoOnIcon size={16} aria-hidden="true" />
          </Link>
        </div>
      </Block>
    </div>
  )
}
