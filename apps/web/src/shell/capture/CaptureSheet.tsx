import type { ProjectId, ProjectResponse, TaskId } from '@ctws/contracts'
import { useState, type ComponentProps, type ReactNode } from 'react'
import { CaptureLine } from './CaptureLine'
import { radioKeys } from '../../platform/ui/choiceKeys'
import { BottomSheet } from '../../platform/ui/BottomSheet'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { InboxIcon, type PinIcon } from '../../platform/ui/icons'
import { OutOfTeamBox } from '../../platform/ui/OutOfTeam'
import { MoveToProject } from '../projects/MoveToProject'
import { ProjectSquare } from '../projects/ProjectSquare'
import { KINDS, type Kind } from './kinds'

/** Where a line lands, as the sheet holds it: a project, and a task in it when one was picked. */
export type Landing = { projectId: ProjectId | null; parent: { id: TaskId; title: string } | null }

/**
 * The capture box on a phone, with the same rules as the desk's; where it lands is Move to… full
 * screen. Add keeps it open and empty for the next line.
 */
export function CaptureSheet({
  line,
  days,
  kind,
  other,
  savedIn,
  setKind,
  landing,
  setLanding,
  landingName,
  inbox,
  projects,
  canAdd,
  onAdd,
  onClose,
  landed,
  status,
}: {
  /** The line itself, read as on a desk. */
  line: Omit<ComponentProps<typeof CaptureLine>, 'look' | 'boxLook' | 'rows'>
  /** A task's dates, and the repeat read from the line; nothing for a reading. */
  days: ReactNode
  kind: Kind
  /** The kind there is beside a task. */
  other: Kind | null
  /** The workspace it goes to; nothing for an account without a team. */
  savedIn: ReactNode
  setKind: (kind: Kind) => void
  landing: Landing
  setLanding: (landing: Landing) => void
  /** Where it lands when no project is picked ("Inbox", "To read"). */
  landingName: string
  inbox: ProjectResponse | undefined
  projects: readonly ProjectResponse[]
  canAdd: boolean
  onAdd: () => void
  onClose: () => void
  /** Where the last line went, said in the sheet's head: what is under it stays in its place. */
  landed: ReactNode
  /** Why nothing can be added, or the last line was not. */
  status: ReactNode
}) {
  const [where, setWhere] = useState(false)
  const project = landing.projectId ? projects.find((p) => p.id === landing.projectId) : undefined
  const KindIcon = KINDS[kind].icon
  const chip =
    'inline-flex h-11 min-w-0 items-center gap-1.5 rounded-control px-2.5 text-ui font-medium'
  return (
    <BottomSheet
      title="Capture"
      onClose={onClose}
      initialFocus={line.box}
      about={landed}
      aboutBeside
    >
      <div className="flex flex-col gap-3 px-4 pt-1 pb-4">
        <OutOfTeamBox />
        <CaptureLine
          {...line}
          rows={3}
          look="min-h-24 rounded-container border px-3 py-2.5 text-prose"
          boxLook="resize-none border-line-strong bg-panel placeholder:text-muted"
        />
        {other && (
          <div
            role="radiogroup"
            onKeyDown={radioKeys}
            aria-label="Kind"
            className="grid grid-cols-2 rounded-container bg-hover p-0.5"
          >
            <Segment on={kind === 'task'} onClick={() => setKind('task')} icon={KINDS.task.icon}>
              {KINDS.task.label}
            </Segment>
            <Segment on={kind === other} onClick={() => setKind(other)} icon={KINDS[other].icon}>
              {KINDS[other].label}
            </Segment>
          </div>
        )}
        {days && <div className="flex flex-wrap gap-2">{days}</div>}
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-ui whitespace-nowrap text-muted">Goes to</span>
          {savedIn}
          <button
            type="button"
            onClick={() => setWhere(true)}
            aria-label={`Goes to ${project?.name ?? landingName}${landing.parent ? `, under ${landing.parent.title}` : ''}`}
            className={`${chip} ${kind === 'reading' && !project ? 'bg-reading-bg text-reading-t' : 'bg-project-bg text-project-t'}`}
          >
            {project ? (
              <ProjectSquare project={project} />
            ) : kind === 'task' ? (
              <InboxIcon size={14} aria-hidden="true" className="shrink-0" />
            ) : (
              <KindIcon size={14} aria-hidden="true" className="shrink-0" />
            )}
            <span className="truncate">
              {landing.parent ? landing.parent.title : (project?.name ?? landingName)}
            </span>
          </button>
          <span aria-hidden="true" className="flex-1" />
          <button
            type="button"
            onClick={onAdd}
            disabled={!canAdd}
            className={`${BUTTON.primary} h-11 shrink-0 px-5`}
          >
            Add
          </button>
        </div>
        {status}
      </div>

      {where && (
        <MoveToProject
          of={null}
          title="Goes to"
          first={inbox?.id ?? null}
          busy={false}
          error={null}
          onPick={(to) => {
            setLanding({ projectId: to === inbox?.id ? null : to, parent: null })
            setWhere(false)
          }}
          // A task can land under one of a project's tasks; a reading cannot.
          {...(kind === 'task'
            ? {
                onPickParent: ({ project: there, parent }) => {
                  setLanding({ projectId: there.id, parent })
                  setWhere(false)
                },
              }
            : {})}
          onClose={() => setWhere(false)}
        />
      )}
    </BottomSheet>
  )
}

function Segment({
  on,
  onClick,
  icon: Icon,
  children,
}: {
  on: boolean
  onClick: () => void
  icon: typeof PinIcon
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      tabIndex={on ? 0 : -1}
      onClick={onClick}
      className={`inline-flex h-11 items-center justify-center gap-1.5 rounded-control text-ui font-medium ${
        on ? 'bg-panel text-ink ring-1 ring-line' : 'text-muted'
      }`}
    >
      <Icon size={16} aria-hidden="true" />
      {children}
    </button>
  )
}
