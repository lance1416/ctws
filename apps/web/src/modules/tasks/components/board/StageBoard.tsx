import {
  idFrom,
  type NextAbout,
  stageId as stageIdSchema,
  taskId,
  type ProjectId,
  type StageId,
  type StageResponse,
  type TaskId,
} from '@ctws/contracts'
import {
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import { refusalText } from '../../../../platform/http/retry'
import { useMutation } from '@tanstack/react-query'
import { useId, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { shortDay, ymd } from '../../../../platform/time/dates'
import { DUE_CHIP } from '../../../../platform/time/dueTone'
import { meetingWhen } from '../../../../platform/time/meetingWhen'
import { useNow } from '../../../../platform/time/useNow'
import { ICON_BUTTON } from '../../../../platform/ui/buttonStyles'
import { useIsShown } from '../../../../platform/ui/InOrder'
import { dragAnnouncements, type DragPlace } from '../../../../platform/ui/dragWords'
import {
  BarExpandIcon,
  EditIcon,
  FollowUpIcon,
  ReplyIcon,
  KIND_ICON,
  NewIcon,
} from '../../../../platform/ui/icons'
import { useLineEntry } from '../../../../platform/ui/useLineEntry'
import { Button } from '../../../../platform/ui/Button'
import { useTimeZone } from '../../../../shell/auth'
import { useEveryProject } from '../../../../shell/projects'
import { STEP_NAME, stepLine, stepOf } from '../../../../shell/turns'
import { createTask, patchTask, projectTasksQuery, type ProjectTasks } from '../../api'
import { useTaskActions } from '../../hooks/useTaskActions'
import { cardBeside } from '../../logic/board/boardKeys'
import { followUpWords } from '../../logic/board/followUp'
import { STALE_DAYS, stageColumns, type StageCard } from '../../logic/board/stageColumns'
import { leafCounts } from '../../logic/tree/leafCounts'
import { ProgressSquare } from '../ProgressSquare'
import { StatusMark } from '../../../../platform/ui/StatusMark'
import { TaskDetail } from '../TaskDetail'
import { UnderPane } from './UnderPane'
import { OrganisationMark } from '../TaskRowParts'
import { useTaskParam } from '../tree/useTreeParams'
import { useRowPane, useRowRefs } from '../useRowPane'
import { CHIP, DateChip } from './BoardCard'
import { BOARD_ID } from './boardId'
import { EditStages } from './EditStages'

const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const
/** A column the dragged card is over: its grey goes to `select`, laid over it. */
const OVER = 'shadow-[inset_0_0_0_100vmax_var(--color-select)]'

/**
 * The board by stage: a column per stage the project uses, in its order, each scrolling inside
 * itself; the stages folded by default wait as strips at the right. A card is dragged to another
 * stage, or moved with Alt and an arrow; a column's + makes a node at its stage, at the top of the
 * project.
 */
export function StageBoard({
  projectId,
  data,
  columnsSwitch,
}: {
  projectId: ProjectId
  data: ProjectTasks
  /** The head's Status / Stage switch, the board's to place. */
  columnsSwitch: ReactNode
}) {
  const all = data.tasks
  const byId = new Map(all.map((t) => [t.id, t]))
  const counts = leafCounts(all)
  const timeZone = useTimeZone()
  const now = useNow()
  const today = ymd(now, timeZone)
  const columns = stageColumns(all, data.stages, { today, timeZone }, data)

  const [shownFolded, setShownFolded] = useState<ReadonlySet<StageId>>(new Set())
  const opened = (stage: StageResponse) => !stage.collapsed || shownFolded.has(stage.id)
  const order = columns
    .filter((c) => opened(c.stage))
    .map((c) => ({
      stage: c.stage.id,
      ids: c.cards.map((card) => card.task.id),
    }))
  const [activeId, setActiveId] = useState<TaskId | null>(null)
  const ids = order.flatMap((c) => c.ids)
  const tabId = activeId && ids.includes(activeId) ? activeId : (ids[0] ?? null)

  const { openId, setOpenId } = useTaskParam()
  const cards = useRowRefs()
  // The open card's column comes into sight, however far along the board it is.
  const isShown = useIsShown()
  useEffect(() => {
    if (openId && isShown)
      cards.get(openId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- about the card opening.
  }, [openId, isShown])
  const pane = useRowPane({
    rows: cards,
    tasks: all,
    settled: true,
    openId,
    setOpenId,
    heading: () => document.querySelector<HTMLElement>('h1'),
  })

  const actions = useTaskActions()
  /** A new stage for one node: logged, and its status left as it is. */
  const move = (id: TaskId, to: StageId) => {
    if (byId.get(id)?.stageId === to) return
    actions.patch(id, { stageId: to })
  }
  // A card moved from the keyboard keeps focus once it has been drawn in its new column (the change
  // reaches the cache a tick after the key), or the strip it went into has it.
  const focusNext = useRef<{ card: TaskId; in: StageId } | { strip: StageId } | null>(null)
  useEffect(() => {
    const next = focusNext.current
    if (!next) return
    const el =
      'card' in next
        ? cards.get(next.card)
        : document.querySelector<HTMLElement>(`[data-stage-strip="${next.strip}"]`)
    if (!el) return
    if (
      'card' in next &&
      el.closest<HTMLElement>('[data-stage-column]')?.dataset.stageColumn !== next.in
    )
      return
    focusNext.current = null
    el.focus()
  })
  const [lifted, setLifted] = useState<TaskId | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const arrow = ARROWS.find((k) => k === e.key)
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-stage-card]')?.dataset
      .stageCard
    if (!arrow || !id || e.ctrlKey || e.metaKey || e.shiftKey) return
    const from = idFrom(taskId, id)
    if (e.altKey) {
      if (arrow === 'ArrowUp' || arrow === 'ArrowDown') return
      e.preventDefault()
      const here = data.stages.findIndex((s) => s.id === byId.get(from)?.stageId)
      const to = data.stages[here + (arrow === 'ArrowLeft' ? -1 : 1)]
      if (here < 0 || !to) return
      move(from, to.id)
      // Its pane may be closing still, and would send the focus to a card beside where it was.
      pane.focus.forget(from)
      focusNext.current = opened(to) ? { card: from, in: to.id } : { strip: to.id }
      return
    }
    e.preventDefault()
    const next = cardBeside(order, from, arrow)
    if (next === from) return
    setActiveId(next)
    cards.get(next)?.focus()
  }

  const stageOf = (over: unknown): StageId | null => {
    const id = typeof over === 'string' ? over : null
    return id && data.stages.some((s) => s.id === id) ? idFrom(stageIdSchema, id) : null
  }
  /** Where a card stands in a stage, the tasks being as they are or as a drop would leave them. */
  const placeIn = (tasks: typeof all, id: TaskId, stage: StageId): DragPlace | null => {
    const column = stageColumns(tasks, data.stages, { today, timeZone }, data).find(
      (c) => c.stage.id === stage,
    )
    const at = column ? column.cards.findIndex((c) => c.task.id === id) : -1
    return !column || at < 0 ? null : { in: column.stage.name, at: at + 1, of: column.cards.length }
  }
  const announcements = dragAnnouncements({
    name: (id) => byId.get(idFrom(taskId, id))?.title ?? '',
    from: (id) => {
      const task = byId.get(idFrom(taskId, id))
      return task?.stageId ? placeIn(all, task.id, task.stageId) : null
    },
    placeOf: (id, over) => {
      const task = idFrom(taskId, id)
      const to = stageOf(over)
      if (!to) return null
      const moved = all.map((t) => (t.id === task ? { ...t, stageId: to } : t))
      return placeIn(moved, task, to)
    },
  })
  const card = lifted ? columns.flatMap((c) => c.cards).find((c) => c.task.id === lifted) : null
  const project = useEveryProject().data?.find((p) => p.id === projectId)
  const [editing, setEditing] = useState(false)

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        {columnsSwitch}
        <span aria-hidden="true" className="flex-1" />
        <Button
          look="secondary"
          onClick={() => {
            // One sheet at a time on the right: the stages, or a task.
            setOpenId(null)
            setEditing(true)
          }}
        >
          <EditIcon size={14} aria-hidden="true" />
          Edit stages
        </Button>
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        accessibility={{ announcements }}
        onDragStart={({ active }) => setLifted(idFrom(taskId, String(active.id)))}
        onDragCancel={() => setLifted(null)}
        onDragEnd={({ active, over }) => {
          setLifted(null)
          const to = stageOf(over?.id)
          if (to) move(idFrom(taskId, String(active.id)), to)
        }}
      >
        <div
          id={BOARD_ID}
          data-board="stage"
          data-keeps-place="board"
          onKeyDown={onKeyDown}
          // At least 240 a column, scrolling sideways in here, not the page. Its height is the
          // window's less the frame and the page above it, the status bar's 1.5rem too.
          className="relative flex min-w-0 gap-3 max-md:flex-col md:h-[calc(100dvh-17.5rem)] md:min-h-96 md:overflow-x-auto md:pb-1"
        >
          {columns.map(({ stage, cards: list }) =>
            opened(stage) ? (
              <StageColumnView
                key={stage.id}
                projectId={projectId}
                stage={stage}
                count={list.length}
                onHide={
                  stage.collapsed
                    ? () =>
                        setShownFolded((now) => {
                          const next = new Set(now)
                          next.delete(stage.id)
                          return next
                        })
                    : undefined
                }
              >
                {list.map((c) => (
                  <StageCardView
                    key={c.task.id}
                    card={c}
                    counts={counts.get(c.task.id)}
                    organisations={data.organisations}
                    now={now}
                    today={today}
                    timeZone={timeZone}
                    tabStop={c.task.id === tabId}
                    open={c.task.id === openId}
                    lifted={c.task.id === lifted}
                    cardRef={cards.ref(c.task.id)}
                    onOpen={() => setOpenId(c.task.id)}
                    onFocus={() => setActiveId(c.task.id)}
                  />
                ))}
              </StageColumnView>
            ) : (
              <StageStrip
                key={stage.id}
                stage={stage}
                count={list.length}
                onShow={() => setShownFolded((now) => new Set(now).add(stage.id))}
              />
            ),
          )}
          {pane.openTask && <UnderPane />}
        </div>
        <DragOverlay>
          {card && (
            <div className="flex cursor-grabbing flex-col gap-1 rounded-container bg-float px-2.5 py-2 shadow-float">
              <CardFace
                card={card}
                counts={counts.get(card.task.id)}
                organisations={data.organisations}
                now={now}
                today={today}
                timeZone={timeZone}
              />
            </div>
          )}
        </DragOverlay>
      </DndContext>
      {editing && project ? (
        <EditStages project={project} stages={data.stages} onClose={() => setEditing(false)} />
      ) : (
        pane.openTask && <TaskDetail task={pane.openTask} steps={pane.steps} onClose={pane.close} />
      )}
    </div>
  )
}

/** One stage's column: its dot, name, count and +, then its cards, the whole list, scrolling. */
function StageColumnView({
  projectId,
  stage,
  count,
  onHide,
  children,
}: {
  projectId: ProjectId
  stage: StageResponse
  count: number
  onHide: (() => void) | undefined
  children: ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id })
  const [adding, setAdding] = useState(false)
  return (
    <section
      ref={setNodeRef}
      aria-labelledby={`stage-${stage.id}`}
      data-stage-column={stage.id}
      // A stage with nothing in it gives its width to the ones that have.
      className={`flex min-w-0 flex-col rounded-container border border-line bg-chrome ${
        count === 0 && !adding ? 'md:flex-[0_0_180px]' : 'flex-1 basis-0 md:min-w-60'
      } ${isOver ? OVER : ''}`}
    >
      <h3 className="flex h-10 shrink-0 items-center gap-2 pr-1.5 pl-3 text-ui">
        {/* A stage folded by default stays quiet when it is opened. */}
        <i
          aria-hidden="true"
          className={`size-2 shrink-0 rounded-full ${stage.collapsed ? 'border-[1.5px] border-muted' : 'bg-muted'}`}
        />
        <span id={`stage-${stage.id}`} className="min-w-0 truncate font-medium text-ink">
          {stage.name}
        </span>
        <span data-count className="text-meta text-muted tabular-nums">
          {count}
        </span>
        <span aria-hidden="true" className="flex-1" />
        {onHide && (
          <button
            type="button"
            aria-label={`Fold ${stage.name}`}
            onClick={onHide}
            className={ICON_BUTTON}
          >
            <BarExpandIcon size={16} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          aria-label={`New in ${stage.name}`}
          onClick={() => setAdding(true)}
          className={ICON_BUTTON}
        >
          <NewIcon size={16} aria-hidden="true" />
        </button>
      </h3>
      <div
        data-keeps-place={`stage:${stage.id}`}
        className="relative flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2"
      >
        {adding && (
          <NewAtStage projectId={projectId} stage={stage} onDone={() => setAdding(false)} />
        )}
        {children}
      </div>
    </section>
  )
}

/** A node typed in at a stage: at the top of the project, to do, at this stage. */
function NewAtStage({
  projectId,
  stage,
  onDone,
}: {
  projectId: ProjectId
  stage: StageResponse
  onDone: () => void
}) {
  const title = useLineEntry()
  const send = title.sends((text, make) =>
    make(
      'task',
      (id) =>
        createTask({
          id: idFrom(taskId, id),
          projectId,
          title: text,
          parentId: null,
          stageId: stage.id,
        }),
      (there) => patchTask(there.id, { title: text }),
    ),
  )
  const create = useMutation({
    mutationFn: send,
    meta: { changes: ['task'], awaits: [projectTasksQuery(projectId).queryKey] },
    onSuccess: onDone,
  })
  const why = useId()
  const box = (
    <input
      autoFocus
      {...title.field({ onSubmit: create.mutate, busy: create.isPending, onCancel: onDone })}
      onBlur={() => {
        if (!title.value.trim()) onDone()
      }}
      aria-label={`New in ${stage.name}`}
      aria-invalid={create.isError ? true : undefined}
      aria-describedby={create.isError ? why : undefined}
      placeholder="Name"
      className={`h-8 shrink-0 rounded-container border bg-panel px-2.5 text-ui text-ink placeholder:text-muted ${
        create.isError ? 'border-stop' : 'border-line-strong'
      }`}
    />
  )
  return (
    <>
      {box}
      {/* The foot of the page says it; the box is described by it all the same. */}
      {create.isError && (
        <span id={why} hidden>
          {refusalText(create.error) ?? 'Couldn’t add it. Try again.'}
        </span>
      )}
    </>
  )
}

/** A stage folded by default: a strip with its dot, count and name; a card drops on it. */
function StageStrip({
  stage,
  count,
  onShow,
}: {
  stage: StageResponse
  count: number
  onShow: () => void
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id })
  return (
    <button
      ref={setNodeRef}
      type="button"
      aria-expanded={false}
      aria-label={`${stage.name}, ${count}`}
      data-stage-strip={stage.id}
      onClick={onShow}
      className={`flex shrink-0 items-center gap-2 rounded-container border border-line bg-chrome text-muted hover:bg-hover max-md:h-10 max-md:px-3 md:w-10 md:flex-col md:py-3 ${
        isOver ? OVER : ''
      }`}
    >
      <i aria-hidden="true" className="size-2 shrink-0 rounded-full border-[1.5px] border-muted" />
      <span className="text-meta text-muted tabular-nums">{count}</span>
      <span className="text-ui font-medium text-ink md:[writing-mode:vertical-rl]">
        {stage.name}
      </span>
    </button>
  )
}

type CardProps = {
  card: StageCard
  counts: { done: number; counted: number; backlog: number } | undefined
  organisations: ProjectTasks['organisations']
  now: Date
  today: string
  timeZone: string
}

/** One node's card, dragged by the pointer and opened by a click or Enter. */
function StageCardView({
  tabStop,
  open,
  lifted,
  cardRef,
  onOpen,
  onFocus,
  ...face
}: CardProps & {
  tabStop: boolean
  open: boolean
  lifted: boolean
  cardRef: (el: HTMLElement | null) => () => void
  onOpen: () => void
  onFocus: () => void
}) {
  const { listeners, setNodeRef } = useDraggable({ id: face.card.task.id })
  return (
    <button
      ref={(el) => {
        setNodeRef(el)
        const forget = cardRef(el)
        return () => {
          setNodeRef(null)
          forget()
        }
      }}
      {...listeners}
      type="button"
      tabIndex={tabStop ? 0 : -1}
      data-stage-card={face.card.task.id}
      aria-current={open ? 'true' : undefined}
      onClick={onOpen}
      onFocus={onFocus}
      className={`flex w-full shrink-0 flex-col gap-1 rounded-container border px-2.5 py-2 text-left outline-none ${
        lifted
          ? 'border-dashed border-line-strong bg-transparent *:invisible'
          : 'border-line bg-panel hover:border-line-strong focus-visible:border-transparent focus-visible:shadow-[0_0_0_2px_var(--color-task)] aria-[current]:border-transparent aria-[current]:shadow-[0_0_0_2px_var(--color-task)]'
      }`}
    >
      <CardFace {...face} />
    </button>
  )
}

/**
 * What a card says, only the lines it has data for: the path above a node below the top; the node's
 * organisation, name and progress; the next leaf to do; the next meeting; how long it has been at
 * the stage, amber once that is two weeks, its deadline and the day a reply is awaited by. With
 * nothing more than its name, one line: name, days, progress.
 */
const Meeting = KIND_ICON.meeting

function CardFace({ card, counts, organisations, now, today, timeZone }: CardProps) {
  const { task, path, next, days, meeting, followUp } = card
  const orgOf = (id: TaskId) => organisations[id]?.map((o) => o.title)
  const top = path[0]
  const progress = counts ? (
    <span className="flex shrink-0 items-center gap-1.5">
      <ProgressSquare status={task.status} children={counts} />
      <span className="text-meta text-muted tabular-nums">
        {counts.done}/{counts.counted}
      </span>
    </span>
  ) : (
    <span aria-hidden="true" className="flex shrink-0">
      <StatusMark status={task.status} size={16} />
    </span>
  )
  const waited =
    days === null ? null : (
      <span
        data-stage-days={days >= STALE_DAYS ? 'stale' : 'fresh'}
        title={`In this stage for ${days} day${days === 1 ? '' : 's'}`}
        className={`inline-flex shrink-0 items-center gap-1 text-meta tabular-nums ${
          days >= STALE_DAYS ? 'text-warn-t' : 'text-muted'
        }`}
      >
        {days}d
      </span>
    )
  const due = <DateChip task={task} today={today} timeZone={timeZone} />
  const hasDue = task.dueAt !== null && card.dueDay !== null
  const awaited = followUp && <FollowUpChip {...followUp} today={today} />
  const own = orgOf(task.id)
  const nameRow = (
    <span className="flex min-w-0 items-center gap-2">
      {own && <OrganisationMark names={own} />}
      <span data-stage-title className="min-w-0 flex-1 truncate text-ui font-medium text-ink">
        {task.title}
      </span>
      {/* With nothing else to say, the days sit on the name's line. */}
      {!top && !next && !meeting && !hasDue && !followUp && waited}
      {progress}
    </span>
  )
  return (
    <>
      {top && (
        <span data-stage-path className="flex min-w-0 items-center gap-2 text-meta text-muted">
          {orgOf(top.id) && <OrganisationMark names={orgOf(top.id)!} />}
          <span className="truncate">{path.map((t) => t.title).join(' / ')}</span>
        </span>
      )}
      {nameRow}
      {next && (
        <span data-stage-next className="flex min-w-0 items-center gap-2 text-ui text-muted">
          <span aria-hidden="true" className="flex shrink-0">
            <StatusMark status={next.status} size={16} />
          </span>
          <span className="truncate">{next.title}</span>
        </span>
      )}
      {meeting && (
        <span data-stage-meeting className="flex min-w-0 items-center gap-2 text-ui">
          <Meeting size={16} aria-hidden="true" className="shrink-0 text-meeting" />
          <span className="sr-only">Next meeting </span>
          <span className="min-w-0 flex-1 truncate text-muted">{meeting.title}</span>
          <span className="shrink-0 font-mono text-meta text-meeting-t">
            {meetingWhen(meeting.startsAt, timeZone, now)}
          </span>
        </span>
      )}
      {(top || next || meeting || hasDue || followUp) && (waited || hasDue || followUp) && (
        <span className="flex min-w-0 items-center gap-2">
          {waited}
          <span aria-hidden="true" className="flex-1" />
          {due}
          {awaited}
        </span>
      )}
    </>
  )
}

/** The day a reply is awaited by, or is mine to give by: the communication tint, warn once it has passed. */
function FollowUpChip({
  on,
  turn,
  channel,
  today,
}: Required<NextAbout>['followUp'] & { today: string }) {
  const said = followUpWords(on, today)
  const step = stepOf(turn, channel)
  const Icon = turn === 'me' ? ReplyIcon : FollowUpIcon
  return (
    <span
      data-stage-follow-up={said.late ? 'late' : 'soon'}
      title={
        turn === 'me'
          ? stepLine(step, on, today)
          : `Awaiting a reply, follow up ${shortDay(on, today)}`
      }
      className={`${CHIP} ${
        said.late ? DUE_CHIP.late : 'bg-communication-bg text-communication-t'
      }`}
    >
      <span className="sr-only">{STEP_NAME[step]} </span>
      <Icon size={12} aria-hidden="true" className="shrink-0" />
      {said.text}
    </span>
  )
}
