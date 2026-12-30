import type { CircleId } from '@ctws/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useImperativeHandle, useRef, useState, type RefObject } from 'react'
import { useComposing } from '../../../platform/keyboard/composition'
import { CHOSEN } from '../../../platform/ui/buttonStyles'
import { boxed } from '../../../platform/ui/formStyles'
import { DoneIcon, NewIcon } from '../../../platform/ui/icons'
import { circlesQuery, peopleKeys, putCircles } from '../api'

/** Takes the circle being named, for the form that is being sent. */
export type TypedCircle = (() => Promise<CircleId[] | null>) | null

/** The circles, any number picked, and a new one named in place. */
export function Circles({
  picked,
  onPick,
  typedRef,
}: {
  picked: readonly CircleId[]
  onPick: (next: CircleId[]) => void
  /** While one is being named: adds it, and gives who is picked then, or null when it failed. */
  typedRef: RefObject<TypedCircle>
}) {
  const composing = useComposing()
  const circles = useQuery(circlesQuery())
  const qc = useQueryClient()
  const [naming, setNaming] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  // Leaving the box adds it, and so does sending the form that press was for: once, for both.
  const adding = useRef<Promise<CircleId[] | null> | null>(null)
  const add = () => (adding.current ??= put().finally(() => (adding.current = null)))
  useImperativeHandle<TypedCircle, TypedCircle>(typedRef, () => (naming === null ? null : add))
  const put = async (): Promise<CircleId[] | null> => {
    const name = naming?.trim()
    if (!name) {
      setNaming(null)
      return [...picked]
    }
    const had = circles.data?.find((c) => c.name.toLowerCase() === name.toLowerCase())
    if (had) {
      const next = picked.includes(had.id) ? [...picked] : [...picked, had.id]
      onPick(next)
      setNaming(null)
      return next
    }
    try {
      if (!circles.data) throw new Error('circles not read')
      const after = await putCircles([
        ...circles.data.map((c) => ({ id: c.id, name: c.name })),
        { name },
      ])
      qc.setQueryData(circlesQuery().queryKey, after)
      void qc.invalidateQueries({ queryKey: peopleKeys.all })
      const made = after.find((c) => c.name === name)
      const next = made ? [...picked, made.id] : [...picked]
      onPick(next)
      setNaming(null)
      setFailed(false)
      return next
    } catch {
      setFailed(true)
      return null
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {(circles.data ?? []).map((c) => {
        const on = picked.includes(c.id)
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(on ? picked.filter((p) => p !== c.id) : [...picked, c.id])}
            className={`inline-flex h-7 items-center gap-1 rounded-control px-2.5 text-ui max-lg:tap ${
              on ? CHOSEN : 'bg-hover text-muted hover:text-ink'
            }`}
          >
            {on && <DoneIcon size={12} aria-hidden="true" />}
            {c.name}
          </button>
        )
      })}
      {naming === null ? (
        <button
          type="button"
          onClick={() => setNaming('')}
          className="inline-flex h-7 items-center gap-1 rounded-control border border-dashed max-lg:tap border-line-strong px-2.5 text-ui text-muted hover:text-ink"
        >
          <NewIcon size={12} aria-hidden="true" />
          New circle
        </button>
      ) : (
        <input
          aria-label="New circle"
          autoFocus
          value={naming}
          onChange={(e) => setNaming(e.target.value)}
          {...composing.bind}
          onKeyDown={(e) => {
            // A circle's name is often typed through an IME: its Enter picks the word.
            if (composing.composingNow(e)) return
            if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              void add()
            }
            if (e.key === 'Escape') {
              e.stopPropagation()
              setNaming(null)
            }
          }}
          onBlur={() => void add()}
          className={`${boxed} h-7 w-36`}
        />
      )}
      {failed && (
        <span role="alert" className="text-meta text-stop-t">
          Couldn’t add the circle. Try again.
        </span>
      )}
    </div>
  )
}
