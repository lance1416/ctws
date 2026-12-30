import { PageHeadWaiting } from '../../../platform/ui/PageHeadWaiting'
import { idFrom, meetingId, type MeetingOccurrence } from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom'
import { problemText } from '../../../platform/http/api'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { useAccountToday } from '../../../shell/auth'
import { DeletedNotice } from '../../../shell/detail'
import { PhoneBar, useSubjectOf } from '../../../shell/layout'
import { useForgetWhenGone, useRecordRecent } from '../../../shell/search'
import { useRegistry } from '../../../shell/registry'
import {
  cancelledQuery,
  existsQuery,
  meetingKeys,
  occurrenceQuery,
  restoreOccurrence,
  seriesNotesQuery,
  seriesQuery,
} from '../api'
import { occurrenceTo } from '../components/EarlierInSeries'
import { type AtLine, MEETINGS_ID, occurrencePath } from '../logic/id'
import { MeetingPage } from './MeetingPage'

/**
 * The occurrence the address names (`/meetings/<id>?at=<occurrence>`), or the series' next when it
 * names none; and whether it is gone.
 */
function useAddressed() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const today = useAccountToday()
  // Only an id is asked about: `/meetings/new` names no meeting (a new one is made in a dialog).
  const isId = meetingId.safeParse(id).success
  const series = idFrom(meetingId, id)
  const at = params.get('at')
  const one = useQuery({ ...occurrenceQuery(series, at ?? ''), enabled: isId && at !== null })
  const next = useQuery({ ...seriesQuery(series, today), enabled: isId && at === null })
  const read = at === null ? next : one
  const gone = read.isSuccess && !read.data
  // Not there: cancelled from its More menu, it can be taken back, by its own address too.
  const cancelled = useQuery({ ...cancelledQuery(series, at ?? ''), enabled: gone && at !== null })
  const there = useQuery({ ...existsQuery(series), enabled: gone && at !== null })
  return {
    id,
    isId,
    at,
    meeting: read.data ?? null,
    gone,
    cancelled: cancelled.data === true,
    exists: there.data === true,
    // Until it is known which, nothing is said.
    settled:
      !gone ||
      at === null ||
      ((cancelled.isSuccess || cancelled.isError) && (there.isSuccess || there.isError)),
    reading: read.isPending,
    // Not there, but it could not be asked what became of it: nothing is said of that.
    unread: [read, cancelled, there].some(isUnread) ? (
      <BlockFailed
        what="meeting"
        onRetry={() => [read, cancelled, there].forEach((r) => isUnread(r) && void r.refetch())}
      />
    ) : null,
    params,
  }
}

/** `/meetings/:id`: one occurrence's page, or what happened to it. */
export function Meeting() {
  const addressed = useAddressed()
  const { id, isId, at, meeting: m, gone, params } = addressed
  const opened = useLocation().state as AtLine | null
  useForgetWhenGone('meeting', id, gone && at === null)
  useSubjectOf(
    m ? { type: 'meeting', id: m.meetingId, title: m.title, projectId: m.projectId } : null,
  )
  useRecordRecent(
    m
      ? {
          type: 'meeting',
          id: m.meetingId,
          title: m.title,
          to: `/${MEETINGS_ID}/${m.meetingId}`,
          kind: 'Meeting',
        }
      : null,
  )
  if (!isId) return <Navigate to={`/${MEETINGS_ID}`} replace />
  if (m && !gone)
    return (
      <MeetingPage
        key={`${m.meetingId}@${m.recurrenceId}`}
        meeting={m}
        writing={params.get('write') === '1'}
        line={opened?.line}
      />
    )
  return (
    <>
      <PhoneBar />
      <NotThere {...addressed} />
    </>
  )
}

/** In the place of a meeting: what became of it, or that it is still being read. */
function NotThere({
  id,
  at,
  gone,
  cancelled,
  settled,
  exists,
  reading,
  unread,
}: ReturnType<typeof useAddressed>) {
  if (!settled) return <PageHeadWaiting />
  // Cancelled from its More menu, it can be taken back from here.
  if (cancelled && at) return <Cancelled id={id} at={at} />
  if (unread) return unread
  // A date can leave a series that goes on: a new rule or time, or the series ended before it.
  if (gone && at !== null && exists) return <NoMeeting id={id} at={at} />
  if (gone) return <DeletedNotice type="meeting" id={id} />
  return reading ? <PageHeadWaiting /> : null
}

/** The note written on one date of a series, when there is one: the way to it from its page. */
function NoteLink({ id, at }: { id: string; at: string }) {
  const registry = useRegistry()
  const notes = useQuery(seriesNotesQuery(idFrom(meetingId, id)))
  const note = notes.data?.find((n) => n.anchor?.occurrenceId === at)
  return (
    note && (
      <Link to={registry.relationFor('note').to(note.id)} className={BUTTON.secondary}>
        Open its notes
      </Link>
    )
  )
}

/** A date the series no longer has a meeting on. */
function NoMeeting({ id, at }: { id: string; at: string }) {
  return (
    <div role="status" className="flex flex-col items-start gap-3 py-6">
      <h1 className="text-subject text-ink">No meeting on this date</h1>
      <div className="flex gap-2">
        <NoteLink id={id} at={at} />
        <Link to={`/${MEETINGS_ID}/${id}`} className={BUTTON.secondary}>
          See the next one
        </Link>
      </div>
    </div>
  )
}

/** One occurrence just cancelled: said so, with the way to take it back. */
function Cancelled({ id, at }: { id: string; at: string }) {
  const navigate = useNavigate()
  const restore = useMutation({
    mutationFn: () => restoreOccurrence(idFrom(meetingId, id), at),
    meta: { changes: ['meeting'], awaits: [meetingKeys.all], ownsError: true },
    onSuccess: (back: MeetingOccurrence) => navigate(occurrenceTo(back), { replace: true }),
  })
  return (
    <div role="status" className="flex flex-col items-start gap-3 py-6">
      <h1 className="text-subject text-ink">This one is cancelled</h1>
      <p className="text-ui text-muted">The rest of the series is as it was.</p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={restore.isPending}
          onClick={() => restore.mutate()}
          className={BUTTON.primary}
        >
          Take it back
        </button>
        <NoteLink id={id} at={at} />
        <button
          type="button"
          onClick={() => navigate(`/${MEETINGS_ID}/${id}`)}
          className={BUTTON.secondary}
        >
          See the next one
        </button>
      </div>
      {restore.isError && (
        <p role="alert" className="text-ui text-stop-t">
          {problemText(restore.error)}
        </p>
      )}
    </div>
  )
}

/** `/meetings/:id/edit`, as it was kept somewhere: its page, where it is changed now. */
export function MeetingEditGone() {
  const { id = '' } = useParams()
  const at = useSearchParams()[0].get('at')
  return <Navigate to={occurrencePath(id, at)} replace />
}
