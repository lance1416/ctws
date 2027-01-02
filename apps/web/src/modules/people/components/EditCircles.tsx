import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import {
  holdSent,
  type SentText,
  sentTextEnded,
  useSentText,
} from '../../../platform/forms/useSentText'
import { problemText } from '../../../platform/http/api'
import { Button } from '../../../platform/ui/Button'
import { DetailHead, DetailPane } from '../../../platform/ui/DetailPane'
import { moveBy, moveTo } from '../../../platform/ui/moved'
import { boxed } from '../../../platform/ui/formStyles'
import { GripMenu, upAndDown } from '../../../platform/ui/GripMenu'
import { dragAnnouncements, movedWords, STEP_INSTRUCTIONS } from '../../../platform/ui/dragWords'
import { CirclesIcon, KIND_ICON, NewIcon, DeleteIcon } from '../../../platform/ui/icons'
import { KIND_TEXT } from '../../../platform/ui/kinds'
import { circlesQuery, peopleKeys, putCircles, setCircleTouch } from '../api'
import { useTouchEvery } from '../hooks/useTouchEvery'
import { RhythmPick } from './RhythmPick'

/** One circle as the list has it: its id, name and how many are in it. */
type Circle = Awaited<ReturnType<typeof putCircles>>[number]
type Entry = { id?: Circle['id']; name: string }
/**
 * A change to the list, made to whatever it has become by the time it is sent: the whole list goes
 * at once, so one made to the list as the page first had it would undo a change just before it.
 */
type Edit = (now: Entry[]) => Entry[]
const peopleWord = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`
const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase()

/**
 * Your circles, from Edit on the Circles block. A delete asks first, saying how many people leave
 * the circle; nobody is deleted. Every change is written at once, as the whole list.
 */
export function EditCircles({
  circles,
  onClose,
}: {
  circles: readonly Circle[]
  onClose: () => void
}) {
  const qc = useQueryClient()
  // Said even when a later change went through.
  const [failed, setFailed] = useState<unknown>(null)
  const list = 'people:circles'
  useSentText(list)
  const save = useMutation({
    mutationFn: async ({ edit }: { edit: Edit; sent: SentText | null }) => {
      const { queryKey } = circlesQuery()
      const now = qc.getQueryData(queryKey) ?? circles
      const saved = await putCircles(edit(now.map((c) => ({ id: c.id, name: c.name }))))
      await qc.cancelQueries({ queryKey })
      qc.setQueryData(queryKey, saved)
    },
    scope: { id: list },
    onSuccess: (_, { sent }) => sentTextEnded(sent, true),
    onError: (error, { sent }) => {
      sentTextEnded(sent, false)
      setFailed(error)
    },
    // A circle renamed or gone is on the people in it, and on the sidebar's filter.
    meta: { changes: ['person'], awaits: [peopleKeys.circles], ownsError: true },
  })
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Circle['id'] | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  // Said to a reader after a move by key or menu: a drag says its own.
  const [said, setSaid] = useState('')
  const placeOf = (id: string) => {
    const i = circles.findIndex((x) => x.id === id)
    return i < 0 ? null : { in: null, at: i + 1, of: circles.length }
  }
  const announcements = dragAnnouncements({
    name: (id) => circles.find((x) => x.id === id)?.name ?? '',
    from: placeOf,
    placeOf: (_, over) => placeOf(over),
  })
  /** `name`: the one that was typed for it. */
  const write = (edit: Edit, name: string | null = null) => {
    setFailed(null)
    save.mutate({ edit, sent: holdSent(list, name) })
  }
  const Person = KIND_ICON.person
  return (
    <DetailPane label="Circles" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <DetailHead
          kind={
            <>
              <Person size={16} aria-hidden="true" className={KIND_TEXT.person} />
              <span className="truncate text-ui font-medium text-ink">Circles</span>
            </>
          }
          onClose={onClose}
        />
        {failed !== null && (
          <p role="alert" className="text-ui text-stop-t">
            {problemText(failed) ?? 'Couldn’t change the circles'}
          </p>
        )}
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          accessibility={{ announcements, screenReaderInstructions: STEP_INSTRUCTIONS }}
          onDragEnd={({ active, over }) => {
            if (over && over.id !== active.id) write((now) => moveTo(now, active.id, over.id))
          }}
        >
          <SortableContext items={circles.map((c) => c.id)} strategy={verticalListSortingStrategy}>
            <ul aria-label="Circles" className="flex flex-col">
              {circles.map((circle, i) => (
                <CircleRow
                  key={circle.id}
                  ends={{ first: i === 0, last: i === circles.length - 1 }}
                  circle={circle}
                  busy={save.isPending}
                  taken={(name) => circles.some((c) => c.id !== circle.id && same(c.name, name))}
                  onRename={(name) =>
                    write((now) => now.map((e) => (e.id === circle.id ? { ...e, name } : e)), name)
                  }
                  onStep={(step) => {
                    if (!circles[i + step] && !save.isPending) return
                    write((now) => moveBy(now, circle.id, step))
                    if (circles[i + step])
                      setSaid(
                        movedWords(circle.name, { in: null, at: i + step + 1, of: circles.length }),
                      )
                  }}
                  deleting={deleting === circle.id}
                  onAsk={() => setDeleting(circle.id)}
                  onCancel={() => setDeleting(null)}
                  onDelete={() => {
                    setDeleting(null)
                    write((now) => now.filter((e) => e.id !== circle.id))
                  }}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
        <p aria-live="polite" className="sr-only">
          {said}
        </p>
        {adding ? (
          <NewCircle
            taken={(name) => circles.some((c) => same(c.name, name))}
            onCancel={() => setAdding(false)}
            onAdd={(name) => {
              setAdding(false)
              write((now) => (now.some((e) => same(e.name, name)) ? now : [...now, { name }]), name)
            }}
          />
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex h-8 items-center gap-2 self-start max-lg:tap rounded-control px-2 text-ui text-muted hover:bg-hover hover:text-ink"
          >
            <NewIcon size={14} aria-hidden="true" />
            New circle
          </button>
        )}
      </div>
    </DetailPane>
  )
}

/** One circle: its grip, its name, how many are in it, and its delete. */
function CircleRow({
  circle,
  ends,
  busy,
  taken,
  onRename,
  onStep,
  deleting,
  onAsk,
  onCancel,
  onDelete,
}: {
  circle: Circle
  /** Whether it is the first of the list, or the last: it cannot move past them. */
  ends: { first: boolean; last: boolean }
  busy: boolean
  taken: (name: string) => boolean
  onRename: (name: string) => void
  onStep: (step: -1 | 1) => void
  deleting: boolean
  onAsk: () => void
  onCancel: () => void
  onDelete: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: circle.id,
  })
  const [naming, setNaming] = useState<string | null>(null)
  // The box is left one way, its blur: Enter blurs it, Esc says first that it is not kept.
  const undo = useRef(false)
  const why = useId()
  const typed = naming?.trim() ?? ''
  const wrong =
    naming === null || typed === circle.name
      ? null
      : typed === ''
        ? 'A circle needs a name.'
        : taken(typed)
          ? `There is a circle called ${typed} already.`
          : null
  const keep = () => {
    setNaming(null)
    if (undo.current) undo.current = false
    else if (typed !== circle.name && !wrong) onRename(typed)
  }
  return (
    <li
      ref={setNodeRef}
      data-circle-row={circle.id}
      style={{
        transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined,
        transition,
      }}
      className={`flex flex-col rounded-control ${isDragging ? 'bg-float shadow-float' : ''}`}
    >
      <div className="flex min-h-10 items-center gap-2.5 px-1">
        <GripMenu
          attributes={attributes}
          listeners={listeners}
          aria-label={`Move ${circle.name}`}
          // Alt and an arrow moves it a place, as a tree row moves.
          onKeys={(e) => {
            if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
            e.preventDefault()
            onStep(e.key === 'ArrowUp' ? -1 : 1)
          }}
          acts={() => [upAndDown(onStep, ends)]}
          className="flex h-8 w-3 cursor-grab touch-none max-lg:tap items-center justify-center text-muted"
        />
        <CirclesIcon size={16} aria-hidden="true" className="shrink-0 text-muted" />
        {naming === null ? (
          <button
            type="button"
            onClick={() => setNaming(circle.name)}
            aria-label={`Rename ${circle.name}`}
            className="min-w-0 flex-1 truncate rounded-control px-1 py-1 text-left text-ui text-ink hover:bg-hover"
          >
            {circle.name}
          </button>
        ) : (
          <input
            autoFocus
            value={naming}
            onChange={(e) => setNaming(e.target.value)}
            onBlur={keep}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key !== 'Enter' && e.key !== 'Escape') return
              e.preventDefault()
              e.stopPropagation()
              // It stays, with the line under it that says why.
              if (e.key === 'Enter' && wrong) return
              if (e.key === 'Escape') undo.current = true
              e.currentTarget.blur()
            }}
            aria-label={`Name of ${circle.name}`}
            aria-invalid={wrong ? true : undefined}
            aria-describedby={wrong ? why : undefined}
            className={`min-w-0 flex-1 ${boxed}`}
          />
        )}
        <span className="shrink-0 text-meta text-muted tabular-nums">
          {peopleWord(circle.count)}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={onAsk}
          aria-label={`Delete ${circle.name}`}
          title={`Delete ${circle.name}`}
          className={`inline-grid size-7 shrink-0 place-items-center rounded-control hover:bg-hover ${
            deleting ? 'text-stop' : 'text-muted hover:text-ink'
          }`}
        >
          <DeleteIcon size={14} aria-hidden="true" />
        </button>
      </div>
      <CircleRhythm circle={circle} />
      {wrong && (
        <p id={why} role="alert" className="mb-1 ml-8 text-meta text-stop-t">
          {wrong}
        </p>
      )}
      {deleting && (
        <div
          role="alert"
          className="mx-1 mb-2 rounded-control border border-line-strong p-3 text-ui"
        >
          <p className="text-ink">
            Delete {circle.name}?{/* Nobody in it: the question alone. */}
            {circle.count > 0 &&
              ` The ${peopleWord(circle.count)} in it ${circle.count === 1 ? 'stays' : 'stay'}; they just leave this circle.`}{' '}
            This cannot be undone.
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <Button look="secondary" onClick={onCancel}>
              Cancel
            </Button>
            <Button look="destructive" onClick={onDelete}>
              <DeleteIcon size={14} aria-hidden="true" />
              Delete {circle.name}
            </Button>
          </div>
        </div>
      )}
    </li>
  )
}

/** How often to be in touch with the people in it who have no rhythm of their own. */
function CircleRhythm({ circle }: { circle: Circle }) {
  const { own, set } = useTouchEvery({
    id: circle.id,
    stored: circle.touchEvery,
    write: (touchEvery) => setCircleTouch(circle.id, touchEvery),
    awaits: [peopleKeys.circles],
  })
  return (
    // Under its name, past the grip and the mark.
    <div className="flex items-center gap-2 pb-2.5 pl-14 text-meta text-muted">
      Keep in touch
      <RhythmPick
        small
        label={`Keep in touch with ${circle.name}`}
        own={own}
        circles={null}
        onPick={set}
      />
    </div>
  )
}

/** A new circle's name, typed where it will be: Enter adds it, Esc or an empty box does not. */
function NewCircle({
  taken,
  onAdd,
  onCancel,
}: {
  /** Whether a circle has that name. */
  taken: (name: string) => boolean
  onAdd: (name: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState('')
  const undo = useRef(false)
  const why = useId()
  const typed = name.trim()
  const clash = typed !== '' && taken(typed)
  return (
    <div className="flex flex-col">
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => (typed && !clash && !undo.current ? onAdd(typed) : onCancel())}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
          e.preventDefault()
          e.stopPropagation()
          // It stays, with the line under it that says why.
          if (e.key === 'Enter' && clash) return
          if (e.key === 'Escape') undo.current = true
          e.currentTarget.blur()
        }}
        aria-label="New circle"
        aria-invalid={clash || undefined}
        aria-describedby={clash ? why : undefined}
        placeholder="New circle"
        className={`ml-8 w-auto ${boxed}`}
      />
      {clash && (
        <p id={why} role="alert" className="mt-1 ml-8 text-meta text-stop-t">
          There is a circle called {typed} already.
        </p>
      )}
    </div>
  )
}
