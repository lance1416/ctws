import type { TaskId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { isUnread } from '../../../../platform/http/gone'
import { useSaveGate } from '../../../../platform/http/online'
import { BUTTON, GATED } from '../../../../platform/ui/buttonStyles'
import { ExpandIcon, UntouchedIcon } from '../../../../platform/ui/icons'
import { usePhone } from '../../../../platform/ui/phone'
import { untouchedQuery } from '../../api'
import { useUntouchedActions } from '../../hooks/useUntouchedActions'
import { BriefSection, BriefTask } from './BriefSection'

const SMALL = `${BUTTON.small} ${GATED} shrink-0 lg:h-6.5 lg:px-2 lg:text-meta max-lg:h-9`

/**
 * The backlog nobody touched in eight weeks, the longest first: ten, then the rest on asking.
 * Each is kept, which says nothing, or dropped, which can be undone; the row goes at once.
 */
export function Untouched() {
  const [all, setAll] = useState(false)
  const phone = usePhone()
  const save = useSaveGate()
  const list = useRef<HTMLUListElement>(null)
  const untouched = useQuery(untouchedQuery(all))
  const actions = useUntouchedActions()
  const rows = untouched.data?.tasks ?? []
  const total = untouched.data?.total
  // A row leaves with its button: the focus goes to the same one on the row that moves up.
  const left = useRef<{ act: string; at: number; id: TaskId } | null>(null)
  useEffect(() => {
    const gone = left.current
    if (!gone || untouched.data?.tasks.some((t) => t.id === gone.id)) return
    left.current = null
    const same = list.current?.querySelectorAll<HTMLElement>(`[data-act="${gone.act}"]`)
    same?.[Math.min(gone.at, same.length - 1)]?.focus()
  }, [untouched.data])
  // On a phone, not drawn when there are none; the desk keeps its 0.
  if (phone && total === 0) return null
  const answer = (act: 'keep' | 'drop', at: number, t: { id: TaskId; title: string }) => {
    left.current = { act, at, id: t.id }
    actions[act](t)
  }
  return (
    <BriefSection
      icon={UntouchedIcon}
      tint="bg-project-bg text-project-t"
      title="Untouched"
      count={total}
      waiting={untouched.isPending}
      failed={
        isUnread(untouched)
          ? { said: 'Couldn’t load them', retry: () => void untouched.refetch() }
          : null
      }
      list={list}
      tasks={rows}
      foot={
        total !== undefined &&
        total > rows.length && (
          <button
            type="button"
            onClick={() => setAll(true)}
            className="-mt-1 mb-2 flex h-8 w-full items-center gap-2.5 px-3.5 text-meta text-muted hover:bg-hover hover:text-ink max-lg:min-h-11 max-lg:text-ui"
          >
            <ExpandIcon size={12} aria-hidden="true" />
            {total - rows.length} more
          </button>
        )
      }
    >
      {rows.map((t, at) => (
        <BriefTask
          key={t.id}
          id={t.id}
          title={t.title}
          projectId={t.projectId}
          data-untouched={t.id}
          wraps
          className="min-h-8.5 max-lg:min-h-14 max-lg:py-1.5"
        >
          {(['keep', 'drop'] as const).map((act) => {
            const word = act === 'keep' ? 'Keep' : 'Drop'
            return (
              <button
                key={act}
                type="button"
                data-act={act}
                aria-label={`${word} ${t.title}`}
                {...save.props}
                onClick={save.gate(() => answer(act, at, t))}
                className={SMALL}
              >
                {word}
              </button>
            )
          })}
        </BriefTask>
      ))}
    </BriefSection>
  )
}
