import type { ProjectResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { BUTTON, KEY_ON_INK, PHONE_MAIN } from '../../platform/ui/buttonStyles'
import { NewIcon, type IconComponent } from '../../platform/ui/icons'
import { usePhone } from '../../platform/ui/phone'
import { Segmented } from '../../platform/ui/Segmented'
import { connectionsQuery } from '../connections/api'
import { NewMenu, useOpenNew } from '../creates'
import { useRegistry } from '../registry'
import { ReminderChip } from '../reminders'
import { ThingHead } from '../thing'
import { ArchivedLine } from './ArchivedLine'
import { PinnedWebLinks } from './PinnedWebLinks'
import { PhoneProjectDetails } from './ProjectDetails'
import { ProjectEnd } from './ProjectEnd'
import { LatestLine } from './ProjectLine'
import { LookNotSaved, ProjectLook } from './ProjectLook'
import { ProjectMore } from './ProjectMore'
import { ProjectPurpose } from './ProjectPurpose'
import { ProjectSquare } from './ProjectSquare'
import { useProjectValues } from './useProjectValues'

/** The project's main part, which its View switches (`aria-controls`). */
export const PROJECT_MAIN = 'project-main-panel'

type View = { id: string; label: string; icon?: IconComponent }

/**
 * The head of a project: its square, which a press recolours; its name; what it is for; then in one
 * line the day it should end by, its pinned web links and how much is connected to it. The inbox
 * has a name alone.
 */
export function ProjectHead({
  project,
  seenAs,
  onConnections,
}: {
  project: ProjectResponse
  /** What its page is seen as, where there is more than one way. */
  seenAs?: { views: readonly View[]; view: string; onView: (id: string) => void } | undefined
  /** Goes to what is connected to it. */
  onConnections: () => void
}) {
  const phone = usePhone()
  const navigate = useNavigate()
  const values = useProjectValues(project)
  const inbox = project.isInbox
  const isArchived = project.archivedAt !== null
  const state = isArchived && (
    <span
      data-project-archived
      className="inline-flex h-5.5 shrink-0 items-center rounded-control bg-hover px-2 text-meta font-medium text-muted"
    >
      Archived
    </span>
  )
  const purpose = !inbox && !phone && <ProjectPurpose value={values.purpose} />
  const hasPurpose = values.purpose.shown !== null
  return (
    <>
      <ThingHead
        mark={
          inbox ? (
            <ProjectSquare project={project} size={56} />
          ) : (
            <ProjectLook project={project} look={values.look} />
          )
        }
        smallMark={<ProjectSquare project={project} size={28} />}
        name={values.name}
        needsName="Give the project a name."
        beside={inbox && <InboxCount project={project} />}
        state={state}
        before={
          seenAs && (
            <Segmented
              label="View"
              segments={seenAs.views}
              current={seenAs.view}
              onPick={seenAs.onView}
              controls={PROJECT_MAIN}
            />
          )
        }
        mainMenu={
          inbox ? (
            <NewTask />
          ) : (
            <NewMenu projectName={project.name} className="shrink-0" compact={phone} />
          )
        }
        menu={<ProjectMore project={project} onDeleted={() => navigate('/projects')} />}
        under={
          inbox ? (
            <p className="text-ui text-muted">Tasks without a project.</p>
          ) : (
            hasPurpose && purpose
          )
        }
      >
        {state}
        {!hasPurpose && purpose}
        {!inbox && !phone && (
          <>
            <ProjectEnd value={values.endDate} archived={isArchived} />
            <PinnedWebLinks projectId={project.id} name={project.name} />
          </>
        )}
        <ConnectionCount project={project} onPress={onConnections} />
        <ReminderChip
          thing={{ type: 'project', id: project.id, title: project.name }}
          className="shrink-0"
        />
      </ThingHead>
      <LookNotSaved look={values.look} />
      <ArchivedLine project={project} />
      {!inbox && phone && (
        <>
          <PhoneProjectDetails project={project} values={values} />
          {/* With none, Web links are where one is added and pinned. */}
          <PinnedWebLinks projectId={project.id} name={project.name} offer={false} />
        </>
      )}
      <LatestLine latest={project.latestLine} />
    </>
  )
}

/** How much is connected to it, which a press goes to. */
function ConnectionCount({ project, onPress }: { project: ProjectResponse; onPress: () => void }) {
  const phone = usePhone()
  const all = useQuery(connectionsQuery({ type: 'project', id: project.id }))
  // Its room is there while they are read; on a phone that is a line of its own.
  if (all.isPending)
    return (
      <span aria-hidden="true" className="invisible h-5 shrink-0 text-ui">
        {!phone && '3 connections'}
      </span>
    )
  const total = all.data?.total ?? 0
  if (total === 0) return null
  return (
    <button
      type="button"
      data-connection-count
      onClick={onPress}
      className="shrink-0 rounded-small text-ui text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink max-lg:tap"
    >
      {total.toLocaleString('en-US')} {total === 1 ? 'connection' : 'connections'}
    </button>
  )
}

/** How many lines the inbox holds, beside its name. */
function InboxCount({ project }: { project: ProjectResponse }) {
  const count = useRegistry().projectCount
  return (
    count && (
      <span data-total className="text-subject font-normal text-muted tabular-nums">
        {count(project).toLocaleString('en-US')}
      </span>
    )
  )
}

/** What the inbox makes: a line. */
function NewTask() {
  const phone = usePhone()
  const openNew = useOpenNew()
  const creator = useRegistry().creates.find((c) => c.kind === 'task')
  if (!creator) return null
  return (
    <button
      type="button"
      onClick={() => openNew(creator)}
      {...(phone && { 'aria-label': 'New task' })}
      className={phone ? PHONE_MAIN : `${BUTTON.primary} shrink-0`}
    >
      <NewIcon size={phone ? 18 : 16} aria-hidden="true" />
      {phone ? 'New' : 'New task'}
      {!phone && creator.key && <kbd className={KEY_ON_INK}>N {creator.key.toUpperCase()}</kbd>}
    </button>
  )
}
