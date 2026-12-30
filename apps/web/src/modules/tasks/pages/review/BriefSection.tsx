import type { ProjectId } from '@ctws/contracts'
import type { ReactNode, Ref } from 'react'
import { useDelayed } from '../../../../platform/time/useDelayed'
import { BlockHead } from '../../../../platform/ui/Block'
import type { IconComponent } from '../../../../platform/ui/icons'
import { AmongContext, OpensBeside, useIsOpen } from '../../../../shell/inspector'
import { ProjectSquare, useEveryProject } from '../../../../shell/projects'

/** A part of the panel beside the week: its head, and its rows; it waits and fails by itself. */
export function BriefSection({
  icon,
  tint = 'bg-hover text-muted',
  title,
  count,
  waiting = false,
  failed = null,
  list,
  foot = null,
  tasks,
  children = null,
}: {
  icon: IconComponent
  tint?: string
  title: string
  count?: number | undefined
  waiting?: boolean
  /** What it says when it could not be read, and trying again. */
  failed?: { said: string; retry: () => void } | null
  list?: Ref<HTMLUListElement>
  /** Under the rows: "2 more". */
  foot?: ReactNode
  /** The tasks its rows open, for previous and next along them. */
  tasks?: readonly { id: string }[] | undefined
  children?: ReactNode
}) {
  return (
    <section
      aria-label={title}
      aria-busy={waiting || undefined}
      className="border-t border-line first:border-t-0"
    >
      <BlockHead icon={icon} tint={tint} title={title} ruled={false} count={count} />
      {waiting ? (
        <Waiting />
      ) : failed ? (
        <p
          role="alert"
          className="flex min-h-8 items-center gap-2 px-3.5 pt-1 pb-2 text-ui text-stop-t"
        >
          {failed.said}
          <button type="button" onClick={failed.retry} className="text-ink underline max-lg:tap">
            Try again
          </button>
        </p>
      ) : (
        count !== 0 && (
          <>
            <AmongContext.Provider value={tasks?.map((t) => ({ type: 'task', id: t.id }))}>
              <ul ref={list} className="flex flex-col pt-1 pb-2">
                {children}
              </ul>
            </AmongContext.Provider>
            {foot}
          </>
        )
      )}
    </section>
  )
}

/** Two grey rows in the shape of a task's, after a moment. */
function Waiting() {
  const shown = useDelayed()
  return (
    <div className={`flex flex-col pt-1 pb-2 ${shown ? '' : 'invisible'}`}>
      {[150, 110].map((width) => (
        <span key={width} className="flex h-8 items-center gap-2.5 px-3.5">
          <span className="size-5 shrink-0 rounded-small bg-line" />
          <span className="h-2.5 rounded-small bg-line" style={{ width }} />
        </span>
      ))}
    </div>
  )
}

/**
 * A task's row in the panel: its project's square, its name, which opens it in the inspector,
 * and what the section says of it. The row whose task is open is tinted.
 */
export function BriefTask({
  id,
  title,
  projectId,
  under,
  wraps = false,
  className = '',
  children,
  ...rest
}: {
  id: string
  title: string
  projectId: ProjectId
  /** Said on a second line. */
  under?: ReactNode
  /** On a phone its name takes two lines, beside what leaves it little room. */
  wraps?: boolean
  className?: string
  children?: ReactNode
} & Record<`data-${string}`, string>) {
  const project = useEveryProject().data?.find((p) => p.id === projectId)
  const shown = useIsOpen({ type: 'task', id })
  return (
    <li
      {...rest}
      className={`flex min-h-8 items-center gap-2.5 px-3.5 text-ui text-ink max-lg:text-prose ${shown ? 'bg-select' : ''} ${className}`}
    >
      {project && <ProjectSquare project={project} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <OpensBeside
          thing={{ type: 'task', id }}
          to={`/projects/${projectId}?task=${id}`}
          title={title}
          className="block w-full text-left hover:underline max-lg:tap"
        >
          {/* Cut inside it: cut itself, it would be pressed no higher than its words. */}
          <span
            className={`truncate ${wraps ? 'block max-lg:line-clamp-2 max-lg:whitespace-normal' : 'block'}`}
          >
            {title}
          </span>
        </OpensBeside>
        {under}
      </span>
      {children}
    </li>
  )
}
