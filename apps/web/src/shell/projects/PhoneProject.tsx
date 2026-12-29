import type { ProjectId } from '@ctws/contracts'
import { Link } from 'react-router-dom'
import { BlockFailed } from '../../platform/ui/Block'
import { BackIcon } from '../../platform/ui/icons'
import { useRegistry } from '../registry'
import { useEveryProject } from './api'
import { ArchivedLine } from './ArchivedLine'
import { InboxCount, InboxLine, MoreMenu, NewTask } from './ProjectHead'
import { NewMenu } from '../creates'
import { LatestLine } from './ProjectLine'
import { PinnedResources } from './PinnedResources'
import { MentionedWithoutAt } from '../unlinked'
import { ProjectLinked } from './ProjectLinked'
import { ProjectSquare } from './ProjectSquare'
import { ReminderChip } from '../reminders'

/**
 * A project on a phone: its pinned resources without their digits; its tree, the one view; then
 * what is linked to it, a block a row.
 */
export function PhoneProject({ id }: { id: ProjectId }) {
  const registry = useRegistry()
  const main = registry.projectMain
  const projects = useEveryProject()
  const project = projects.data?.find((p) => p.id === id)
  if (!project)
    return projects.unread ? <BlockFailed what="project" onRetry={projects.retry} /> : null
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-h-11 items-center gap-1">
        <Link
          to="/projects"
          className="-ml-1 flex min-h-11 flex-1 items-center gap-1 text-prose text-task-t"
        >
          <BackIcon size={20} aria-hidden="true" />
          Projects
        </Link>
        {/* What can belong to it, made in it. */}
        {project.isInbox ? (
          <NewTask phone />
        ) : (
          <NewMenu projectName={project.name} className="shrink-0" compact />
        )}
        <MoreMenu
          id={id}
          name={project.name}
          archived={project.isInbox ? null : project.archivedAt !== null}
        />
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <ProjectSquare project={project} size={34} />
        <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
          <h1
            id="project-heading"
            tabIndex={-1}
            className="min-w-0 truncate text-title text-ink focus:outline-none"
          >
            {project.name}
          </h1>
          {project.isInbox && <InboxCount project={project} />}
        </div>
        {project.archivedAt && (
          <span className="inline-flex h-5.5 shrink-0 items-center rounded-control bg-hover px-2 text-meta font-medium text-muted">
            Archived
          </span>
        )}
        <ReminderChip thing={{ type: 'project', id, title: project.name }} className="shrink-0" />
      </div>
      {project.isInbox && <InboxLine />}
      <ArchivedLine project={project} />
      <LatestLine latest={project.latestLine} />
      <PinnedResources projectId={id} name={project.name} offer={!project.isInbox} />
      {main && (
        <section aria-label={main.moduleLabel} data-panel={main.moduleLabel} className="min-w-0">
          {main.Phone ? (
            <main.Phone projectId={id} />
          ) : (
            <main.Component projectId={id} view={main.views[0].id} />
          )}
        </section>
      )}
      <ProjectLinked projectId={id} columns={1} beside={false} />
      <MentionedWithoutAt of={{ type: 'project', id }} />
    </div>
  )
}
