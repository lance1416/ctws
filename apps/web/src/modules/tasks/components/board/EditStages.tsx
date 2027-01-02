import type { ProjectResponse, StageId, StageResponse } from '@ctws/contracts'
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { useComposing } from '../../../../platform/keyboard/composition'
import {
  holdSent,
  type SentText,
  sentTextEnded,
  useSentText,
} from '../../../../platform/forms/useSentText'
import { problemText } from '../../../../platform/http/api'
import { Button } from '../../../../platform/ui/Button'
import { DetailHead, DetailPane } from '../../../../platform/ui/DetailPane'
import { moveBy, moveTo } from '../../../../platform/ui/moved'
import { boxed } from '../../../../platform/ui/formStyles'
import { EditIcon, FoldStageIcon, NewIcon } from '../../../../platform/ui/icons'
import { ProjectSquare, putStages } from '../../../../shell/projects'
import { projectTasksQuery } from '../../api'
import { tasksWord } from '../../logic/tasksWord'
import { GripMenu, upAndDown } from '../../../../platform/ui/GripMenu'
import { dragAnnouncements, movedWords, STEP_INSTRUCTIONS } from '../../../../platform/ui/dragWords'

type Entry = { id?: StageId; name: string; collapsed?: boolean; mergeInto?: StageId }
/**
 * A change to the list, made to whatever it has become by the time it is sent: the whole list goes
 * at once, so one made to the list as the page first had it would undo a change just before it.
 */
type Edit = (now: Entry[]) => Entry[]
const asEntries = (stages: readonly StageResponse[]): Entry[] =>
  stages.map((s) => ({ id: s.id, name: s.name, collapsed: s.collapsed }))
const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase()

/**
 * Edit stages, in the inspector: the project's stages in board order, each dragged to its place,
 * renamed in place (on every task at it; a name that exists already asks to merge the two), shown
 * or folded on the board, and removed while nothing uses it. Every change is written at once, as
 * the whole list.
 */
export function EditStages({
  project,
  stages,
  first = false,
  onClose,
}: {
  project: ProjectResponse
  stages: readonly StageResponse[]
  /** Opened to add the first one: its box is there at once. */
  first?: boolean
  onClose: () => void
}) {
  const qc = useQueryClient()
  // Said even when a later change went through.
  const [failed, setFailed] = useState<unknown>(null)
  const list = `stages:${project.id}`
  useSentText(list)
  const save = useMutation({
    mutationFn: async ({ edit }: { edit: Edit; sent: SentText | null }) => {
      const { queryKey } = projectTasksQuery(project.id)
      const now = qc.getQueryData(queryKey)?.stages ?? stages
      const saved = await putStages(project.id, { stages: edit(asEntries(now)) })
      await qc.cancelQueries({ queryKey })
      qc.setQueryData(queryKey, (was) => was && { ...was, stages: saved.stages })
    },
    scope: { id: list },
    onSuccess: (_, { sent }) => sentTextEnded(sent, true),
    onError: (error, { sent }) => {
      sentTextEnded(sent, false)
      setFailed(error)
    },
    // A rename or a merge reaches the tasks at those stages, and their tree.
    meta: { changes: ['task'], awaits: [projectTasksQuery(project.id).queryKey], ownsError: true },
  })
  const [merging, setMerging] = useState<{ from: StageResponse; into: StageResponse } | null>(null)
  const [adding, setAdding] = useState(first)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  // Said to a reader after a move by key or menu: a drag says its own.
  const [said, setSaid] = useState('')
  const placeOf = (id: string) => {
    const i = stages.findIndex((x) => x.id === id)
    return i < 0 ? null : { in: null, at: i + 1, of: stages.length }
  }
  const announcements = dragAnnouncements({
    name: (id) => stages.find((x) => x.id === id)?.name ?? '',
    from: placeOf,
    placeOf: (_, over) => placeOf(over),
  })

  /** `name`: the one that was typed for it. */
  const write = (edit: Edit, name: string | null = null) => {
    setFailed(null)
    save.mutate({ edit, sent: holdSent(list, name) })
  }
  /** That stage changed, the others as they are. */
  const change = (id: StageId, to: Partial<Entry>) =>
    write((now) => now.map((e) => (e.id === id ? { ...e, ...to } : e)), to.name)
  const rename = (stage: StageResponse, name: string) => {
    const other = stages.find((s) => s.id !== stage.id && same(s.name, name))
    if (other) setMerging({ from: stage, into: other })
    else change(stage.id, { name })
  }

  return (
    <DetailPane label={`Stages in ${project.name}`} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <DetailHead
          kind={
            <>
              <ProjectSquare project={project} />
              <span className="truncate text-ui font-medium text-ink">
                Stages in {project.name}
              </span>
            </>
          }
          onClose={onClose}
        />
        {failed !== null && (
          <p role="alert" className="text-ui text-stop-t">
            {problemText(failed) ?? 'Couldn’t change the stages'}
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
          <SortableContext items={stages.map((s) => s.id)} strategy={verticalListSortingStrategy}>
            <ul aria-label="Stages" className="flex flex-col">
              {stages.map((stage, i) => (
                <StageRow
                  key={stage.id}
                  ends={{ first: i === 0, last: i === stages.length - 1 }}
                  stage={stage}
                  busy={save.isPending}
                  onRename={(name) => rename(stage, name)}
                  onFold={() => change(stage.id, { collapsed: !stage.collapsed })}
                  onRemove={() => write((now) => now.filter((e) => e.id !== stage.id))}
                  onStep={(step) => {
                    if (!stages[i + step] && !save.isPending) return
                    write((now) => moveBy(now, stage.id, step))
                    if (stages[i + step])
                      setSaid(
                        movedWords(stage.name, { in: null, at: i + step + 1, of: stages.length }),
                      )
                  }}
                  merge={
                    merging?.from.id === stage.id
                      ? {
                          into: merging.into,
                          onCancel: () => setMerging(null),
                          onMerge: () => {
                            setMerging(null)
                            change(stage.id, { mergeInto: merging.into.id })
                          },
                        }
                      : null
                  }
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
        {stages.length === 0 && <p className="px-2 text-ui text-muted">No stages yet</p>}
        <p aria-live="polite" className="sr-only">
          {said}
        </p>
        {adding ? (
          <NewStage
            taken={(name) => stages.some((s) => same(s.name, name))}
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
            className="flex h-8 items-center gap-2 self-start rounded-control px-2 text-ui text-muted hover:bg-hover hover:text-ink"
          >
            <NewIcon size={14} aria-hidden="true" />
            Add a stage
          </button>
        )}
      </div>
    </DetailPane>
  )
}

/** One stage: its grip, dot, name, how many tasks are at it, and whether the board folds it. */
function StageRow({
  stage,
  ends,
  busy,
  onRename,
  onFold,
  onRemove,
  onStep,
  merge,
}: {
  stage: StageResponse
  /** Whether it is the first of the list, or the last: it cannot move past them. */
  ends: { first: boolean; last: boolean }
  busy: boolean
  onRename: (name: string) => void
  onFold: () => void
  onRemove: () => void
  onStep: (step: -1 | 1) => void
  merge: { into: StageResponse; onCancel: () => void; onMerge: () => void } | null
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: stage.id,
  })
  const composing = useComposing()
  const [naming, setNaming] = useState<string | null>(null)
  // The box is left one way, its blur: Enter blurs it, Esc says first that it is not kept.
  const undo = useRef(false)
  const why = useId()
  const isEmptied = naming?.trim() === ''
  const keep = () => {
    const name = naming?.trim() ?? ''
    setNaming(null)
    if (undo.current) undo.current = false
    else if (name !== '' && name !== stage.name) onRename(name)
  }
  return (
    <li
      ref={setNodeRef}
      data-stage-row={stage.id}
      style={{
        transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined,
        transition,
      }}
      className={`group flex flex-col rounded-control ${isDragging ? 'bg-float shadow-float' : ''}`}
    >
      <div className="flex min-h-10 items-center gap-2.5 px-1">
        <GripMenu
          attributes={attributes}
          listeners={listeners}
          aria-label={`Move ${stage.name}`}
          // Alt and an arrow moves it a place, as a tree row moves.
          onKeys={(e) => {
            if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
            e.preventDefault()
            onStep(e.key === 'ArrowUp' ? -1 : 1)
          }}
          acts={() => [upAndDown(onStep, ends)]}
          className="flex h-8 w-3 cursor-grab touch-none max-lg:tap items-center justify-center text-muted"
        />
        <i
          aria-hidden="true"
          className={`size-2 shrink-0 rounded-full ${stage.collapsed ? 'border-[1.5px] border-muted' : 'bg-muted'}`}
        />
        {naming === null ? (
          <button
            type="button"
            onClick={() => setNaming(stage.name)}
            aria-label={`Rename ${stage.name}`}
            className="min-w-0 flex-1 truncate rounded-control px-1 py-1 text-left text-ui text-ink hover:bg-hover"
          >
            {stage.name}
          </button>
        ) : (
          <input
            autoFocus
            value={naming}
            onChange={(e) => setNaming(e.target.value)}
            onBlur={keep}
            {...composing.bind}
            onKeyDown={(e) => {
              if (composing.composingNow(e)) return
              if (e.key !== 'Enter' && e.key !== 'Escape') return
              e.preventDefault()
              e.stopPropagation()
              // It stays, with the line under it that says why.
              if (e.key === 'Enter' && isEmptied) return
              if (e.key === 'Escape') undo.current = true
              e.currentTarget.blur()
            }}
            aria-label={`Name of ${stage.name}`}
            aria-invalid={isEmptied || undefined}
            aria-describedby={isEmptied ? why : undefined}
            className={`min-w-0 flex-1 ${boxed}`}
          />
        )}
        <span className="shrink-0 text-meta text-muted tabular-nums">{tasksWord(stage.count)}</span>
        {/* Nothing at it, on the board or in the tree: it can go. */}
        {stage.count === 0 && naming === null && (
          <button
            type="button"
            disabled={busy}
            onClick={onRemove}
            className="h-7 rounded-control border border-line px-2 text-meta text-ink opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:border-line-strong [@media(hover:none)]:opacity-100"
          >
            Remove
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          aria-pressed={stage.collapsed}
          aria-label={`Fold ${stage.name} on the board`}
          onClick={onFold}
          className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control px-2 text-meta ${
            stage.collapsed
              ? 'bg-hover font-medium text-ink'
              : 'text-muted hover:bg-hover hover:text-ink'
          }`}
        >
          <FoldStageIcon size={14} aria-hidden="true" />
          {stage.collapsed ? 'Folded' : 'Shown'}
        </button>
      </div>
      {isEmptied && (
        <p id={why} role="alert" className="mb-1 ml-8 text-meta text-stop-t">
          A stage needs a name.
        </p>
      )}
      {naming !== null && !isEmptied && naming.trim() !== stage.name && (
        <p className="mb-1 ml-8 flex items-center gap-1.5 rounded-control bg-task-bg px-2.5 py-1.5 text-meta text-task-t">
          <EditIcon size={12} aria-hidden="true" />
          Renames it on {tasksWord(stage.count)}. Enter to keep, Esc to undo.
        </p>
      )}
      {merge && (
        <div
          role="alert"
          className="mx-1 mb-2 rounded-control border border-line-strong p-3 text-ui"
        >
          <p className="text-ink">
            {merge.into.name} already exists. Merge them? The {tasksWord(stage.count)} at{' '}
            {stage.name} {stage.count === 1 ? 'moves' : 'move'} to {merge.into.name}.
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <Button look="secondary" onClick={merge.onCancel}>
              Cancel
            </Button>
            <Button look="primary" onClick={merge.onMerge}>
              Merge
            </Button>
          </div>
        </div>
      )}
    </li>
  )
}

/** A new stage's name, typed where it will be: Enter adds it, Esc or an empty box does not. */
function NewStage({
  taken,
  onAdd,
  onCancel,
}: {
  /** Whether a stage has that name. */
  taken: (name: string) => boolean
  onAdd: (name: string) => void
  onCancel: () => void
}) {
  const composing = useComposing()
  const [name, setName] = useState('')
  // Left by its blur alone, as a stage's name is: Enter blurs it, Esc says first it is not kept.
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
        {...composing.bind}
        onKeyDown={(e) => {
          if (composing.composingNow(e) || (e.key !== 'Enter' && e.key !== 'Escape')) return
          e.preventDefault()
          e.stopPropagation()
          // It stays, with the line under it that says why.
          if (e.key === 'Enter' && clash) return
          if (e.key === 'Escape') undo.current = true
          e.currentTarget.blur()
        }}
        aria-label="New stage"
        aria-invalid={clash || undefined}
        aria-describedby={clash ? why : undefined}
        placeholder="New stage"
        className={`ml-8 w-auto ${boxed}`}
      />
      {clash && (
        <p id={why} role="alert" className="mt-1 ml-8 text-meta text-stop-t">
          There is a stage called {typed} already.
        </p>
      )}
    </div>
  )
}
