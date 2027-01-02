import type { ProjectId, ProjectResponse } from '@ctws/contracts'
import { useId, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useSaveGate } from '../../platform/http/online'
import { refusalText } from '../../platform/http/retry'
import { useComposing } from '../../platform/keyboard/composition'
import { shortDay } from '../../platform/time/dates'
import { NewIcon } from '../../platform/ui/icons'
import { useAccountToday } from '../auth'
import { useRegistry } from '../registry'
import { useLineWriter } from './useLineWriter'

/** The contract's most for one line. */
const MOST = 300

/**
 * A line on how a project goes in one week, written where it is read. Enter or leaving the field
 * saves it, Esc lets it go; it can be written in while a save is on its way; emptied, there is
 * none; offline it is only read. Without one, "Add a line" shows on hover, and always on a phone;
 * whatever holds it is a `group`.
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
  const [writer, { typed, sending, error }] = useLineWriter(projectId, week)
  const failed = error !== null
  const why = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const shown = useRef<HTMLButtonElement>(null)
  // Closed with the focus in it: that goes to the line, once it is there again.
  const focused = useRef(false)
  useEffect(() => {
    if (typed !== null || !focused.current) return
    focused.current = false
    shown.current?.focus()
  }, [typed])
  const { bind, composingNow } = useComposing()
  const gate = useSaveGate()
  // Closed while its words are on their way, as by Esc: they are the line.
  const said = sending ? sending.line : line
  if (typed !== null)
    return (
      <span
        className="flex min-w-40 flex-col gap-1"
        onFocus={() => (focused.current = true)}
        onBlur={(e) => {
          // On to Try again is not away from it.
          if (e.currentTarget.contains(e.relatedTarget)) return
          focused.current = false
          writer.save()
        }}
      >
        <textarea
          ref={box}
          autoFocus
          rows={1}
          maxLength={MOST}
          aria-label={`A line on ${name}`}
          aria-invalid={failed || undefined}
          aria-describedby={failed ? why : undefined}
          value={typed}
          // One line, however it wraps: a pasted break is a space.
          onChange={(e) => writer.write(e.target.value.replace(/\s*\n\s*/g, ' '))}
          onFocus={(e) => e.target.setSelectionRange(typed.length, typed.length)}
          {...bind}
          onKeyDown={(e) => {
            if (composingNow(e)) return
            if (e.key === 'Enter') {
              e.preventDefault()
              writer.save()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              writer.drop()
            }
          }}
          className="field-sizing-content w-full resize-none rounded-control border border-line-strong bg-panel px-1.5 py-1 text-meta text-ink aria-invalid:border-stop max-lg:min-h-11"
        />
        {failed && (
          <span role="alert" className="flex items-center gap-1.5 text-meta text-stop-t">
            <span id={why}>{refusalText(error) ?? 'Couldn’t save.'}</span>
            <button
              type="button"
              // This button goes as it is pressed: the field keeps the focus, or gets it back.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                box.current?.focus()
                writer.save()
              }}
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
      aria-label={said ? undefined : `Add a line on ${name}`}
      {...gate.props}
      onClick={gate.gate(() => writer.write(said ?? ''))}
      className={`flex items-center gap-1 self-start rounded-small text-left text-meta text-muted aria-disabled:cursor-default not-aria-disabled:hover:text-ink max-lg:tap max-lg:text-ui ${
        said
          ? 'wrap-anywhere'
          : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 max-lg:opacity-100'
      }`}
    >
      {said ?? (
        <>
          <NewIcon size={12} aria-hidden="true" />
          Add a line
        </>
      )}
    </button>
  )
}

/**
 * The latest line on a project and its week, under its name; the week opens that review, where there
 * are reviews.
 */
export function LatestLine({ latest }: { latest: ProjectResponse['latestLine'] }) {
  const today = useAccountToday()
  const hasReview = useRegistry().pinned.some((p) => p.to === '/review')
  if (!latest) return null
  const week = `Week of ${shortDay(latest.week, today)}`
  return (
    <p data-latest-line className="flex flex-wrap items-baseline gap-x-2 text-ui text-ink">
      <span className="min-w-0 wrap-anywhere">{latest.line}</span>
      {hasReview ? (
        <Link
          to={`/review?week=${latest.week}`}
          className="shrink-0 text-meta text-muted hover:text-ink hover:underline max-lg:tap"
        >
          {week}
        </Link>
      ) : (
        <span className="shrink-0 text-meta text-muted">{week}</span>
      )}
    </p>
  )
}
