import { PageHeadWaiting } from '../../../platform/ui/PageHeadWaiting'
import { idFrom, meetingId, type MeetingOccurrence } from '@ctws/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { useRef } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { UnsavedAsk } from '../../../platform/ui/UnsavedAsk'
import { useFormGuard } from '../../../platform/forms/useKeptForm'
import { problemText } from '../../../platform/http/api'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { DangerZone } from '../../../platform/ui/DangerZone'
import { useAccountToday } from '../../../shell/auth'
import { DeletedNotice } from '../../../shell/detail'
import { useSubjectOf } from '../../../shell/layout'
import { useForgetWhenGone, useRecordRecent } from '../../../shell/search'
import { useRegistry } from '../../../shell/registry'
import {
  type EditScope,
  cancelledQuery,
  existsQuery,
  meetingKeys,
  occurrenceQuery,
  restoreOccurrence,
  seriesNotesQuery,
  seriesQuery,
} from '../api'
import { CancelMeeting } from '../components/CancelMeeting'
import { occurrenceTo } from '../components/EarlierInSeries'
import { MeetingForm } from '../components/MeetingForm'
import { useMeetingEdit } from '../components/useMeetingEdit'
import { MEETINGS_ID } from '../logic/id'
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
  const {
    id,
    isId,
    at,
    meeting: m,
    gone,
    cancelled,
    settled,
    exists,
    reading,
    unread,
    params,
  } = addressed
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
  // Cancelled from its More menu, it can be taken back from here.
  if (!settled) return null
  if (cancelled && at) return <Cancelled id={id} at={at} />
  if (unread) return unread
  // A date can leave a series that goes on: a new rule or time, or the series ended before it.
  if (gone && at !== null && exists) return <NoMeeting id={id} at={at} />
  if (gone) return <DeletedNotice type="meeting" id={id} />
  if (!m) return reading ? <PageHeadWaiting /> : null
  return (
    <MeetingPage
      key={`${m.meetingId}@${m.recurrenceId}`}
      meeting={m}
      writing={params.get('write') === '1'}
    />
  )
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

const SCOPES: readonly EditScope[] = ['one', 'following', 'all']

/**
 * `/meetings/:id/edit`: the form, reaching as far as was chosen when Edit was pressed;
 * deleting the whole series at its foot.
 */
export function MeetingEdit() {
  const { id, isId, meeting: m, gone, unread, params } = useAddressed()
  const navigate = useNavigate()
  const asked = params.get('scope') as EditScope | null
  const scope: EditScope = m?.rrule && asked && SCOPES.includes(asked) ? asked : 'all'
  if (!isId) return <Navigate to={`/${MEETINGS_ID}`} replace />
  if (unread) return unread
  if (gone) return <DeletedNotice type="meeting" id={id} />
  if (!m) return null
  return <EditForm key={m.recurrenceId} meeting={m} scope={scope} navigate={navigate} />
}

const REACH: Record<EditScope, string> = {
  one: 'Only this one',
  following: 'This one and every one after',
  all: 'The whole series',
}

function EditForm({
  meeting: m,
  scope,
  navigate,
}: {
  meeting: MeetingOccurrence
  scope: EditScope
  navigate: ReturnType<typeof useNavigate>
}) {
  const back = () => navigate(occurrenceTo(m))
  const qc = useQueryClient()
  const gone = useRef(false)
  const edit = useMeetingEdit(m, {
    scope,
    // Gone at once to where it now is, before the occurrence it left reads as gone and takes this
    // form with it.
    moved: (to) => {
      if (to.meetingId === m.meetingId && to.recurrenceId === m.recurrenceId) return
      gone.current = true
      qc.setQueryData(meetingKeys.occurrence(to.meetingId, to.recurrenceId), to)
      navigate(occurrenceTo(to), { replace: true })
    },
    saved: () => {
      if (!gone.current) back()
    },
  })
  const guard = useFormGuard(edit.saving)
  return (
    // As tall as the page, so Delete sits at its foot under the last field.
    <div className="flex min-h-full max-w-3xl shrink-0 flex-col gap-4">
      <div data-form-head className="flex flex-col gap-1">
        <h1 tabIndex={-1} className="text-title wrap-anywhere focus:outline-none">
          Edit {m.title}
        </h1>
        {m.rrule && <p className="text-ui text-muted">Changing: {REACH[scope]}</p>}
      </div>
      <UnsavedAsk guard={guard} />
      {/* A phone's form page is the page itself, no card inside it. */}
      <div className="rounded-container border border-line bg-panel p-4 max-lg:border-0 max-lg:bg-transparent max-lg:p-0">
        <MeetingForm meeting={m} edit={edit} onCancel={() => guard.leave(back)} />
      </div>
      <DangerZone>
        <CancelMeeting meeting={m} whole onCancelled={() => navigate(`/${MEETINGS_ID}`)} />
      </DangerZone>
    </div>
  )
}
