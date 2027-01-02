import type { AllTasksResponse, ProjectId, TaskId, TaskResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useAccountToday } from '../../../shell/auth'
import { useShowInInspector } from '../../../shell/inspector'
import { ProjectSquare, useProjects } from '../../../shell/projects'
import { useRemind } from '../../../shell/reminders'
import { projectTasksQuery } from '../api'
import { useTaskActions } from '../hooks/useTaskActions'
import type { OpenTask } from '../logic/allTasks'
import { waitingOn } from '../logic/blockedLabel'
import { FOUND } from '../logic/ownWrites'
import { toggleDoneTarget } from '../logic/status'
import { flatten, type FlatRow } from '../logic/tree/flatten'
import { MoveTask } from './MoveTask'
import { PhoneTaskRow } from './PhoneProjectTree'
import { TaskDetail } from './TaskDetail'
import { TaskRow } from './TaskRow'
import { TaskRowMore } from './TaskRowMore'
import { RemindDay, treeCol } from './TaskRowParts'
import { pageHeading } from './TaskTree'
import { useRowMenu } from './tree/useRowMenu'
import { useTreeKeys } from './tree/useTreeKeys'
import { useLinkedTaskInSheet, useOwnTask, useTaskParam } from './tree/useTreeParams'
import { useRowPane, useRowRefs } from './useRowPane'

const nothing = () => {}

type Props = {
  tasks: readonly OpenTask[]
  from: AllTasksResponse
  /** Each says the day of its reminder. */
  reminded: boolean
  /** The search and the filters that leave these, as one text. */
  narrowedBy: string
}

/** Tasks out of their trees, each a row that says what it is part of. */
export function FoundTasks({ phone, ...found }: Props & { phone: boolean }) {
  const [moving, setMoving] = useState<TaskResponse | null>(null)
  const Rows = phone ? PhoneRows : DeskRows
  return (
    <>
      <Rows {...found} onMove={setMoving} />
      {moving && <Mover task={moving} onClose={() => setMoving(null)} />}
    </>
  )
}

function DeskRows({
  tasks,
  from,
  reminded,
  narrowedBy,
  onMove,
}: Props & { onMove: (t: TaskResponse) => void }) {
  const actions = useTaskActions()
  const remind = useRemind()
  const today = useAccountToday()
  const handles = useRowRefs()
  const { openId: asked, setOpenId } = useTaskParam()
  const byId = new Map(tasks.map((t) => [t.task.id, t]))
  const own = useOwnTask(asked, asked !== null && byId.has(asked))
  const { openId } = own
  const pane = useRowPane({
    rows: handles,
    tasks: tasks.map((t) => t.task),
    settled: true,
    openId,
    setOpenId,
    heading: pageHeading,
    leavesBy: FOUND,
    // A reminder is the person's own too, whoever's the task is.
    narrowedBy: `${narrowedBy} ${openId && reminded ? from.reminders[openId] : ''}`,
    elsewhere: own,
  })
  const [activeId, setActiveId] = useState<TaskId | null>(null)
  const tabId = activeId && byId.has(activeId) ? activeId : tasks[0]?.task.id
  const rows: FlatRow[] = tasks.map(({ task }) => ({
    id: task.id,
    parentId: null,
    depth: 1,
    subtreeHeight: 1,
    hasChildren: false,
    collapsed: false,
  }))
  // A row that leaves the list as it is finished hands its focus to its neighbour.
  const setStatus = (id: TaskId, ...[to]: [Parameters<typeof actions.setStatus>[1]]) => {
    if (byId.get(id)?.isParent) return
    pane.focus.expect(id)
    actions.setStatus(id, to, () => pane.focus.drop(id))
  }
  const menu = useRowMenu(handles)
  const onKeyDown = useTreeKeys({
    rows: () => rows,
    statusOf: (id) => byId.get(id)?.task.status ?? 'todo',
    setStatus: (row, status) => setStatus(row.id, status),
    open: (id) => setOpenId(id),
    // A list by day has no levels and no place for a new row.
    addChild: nothing,
    addSibling: nothing,
    move: nothing,
    toggle: nothing,
    select: nothing,
    focusRow: (row) => {
      if (row) handles.get(row.id)?.focus()
    },
    moveTo: (id) => {
      const t = byId.get(id)
      if (t) onMove(t.task)
    },
    remind: (id) => {
      const t = byId.get(id)
      if (t) remind({ type: 'task', id, title: t.task.title })
    },
    menu: menu.openByKey,
    selected: () => {
      const id = handles.focused()
      const t = id && byId.get(id)?.task
      return t ? { id, title: t.title, moveTo: () => onMove(t), grows: false } : null
    },
  })
  const stages = new Map(from.projects.flatMap((p) => p.stages.map((s) => [s.id, s])))
  return (
    <>
      <ul data-found-tasks className="flex flex-col">
        {tasks.map((found, i) => {
          const { task } = found
          const stage = task.stageId ? stages.get(task.stageId) : undefined
          return (
            <TaskRow
              key={task.id}
              row={rows[i]!}
              task={task}
              aged={false}
              counts={from.children[task.id]}
              opensGroup={false}
              stage={stage ? { name: stage.name, quiet: stage.collapsed } : null}
              blockedBy={from.blockers[task.id]}
              organisations={from.organisations[task.id]}
              state={{
                open: task.id === pane.openTask?.id,
                selected: false,
                tabStop: task.id === tabId,
              }}
              handleRef={handles.ref(task.id)}
              on={{
                focus: () => setActiveId(task.id),
                setStatus: (status) => setStatus(task.id, status),
                toggle: nothing,
                keyDown: (e) => onKeyDown(e, task.id),
                open: () => setOpenId(task.id),
                toggleSelected: () => setOpenId(task.id),
              }}
              under={
                <PartOf
                  found={found}
                  remindOn={reminded && from.reminders[task.id]}
                  today={today}
                />
              }
              remindOn={reminded ? from.reminders[task.id] : undefined}
              onMenu={() => menu.open(task.id)}
              more={
                <TaskRowMore
                  task={task}
                  assign={actions.assign}
                  onOpen={() => setOpenId(task.id)}
                  onMove={() => onMove(task)}
                  held={menu.held(task.id)}
                />
              }
            />
          )
        })}
      </ul>
      {pane.openTask && <TaskDetail task={pane.openTask} steps={pane.steps} onClose={pane.close} />}
    </>
  )
}

function PhoneRows({
  tasks,
  from,
  reminded,
  onMove,
}: Props & { onMove: (t: TaskResponse) => void }) {
  const actions = useTaskActions()
  const inspect = useShowInInspector()
  const today = useAccountToday()
  useLinkedTaskInSheet()
  const stages = new Map(from.projects.flatMap((p) => p.stages.map((s) => [s.id, s])))
  return (
    <ul data-found-tasks className="flex flex-col">
      {tasks.map((found, i) => {
        const { task } = found
        const stage = task.stageId ? stages.get(task.stageId) : undefined
        const open = () => inspect({ type: 'task', id: task.id })
        return (
          <PhoneTaskRow
            key={task.id}
            task={task}
            counts={from.children[task.id]}
            first={i === 0}
            stage={stage && { name: stage.name, quiet: stage.collapsed }}
            under={
              <PartOf found={found} remindOn={reminded && from.reminders[task.id]} today={today} />
            }
            waiting={waitingOn(from.blockers[task.id])}
            today={today}
            onDone={() => actions.setStatus(task.id, toggleDoneTarget(task.status))}
            onOpen={open}
            more={
              <TaskRowMore
                task={task}
                assign={actions.assign}
                onOpen={open}
                onMove={() => onMove(task)}
              />
            }
          />
        )
      })}
    </ul>
  )
}

/** Its project's square, then the task it is part of, or the project where it is at the top. */
function PartOf({
  found: { task, under },
  remindOn,
  today,
}: {
  found: OpenTask
  remindOn: string | false | undefined
  today: string
}) {
  const project = useProjects().data?.find((p) => p.id === task.projectId)
  return (
    <span data-part-of className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
      {project && (
        <>
          <ProjectSquare project={project} />
          {under && <span className="sr-only">{project.name}, </span>}
        </>
      )}
      <span className="min-w-0 truncate">{under ?? project?.name}</span>
      {remindOn && (
        <span className={`ml-1.5 flex ${treeCol().remindUnder}`}>
          <RemindDay day={remindOn} today={today} />
        </span>
      )}
    </span>
  )
}

/** Move to…, with the task's project read: how deep it is, and where Undo puts it back. */
function Mover({ task, onClose }: { task: TaskResponse; onClose: () => void }) {
  const projectId: ProjectId = task.projectId
  const tasks = useQuery(projectTasksQuery(projectId)).data?.tasks ?? []
  const height = flatten(tasks, new Set<TaskId>()).find((r) => r.id === task.id)?.subtreeHeight
  return <MoveTask task={task} height={height ?? 1} onClose={onClose} />
}
