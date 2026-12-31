import { api, type ObjectType, type TombstoneResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { call } from '../../platform/http/api'
import { isGone } from '../../platform/http/gone'
import { fullDay, shortDay, unbroken, ymd } from '../../platform/time/dates'
import { Button } from '../../platform/ui/Button'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { DeleteIcon, RestoreIcon } from '../../platform/ui/icons'
import { OneLine } from '../../platform/ui/OneLine'
import { Waiting } from '../../platform/ui/Waiting'
import { useAccountToday, useTimeZone } from '../auth/useMe'
import { useRestoreHere } from '../deletions'
import { PLACES } from '../layout/places'
import { useEveryProject } from '../projects/api'
import { ProjectSquare } from '../projects/ProjectSquare'
import { useRegistry } from '../registry'
import { KIND_WORDS } from '../search/view'

/**
 * Something that no longer exists: an old address gives the whole
 * main area to what happened. When it was deleted and where it was, read from what the deletion
 * left, with Restore while it can come back, and the way to what held it. With nothing left to
 * read, it still says it was deleted.
 */
export function DeletedNotice({ type, id }: { type: ObjectType; id: string }) {
  const zone = useTimeZone()
  const today = useAccountToday()
  const stone = useQuery({
    queryKey: ['tombstones', type, id],
    queryFn: ({ signal }) => call(api.tombstones.get, { params: { type, id } }, { signal }),
    retry: false,
    // Deleted again later, it says that, not the last time.
    gcTime: 0,
  })
  const kind = KIND_WORDS[type].one.toLocaleLowerCase()
  if (stone.isPending) return <Waiting />
  const found = stone.data
  const until = found?.restore && unbroken(fullDay(ymd(new Date(found.restore.until), zone)))
  return (
    <div
      role="alert"
      data-deleted-notice
      className="flex max-w-xl flex-col items-start gap-2 rounded-container border border-line bg-panel p-5"
    >
      <span className="inline-grid size-8 place-items-center rounded-control bg-hover text-muted">
        <DeleteIcon size={16} aria-hidden="true" />
      </span>
      <h2 className="text-subject text-ink">
        {!found && stone.isError && !isGone(stone.error)
          ? `Couldn’t find out what happened to this ${kind}`
          : found
            ? `This ${kind} was deleted on ${shortDay(ymd(new Date(found.deletedAt), zone), today)}`
            : `This ${kind} was deleted`}
      </h2>
      {/* Deleted for ever, it has no name any more. */}
      {found?.title && <p className="text-ui wrap-anywhere text-muted">“{found.title}”</p>}
      {found?.restore?.with ? (
        <p className="text-ui wrap-anywhere text-muted">
          {withWords(found.restore.with)} You can do this until {until}.
        </p>
      ) : (
        found && <Was stone={found}>{until && `You can get it back until ${until}.`}</Was>
      )}
      <div className="mt-1.5 flex max-w-full flex-wrap gap-2 max-lg:w-full max-lg:flex-col">
        {found?.restore && (
          <RestoreHere
            restore={found.restore}
            title={found.title}
            onFailed={() => void stone.refetch()}
          />
        )}
        <WayOn type={type} stone={found} />
      </div>
    </div>
  )
}

/** Where it was, by name, then how long it can come back. */
function Was({ stone: { place }, children }: { stone: TombstoneResponse; children: ReactNode }) {
  const project = useEveryProject().data?.find((p) => p.id === place.projectId)
  const where = [place.projectName, ...place.path].filter(Boolean).join(' / ')
  if (!where && !children) return null
  return (
    <p className="text-ui wrap-anywhere text-muted">
      {where && (
        <>
          It was in{' '}
          {project && <ProjectSquare project={project} className="mr-1 -mb-1 align-baseline" />}
          {where}
          {children ? '. ' : ''}
        </>
      )}
      {children}
    </p>
  )
}

/** Deleted with another, it comes back with that one, and with all that went with it. */
function withWords({ type, title }: { type: ObjectType; title: string }): string {
  const all =
    type === 'project' ? ' and all its tasks' : type === 'task' ? ' and all its subtasks' : ''
  return `It was deleted with ${title}. Restore brings back ${title}${all}.`
}

function RestoreHere({
  restore,
  title,
  onFailed,
}: {
  restore: NonNullable<TombstoneResponse['restore']>
  title: string
  onFailed: () => void
}) {
  const bringBack = useRestoreHere()
  const [busy, setBusy] = useState(false)
  return (
    <Button
      look="primary"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        void bringBack({
          id: restore.deletionId,
          name: restore.with?.title ?? title,
          onFailed: () => {
            setBusy(false)
            onFailed()
          },
        })
      }}
      className="min-w-0 max-lg:w-full max-lg:justify-center"
    >
      <RestoreIcon size={14} aria-hidden="true" className="shrink-0" />
      <OneLine>{restore.with ? `Restore ${restore.with.title}` : 'Restore'}</OneLine>
    </Button>
  )
}

/** The way to what held it; where nothing did, or that went too, to its kind's overview. */
function WayOn({ type, stone }: { type: ObjectType; stone: TombstoneResponse | undefined }) {
  const registry = useRegistry()
  const overview = PLACES.find((p) => p.kind === type)
  const place = stone && stone.title !== '' && !stone.restore?.with ? stone.place : null
  const to =
    place?.parentType && place.parentId
      ? {
          to: registry.relationFor(place.parentType).to(place.parentId),
          label: place.path.at(-1) ?? KIND_WORDS[place.parentType].one,
        }
      : place?.projectId
        ? { to: `/projects/${place.projectId}`, label: place.projectName ?? 'its project' }
        : overview
  if (!to) return null
  return (
    <Link to={to.to} className={`${BUTTON.secondary} min-w-0 max-lg:w-full max-lg:justify-center`}>
      <OneLine>{`Open ${to.label}`}</OneLine>
    </Link>
  )
}
