import { lazyPage } from '../../platform/ui/lazyPage'
import { idFrom, projectId, taskId, type TaskId } from '@ctws/contracts'
import { EditStagesSheet, PhoneProjectTree } from './components/PhoneProjectTree'
import { ByStageIcon } from '../../platform/ui/icons'
import type { WorkspaceModule } from '../../shell/contract'
import { prefetchLunarName } from '../../shell/calendar'
import { topPage, type PageHandle } from '../../shell/layout'
import {
  allTasksQuery,
  movementQuery,
  patchTask,
  projectTasksQuery,
  readyQuery,
  taskCalendarQuery,
  taskKeys,
  todayQuery,
} from './api'
import { PROJECT_VIEWS, ProjectTasks } from './components/ProjectBlock'
import { openOf, PersonTaskRow } from './components/PersonTaskRow'
import { ProjectOutline } from './components/ProjectOutline'
import { ProjectCardFacts, ProjectMoved, useProjectOrder } from './components/ProjectFacts'
import { mondayOf } from './hooks/useReviewWeek'
import { OpenTaskCount, ReviewMoreCount, TaskStatusLine, TodayCount } from './components/TaskKind'
import { useInboxCapture, useTaskEntries } from './hooks/contributions'
import { TASKS_ID, taskPage } from './logic/id'
import { revealHref } from './logic/crumb'
import { todayLists } from './components/TodayLists'
import { describeTaskChange } from './logic/describeChange'
import { TASK_KEYS } from './logic/keys'
import { tasksWord } from './logic/tasksWord'
import { TaskFact, TaskMark, TaskTagName } from './components/TaskFacts'
import { ReadyBlock, ReadyPhone } from './pages/today/ReadyBlock'
import { WeekBlock, WeekPhone } from './pages/today/WeekBlock'
import { hasParentTasks, openTasksOf } from './logic/openTasks'
import { MoveUnderParent } from './components/MoveUnderParent'
import { NewTask } from './components/NewTask'
import { AllTasks } from './pages/AllTasks'
import { OpenTask } from './pages/OpenTask'
import { TasksSidebar } from './components/TasksSidebar'
import { TaskNarrow } from './components/TaskNarrow'
import { ReviewWeeks } from './pages/ReviewWeeks'
import { Today } from './pages/Today'
import { useFinishedOn } from './hooks/useFinishedOn'
import { WRAP_UP, wrapUpPath } from './logic/wrapUp'
import { NowWidget } from './widgets/Now'
import { repeatName } from './logic/repeat'
import { useAnyTask } from './hooks/useAnyTask'
const WrapUp = lazyPage(() => import('./pages/WrapUp').then((m) => m.WrapUp))
const Review = lazyPage(() => import('./pages/Review').then((m) => m.Review))

// Today and Review live here, not in the shell: they are defined by task semantics.

export const taskModule: WorkspaceModule = {
  id: TASKS_ID,
  label: 'Tasks',
  inTeams: true,
  pages: [
    {
      id: 'today',
      to: '/today',
      label: 'Today',
      inTeams: true,
      end: true,
      chord: 'today',
      Count: TodayCount,
      icon: (
        <>
          <circle cx="11" cy="11" r="7.5" />
          <path d="M11 5.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" stroke="none" />
        </>
      ),
    },
    // Done is a view of Review, not a page of its own: both answer what I did.
    {
      id: 'review',
      to: '/review',
      label: 'Review',
      end: false,
      chord: 'review',
      Sidebar: { label: 'Weeks', List: ReviewWeeks },
      MoreCount: ReviewMoreCount,
      moreTo: (today) => `/review?week=${mondayOf(today)}`,
    },
  ],
  kind: {
    label: 'Tasks',
    to: `/${TASKS_ID}`,
    Count: OpenTaskCount,
    List: TasksSidebar,
    Status: TaskStatusLine,
    order: 10,
  },
  // Today and Review are pages across kinds, at the root; a task's own address stays here.
  places: [
    {
      path: '/today',
      inTeams: true,
      element: <Today />,
      handle: {
        ...topPage('Today'),
        // Today's own rows, every module's blocks and day entries, and its lunar name: started
        // together, as soon as the session is known.
        prefetch: ({ qc, today, registry }) => {
          void qc.prefetchQuery(todayQuery(today))
          for (const block of registry.todayBlocks) block.prefetch(qc, today)
          for (const p of registry.calendar) p.prefetch?.(qc, { from: today, to: today })
          prefetchLunarName(qc, today)
        },
      } satisfies PageHandle,
    },
    {
      path: WRAP_UP,
      element: <WrapUp />,
      handle: {
        useCrumbs: () => [{ label: 'Today', to: '/today' }, { label: 'Wrap up' }],
      } satisfies PageHandle,
    },
    { path: '/review', element: <Review />, handle: topPage('Review') },
  ],
  wrapUp: { to: wrapUpPath, useFinished: useFinishedOn },
  routes: [
    {
      index: true,
      element: <AllTasks />,
      handle: {
        ...topPage('Tasks'),
        prefetch: ({ qc }) => void qc.prefetchQuery(allTasksQuery()),
      } satisfies PageHandle,
    },
    { path: ':id', element: <OpenTask /> },
  ],
  capture: { kind: 'task', useTarget: useInboxCapture, repeatName },
  creates: [{ kind: 'task', key: 't', label: 'Task', Dialog: NewTask }],
  firstStep: {
    kind: 'task',
    title: 'New task',
    words: 'With a project, or without one',
    order: 10,
    useAny: useAnyTask,
  },
  teamStep: {
    kind: 'task',
    title: 'New task',
    words: 'With a person, or without one',
    order: 10,
    useAny: useAnyTask,
  },
  chords: [
    { id: 'tasks', key: 'k', label: 'Tasks', resolve: () => `/${TASKS_ID}`, order: 25 },
    { id: 'today', key: 't', label: 'Today', resolve: () => '/today', order: 10 },
    {
      id: 'review',
      key: 'v',
      label: 'Review',
      resolve: () => '/review',
      order: 20,
    },
  ],
  calendar: {
    label: 'Tasks',
    inTeams: true,
    useEntries: useTaskEntries,
    prefetch: (qc, range) => void qc.prefetchQuery(taskCalendarQuery(range)),
    // `planned` and `due` are the words too. A task opens in its project, where every task is.
    show: (e) => ({
      to: e.projectId ? `/projects/${e.projectId}?task=${e.id}` : taskPage(e.id),
      label: e.kind,
    }),
  },
  widgets: [{ place: 'now', inTeams: true, Component: NowWidget }],
  // A person's page draws the tasks linked to them by when they are due.
  person: { Linked: { kind: 'task', Row: PersonTaskRow, count: openOf } },
  project: {
    Main: {
      Component: ProjectTasks,
      views: PROJECT_VIEWS,
      Phone: PhoneProjectTree,
      prefetch: (qc, projectId) => void qc.prefetchQuery(projectTasksQuery(projectId)),
      more: [{ label: 'Edit stages', icon: ByStageIcon, Sheet: EditStagesSheet }],
    },
    Card: { Moved: ProjectMoved, Facts: ProjectCardFacts, useOrder: useProjectOrder },
    Outline: ProjectOutline,
    count: openTasksOf,
    counts: ['task'],
    Parents: { has: hasParentTasks, Step: MoveUnderParent },
    contents: async (qc, projectId) => {
      const { tasks } = await qc.fetchQuery(projectTasksQuery(projectId))
      return tasks.length === 0 ? null : tasksWord(tasks.length)
    },
  },
  keys: TASK_KEYS,
  // A task has no page of its own: its address opens its tree, where its parent and siblings are.
  today: [
    {
      id: 'ready',
      title: 'Ready to start',
      order: 20,
      inTeams: true,
      Block: ReadyBlock,
      // The private one has it on the Workbench only.
      TeamPhone: ReadyPhone,
      prefetch: (qc, today) => void qc.prefetchQuery(readyQuery(today)),
      key: (today) => readyQuery(today).queryKey,
    },
    {
      id: 'week',
      title: 'This week',
      order: 30,
      inTeams: true,
      Block: WeekBlock,
      TeamPhone: WeekPhone,
      prefetch: (qc, today) => void qc.prefetchQuery(movementQuery(today)),
      key: (today) => movementQuery(today).queryKey,
    },
  ],
  lists: todayLists,
  relations: [
    {
      type: 'task',
      kind: 'Task',
      plural: 'Tasks',
      to: taskPage,
      // `?reveal=` makes `TaskTree` unfold the ancestors and focus the row, which may be folded away.
      found: (t) =>
        t.type === 'task'
          ? revealHref(idFrom(projectId, t.projectId), idFrom(taskId, t.id))
          : taskPage(t.id),
      Mark: TaskMark,
      Fact: TaskFact,
      TagName: TaskTagName,
      describeChange: describeTaskChange,
      finish: (id) => patchTask(id as TaskId, { status: 'done' }),
      Narrow: TaskNarrow,
      ownButtons: true,
    },
  ],
  // A task row names its project, and search says whether that project is archived.
  reads: [{ queryKey: taskKeys.all, of: ['task', 'project'] }],
}
