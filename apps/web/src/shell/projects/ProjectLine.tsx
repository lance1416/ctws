import type { ProjectId, ProjectResponse } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useSaveGate } from '../../platform/http/online'
import { refusalText } from '../../platform/http/retry'
import { useComposing } from '../../platform/keyboard/composition'
import { monthDay } from '../../platform/time/dates'
import { NewIcon } from '../../platform/ui/icons'
import { projectKeys, setProjectLine } from './api'

/** The contract's most for one line. */
const MOST = 300

/**
 * A line on how a project goes in one week, written where it is read. Enter or leaving the field
 * saves it, Esc lets it go; emptied, there is none; offline it is only read. Without one, "Add a line" shows on hover, and
 * always on a phone; whatever holds it is a `group`.
 */
export function ProjectLine({
  projectId,
  name,
  week,
  line,
}: {
  projectId: ProjectId
  name: string
  /** By its Monday. */
  week: string
  line: string | null
}) {
  const [typed, setTyped] = useState<string | null>(null)
  const shown = useRef<HTMLButtonElement>(null)
  // Closed by a key: the focus goes back to the line once it is there again.
  const back = useRef(false)
  useEffect(() => {
    if (typed !== null || !back.current) return
    back.current = false
    shown.current?.focus()
  }, [typed])
  const { bind, composingNow } = useComposing()
  const gate = useSaveGate()
  const save = useMutation({
    mutationFn: (next: string | null) => setProjectLine(projectId, week, next),
    // The project itself carries its latest line.
    meta: { changes: [], awaits: [projectKeys.all], ownsError: true },
  })
  const close = (refocus: boolean) => {
    setTyped(null)
    save.reset()
    back.current = refocus
  }
  const commit = (refocus: boolean) => {
    if (typed === null || save.isPending) return
    const next = typed.trim() || null
    if (next === line) return close(refocus)
    save.mutate(next, { onSuccess: () => close(refocus) })
  }
  if (typed !== null)
    return (
      <span className="flex min-w-40 flex-col gap-1">
        <textarea
          autoFocus
          rows={1}
          maxLength={MOST}
          aria-label={`A line on ${name}`}
          aria-invalid={save.isError || undefined}
          value={typed}
          readOnly={save.isPending}
          // One line, however it wraps: a pasted break is a space.
          onChange={(e) => setTyped(e.target.value.replace(/\s*\n\s*/g, ' '))}
          onFocus={(e) => e.target.setSelectionRange(typed.length, typed.length)}
          onBlur={() => commit(false)}
          {...bind}
          onKeyDown={(e) => {
            if (composingNow(e)) return
            if (e.key === 'Enter') {
              e.preventDefault()
              commit(true)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              close(true)
            }
          }}
          className="field-sizing-content w-full resize-none rounded-control border border-line-strong bg-panel px-1.5 py-1 text-meta text-ink aria-invalid:border-stop max-lg:min-h-11"
        />
        {save.isError && (
          <span role="alert" className="flex items-center gap-1.5 text-meta text-stop-t">
            {refusalText(save.error) ?? 'Couldn’t save.'}
            <button
              type="button"
              // The field keeps the focus, so leaving it does not save as well.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commit(true)}
              className="text-ink underline max-lg:tap"
            >
              Try again
            </button>
          </span>
        )}
      </span>
    )
  return (
    <button
      ref={shown}
      type="button"
      aria-label={line ? undefined : `Add a line on ${name}`}
      {...gate.props}
      onClick={gate.gate(() => setTyped(line ?? ''))}
      className={`flex items-center gap-1 self-start rounded-small text-left text-meta text-muted aria-disabled:cursor-default not-aria-disabled:hover:text-ink max-lg:tap max-lg:text-ui ${
        line
          ? 'wrap-anywhere'
          : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 max-lg:opacity-100'
      }`}
    >
      {line ?? (
        <>
          <NewIcon size={12} aria-hidden="true" />
          Add a line
        </>
      )}
    </button>
  )
}

/** The latest line on a project and its week, under its name; the week opens that review. */
export function LatestLine({ latest }: { latest: ProjectResponse['latestLine'] }) {
  if (!latest) return null
  return (
    <p data-latest-line className="flex flex-wrap items-baseline gap-x-2 text-ui text-ink">
      <span className="min-w-0 wrap-anywhere">{latest.line}</span>
      <Link
        to={`/review?week=${latest.week}`}
        className="shrink-0 text-meta text-muted hover:text-ink hover:underline max-lg:tap"
      >
        Week of {monthDay(latest.week)}
      </Link>
    </p>
  )
}
