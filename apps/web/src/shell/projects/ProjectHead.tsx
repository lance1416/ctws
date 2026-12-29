import type { ProjectId, ProjectResponse } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { BlockFailed } from '../../platform/ui/Block'
import { BUTTON, ICON_BUTTON, KEY_ON_INK } from '../../platform/ui/buttonStyles'
import {
  ArchiveIcon,
  EditIcon,
  MoreIcon,
  NewIcon,
  type IconComponent,
} from '../../platform/ui/icons'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'
import { Segmented } from '../../platform/ui/Segmented'
import { useActions } from '../actions'
import { NewMenu, useOpenNew } from '../creates'
import { useRegistry } from '../registry'
import { useEveryProject } from './api'
import { ArchivedLine } from './ArchivedLine'
import { LatestLine } from './ProjectLine'
import { PinnedResources } from './PinnedResources'
import { ProjectEnd } from './ProjectEnd'
import { ProjectPurpose } from './ProjectPurpose'
import { ProjectSquare } from './ProjectSquare'
import { useArchive } from './useArchive'
import { useProjectValues } from './useProjectValues'
import { viewOf } from './viewOf'
import { ReminderChip, RemindItem } from '../reminders'

/** The project's main column, which its View switches (`aria-controls`). */
export const PROJECT_MAIN = 'project-main-panel'

type View = { id: string; label: string; icon?: IconComponent }

/** The head of a project's page. */
export function ProjectHead({
  id,
  views,
  view,
  onView,
}: {
  id: ProjectId
  views: readonly View[]
  view: string
  onView: (id: string) => void
}) {
  // Live or archived: an archived project still has its page, marked as such.
  const projects = useEveryProject()
  const project = projects.data?.find((p) => p.id === id)
  if (!project) {
    if (projects.unread) return <BlockFailed what="project" onRetry={projects.retry} />
    return projects.isSuccess ? (
      <p className="text-ui text-muted">This project is not here any more.</p>
    ) : (
      // Still being read: the head's own room, its square, its name and the pins' row, so the
      // page under it does not move when it arrives.
      <div aria-busy="true" className="flex min-w-0 flex-col gap-3.5">
        <div className="flex h-8.5 items-center gap-3">
          <span className="size-8.5 shrink-0 rounded-control bg-hover" />
          <span className="h-4 w-48 rounded-small bg-hover" />
        </div>
        <div className="h-7" />
      </div>
    )
  }
  return <OpenHead project={project} views={views} view={view} onView={onView} />
}

function OpenHead({
  project,
  views,
  view,
  onView,
}: {
  project: ProjectResponse
  views: readonly View[]
  view: string
  onView: (id: string) => void
}) {
  const id = project.id
  const { purpose, endDate } = useProjectValues(project)
  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <div className="flex min-w-0 items-start gap-3">
        {/* Its name and colour are changed on its edit page, not here. */}
        <ProjectSquare project={project} size={34} />
        {/* With no room for them beside the whole name, the controls go under it together. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex min-w-72 flex-auto items-baseline gap-2.5">
            <h1
              id="project-heading"
              tabIndex={-1}
              title={project.name}
              className="min-w-0 truncate text-title text-ink focus:outline-none"
            >
              {project.name}
            </h1>
            {project.isInbox && <InboxCount project={project} />}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {project.archivedAt && (
              <span
                data-project-archived
                className="inline-flex h-5.5 shrink-0 items-center rounded-control bg-hover px-2 text-meta font-medium text-muted"
              >
                Archived
              </span>
            )}
            <ReminderChip
              thing={{ type: 'project', id, title: project.name }}
              className="shrink-0"
            />
            {/* The inbox is a list to empty, never a board. */}
            {views.length > 1 && !project.isInbox && (
              <Segmented
                label="View"
                segments={views}
                current={view}
                onPick={onView}
                controls={PROJECT_MAIN}
              />
            )}
            {project.isInbox ? (
              <NewTask />
            ) : (
              <NewMenu projectName={project.name} className="shrink-0" />
            )}
            {/* The inbox is edited too (its name), but never archived: capture lands there. */}
            <MoreMenu
              id={id}
              name={project.name}
              archived={project.isInbox ? null : project.archivedAt !== null}
            />
          </div>
        </div>
      </div>
      {project.isInbox && <InboxLine />}
      <ArchivedLine project={project} />
      {!project.isInbox && (
        <div className="-mt-2.5 pl-11.5">
          <ProjectPurpose value={purpose} />
        </div>
      )}
      <LatestLine latest={project.latestLine} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2">
        {!project.isInbox && <ProjectEnd value={endDate} archived={project.archivedAt !== null} />}
        <PinnedResources projectId={id} name={project.name} offer={!project.isInbox} />
      </div>
    </div>
  )
}

/** How many lines the inbox holds, beside its name. */
export function InboxCount({ project }: { project: ProjectResponse }) {
  const count = useRegistry().projectCount
  return (
    count && (
      <span data-total className="text-subject font-normal text-muted tabular-nums">
        {count(project).toLocaleString('en-US')}
      </span>
    )
  )
}

export const InboxLine = () => <p className="-mt-2 text-ui text-muted">Tasks without a project.</p>

/** What the inbox makes: a line. */
export function NewTask({ phone = false }: { phone?: boolean }) {
  const openNew = useOpenNew()
  const creator = useRegistry().creates.find((c) => c.kind === 'task')
  return creator ? (
    <button
      type="button"
      onClick={() => openNew(creator)}
      {...(phone && { 'aria-label': 'New task' })}
      className={phone ? `${ICON_BUTTON} size-11 shrink-0` : `${BUTTON.primary} shrink-0`}
    >
      <NewIcon size={phone ? 22 : 16} aria-hidden="true" />
      {!phone && 'New task'}
      {!phone && creator.key && <kbd className={KEY_ON_INK}>N {creator.key.toUpperCase()}</kbd>}
    </button>
  ) : null
}

/**
 * What else can be done to the project: edit it, where delete is too; archive, which hides it from
 * the rail and the live lists but keeps everything, and is undone from the same menu. `archived`
 * null: the inbox, which is never archived.
 */
export function MoreMenu({
  id,
  name,
  archived,
}: {
  id: ProjectId
  name: string
  archived: boolean | null
}) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const main = useRegistry().projectMain
  const more = (archived !== null && main?.more) || []
  const [sheet, setSheet] = useState<number | null>(null)
  const Sheet = sheet === null ? null : (more[sheet]?.Sheet ?? null)
  const archive = useArchive(id, name)
  const edit = () => void navigate(`/projects/${id}/edit${viewOf(params)}`)
  useActions(() => ({
    at: 'page',
    title: 'On this project',
    actions: [
      { id: 'project.edit', label: 'Edit project', icon: EditIcon, on: name, run: edit },
      ...more.map((m, i) => ({
        id: `project.more:${m.label}`,
        label: m.label,
        icon: m.icon,
        on: name,
        run: () => setSheet(i),
      })),
      ...(archived === null || archive.isPending
        ? []
        : [
            {
              id: 'project.archive',
              label: archived ? 'Unarchive' : 'Archive',
              icon: ArchiveIcon,
              on: name,
              run: () => archive.set(!archived),
            },
          ]),
    ],
  }))
  return (
    <div className="flex shrink-0">
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger aria-label="More" className={ICON_BUTTON}>
          <MoreIcon size={16} aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <MenuContent align="end" sideOffset={6} className={MENU_SURFACE}>
            <RemindItem thing={{ type: 'project', id, title: name }} />
            <DropdownMenu.Item onSelect={edit} className={MENU_ITEM}>
              Edit project
            </DropdownMenu.Item>
            {more.map((m, i) => (
              <DropdownMenu.Item key={m.label} onSelect={() => setSheet(i)} className={MENU_ITEM}>
                {m.label}
              </DropdownMenu.Item>
            ))}
            {archived !== null && (
              <DropdownMenu.Item
                onSelect={() => archive.set(!archived)}
                disabled={archive.isPending}
                className={MENU_ITEM}
              >
                {archived ? 'Unarchive' : 'Archive'}
              </DropdownMenu.Item>
            )}
          </MenuContent>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {Sheet && <Sheet projectId={id} onClose={() => setSheet(null)} />}
    </div>
  )
}
