import {
  type CalendarEntry,
  type LinkCandidate,
  type ObjectType,
  type ProjectResponse,
  type PersonId,
  type ProjectId,
  type Repeat,
  type TaskId,
} from '@ctws/contracts'
import type { MutationKey, QueryClient, QueryKey, UseQueryOptions } from '@tanstack/react-query'
import type { ComponentType, ReactNode } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { MakeOnce } from '../platform/forms/saves'
import type { KeyTable } from '../platform/keyboard/keyTable'
import type { IconComponent, Kind } from '../platform/ui/icons'

/**
 * What a module declares. The shell owns auth, the frame, overlays, projects, the edge table and
 * the cross-module surfaces; a module owns its tables, its routes and what it adds to those.
 */
export type WorkspaceModule = {
  /** The namespace for `/<id>/…` and `/api/v1/<id>/…`. Stable: it is in bookmarked URLs. */
  id: string
  /** How the module names itself where a result says where it came from. Text, never a colour. */
  label: string
  /** Pages offered for the top of the rail; the app's `pinned` config picks which are shown. */
  pages?: readonly ModulePage[]
  /** The kind's one entry in Things. A module never adds rows to the rail; more pages are tabs. */
  kind?: KindEntry
  /** Mounted by the shell under `/<id>/`, so the paths are relative. */
  routes: RouteObject[]
  /** Pages across kinds this module defines (Today, Review), mounted at the root. */
  places?: RouteObject[]
  capture?: CaptureContribution
  chords?: Chord[]
  /** What this module can make from anywhere: `N` then the creator's key, and the New menu. */
  creates?: readonly Creator[]
  project?: ProjectContribution
  /** What this module adds to a person's page. */
  person?: PersonContribution
  /**
   * The module's key tables, in its order: the keyboard help shows them, the switch there silences
   * their single keys, and the components that answer them bind their actions from them.
   */
  keys?: readonly KeyTable[]
  /**
   * Dated things for the shell's calendar. The server decides each entry's day in the account's
   * zone; a client turning an instant into a day would put a 23:00 deadline on the wrong square.
   */
  calendar?: CalendarContribution
  /** What it shows on the workbench, each in its place there. */
  widgets?: readonly Widget[]
  /** Its row in a new account's "Start here", until one of its things is made. */
  firstStep?: FirstStep
  /**
   * Blocks in Today's right column: what to answer, start or remember today. Ordered
   * across modules by `order`: Follow up, Ready to start, This week, Birthdays.
   */
  today?: readonly TodayBlock[]
  /** Where this module's things live, for the shell's edge table and backlinks. */
  relations?: readonly RelationContribution[]
  /** Full lists a block's "All N" opens in the inspector. */
  lists?: readonly InspectorList[]
  /** What it counts of a week, for the review. */
  weekCounts?: readonly WeekCount[]
  /** The page a day is wrapped up on. One module has it. */
  wrapUp?: WrapUpContribution
  /** The day's own note, written in place on that page: a block. One module has it. */
  DayNote?: ComponentType<{ day: string }>
  /**
   * What the module's queries show, by key prefix: a write that changes one of those kinds of
   * thing refreshes them, and no write that changes none of them does.
   */
  reads: readonly Reads[]
}

/** Queries under one key prefix, and every kind of thing whose change can alter their answer. */
export type Reads = { queryKey: QueryKey; of: readonly ObjectType[] }

/** What a module adds to a project. Components, so the shell never knows the module's endpoints. */
export type ProjectContribution = {
  /**
   * The rows a project's page is about, like the task tree, and the views its head switches
   * between, the first the default. At most one module gives them.
   */
  Main?: {
    Component: ComponentType<{ projectId: ProjectId; view: string }>
    views: readonly [ProjectView, ...ProjectView[]]
    /** What it is on a phone, where there is one view and no dragging. */
    Phone?: ComponentType<{ projectId: ProjectId }>
    /** What the project's "…" also offers, each in a panel: Edit stages. Not the inbox's. */
    more?: readonly {
      label: string
      icon: IconComponent
      Sheet: ComponentType<{ projectId: ProjectId; onClose: () => void }>
    }[]
    /** Starts what `Component` will read, when the project's page is opened. */
    prefetch?: (qc: QueryClient, projectId: ProjectId) => void
  }
  /**
   * This module's own things in a project, for their block on its page: the meetings
   * coming up, the people on it, its reading. The shell puts them with what is linked to the
   * project by hand, and the block's + makes a new one in the project.
   */
  Things?: {
    kind: ObjectType
    /** A hook: called once per page, in registry order. */
    useThings: (projectId: ProjectId) => OwnThings
    /** Starts what `useThings` will read, when the project's page is opened. */
    prefetch?: (qc: QueryClient, projectId: ProjectId, today: string) => void
  }
  /**
   * A project's card on the overview, at most one module's: `Moved` beside
   * its name, `Facts` under it, and `useOrder`, a hook called once a page, the cards' order.
   */
  Card?: {
    Moved: ComponentType<{ project: ProjectResponse }>
    Facts: ComponentType<{ project: ProjectResponse }>
    useOrder: () => (a: ProjectResponse, b: ProjectResponse) => number
  }
  /**
   * The open project's outline under its row in the sidebar: what to jump
   * to on its page. At most one module gives one.
   */
  Outline?: ComponentType<{ projectId: ProjectId }>
  /**
   * The project's rows as its narrow page in the inspector has them: the top level
   * only, and a way to the whole tree. At most one module gives them.
   */
  Narrow?: ComponentType<{ projectId: ProjectId }>
  /**
   * How many of this module's things wait in a project, beside its name in the rail. At most one
   * module gives one; zero is shown as nothing.
   */
  count?: (project: ProjectResponse) => number
  /** The kinds of thing whose numbers the server adds to each project's `columns` for this module. */
  counts?: readonly ObjectType[]
  /** What deleting a project takes with it, as a phrase ("12 tasks"), or null for nothing. */
  contents?: (qc: QueryClient, projectId: ProjectId) => Promise<string | null>
  /**
   * What goes on by itself in a project once it is archived, and the way to end it. At most one
   * module gives it.
   */
  Repeats?: {
    query: (projectId: ProjectId) => UseQueryOptions<Repeating[]> & { queryKey: QueryKey }
    end: (ids: readonly string[], now: Date) => Promise<void>
  }
  /**
   * Move to…'s second step: whether a project has things to put a task under, and the
   * step that picks one. At most one module gives it.
   */
  Parents?: {
    has: (project: ProjectResponse | undefined) => boolean
    Step: ComponentType<ParentStepProps>
  }
}

/**
 * Something that comes round again in a project: how often in words ("every 2 weeks"), the day of
 * the next one, and how many came before it.
 */
export type Repeating = {
  id: string
  title: string
  every: string | null
  next: string
  earlier: number
}

/** What Move to…'s second step is given, and answers with. */
type ParentStepProps = {
  project: { id: ProjectId; name: string }
  /** How many levels what is put there takes: one for a new line, more for a task with children. */
  height: number
  /** The task being moved: neither it nor what is under it can be its own parent. */
  moving?: TaskId | null
  busy: boolean
  error: string | null
  onPick: (parent: { id: TaskId; title: string }) => void
  back: () => void
  /** The whole picker shut, from the step: a phone's ×, where there is no Esc. */
  close: () => void
}

type ProjectView = {
  id: string
  label: string
  icon?: IconComponent
  /** It takes the page's full width, and the project's blocks go under it (the board). */
  wide?: boolean
}

export type PersonContribution = {
  /**
   * A block of the module's own, across the page above the others: Communication's threads with
   * them, a row each.
   */
  Block?: ComponentType<{ personId: PersonId; name: string }>
  /**
   * This module's own things with a person, for their block on the person's page: the meetings
   * they are in, the reading they recommended. The shell puts them with what is linked by hand.
   */
  Things?: {
    kind: ObjectType
    /** A hook: called once per page, in registry order. */
    useThings: (personId: PersonId) => OwnThings
    /** Starts what `useThings` will read, when the person's page is opened. */
    prefetch?: (qc: QueryClient, personId: PersonId, today: string) => void
  }
  /**
   * How a linked thing of this module's kind is drawn on a person's page: a task
   * with its status and when it is due, not the sentence that linked it; and its block's count in
   * the module's words ("3 open").
   */
  Linked?: {
    kind: ObjectType
    Row: ComponentType<{ thing: LinkCandidate }>
    count?: (things: readonly LinkCandidate[]) => ReactNode
  }
}

/** One of a module's things in a project, as its block lists it. */
type OwnThing = {
  id: string
  title: string
  /** Where it opens, when not the kind's own address (a meeting's next occurrence). */
  to?: string
  /** A word or two in the row's first column: "Thu 14:00". */
  lead?: string | null
  /** Its `lead` is a time still to come: a narrow page says it in the kind's colour. */
  upcoming?: boolean
  /** A person's initials: their avatar stands in the first column instead. */
  initials?: string | null
  /** Their photo, shown in place of the initials. */
  avatarId?: string | null
  /** A mark in the first column instead: a book's or a link's. */
  mark?: ReactNode
  /** Who it is with, their mark after the lead's words (a message: its day, then them). */
  withMark?: ReactNode
  /** A word or two at the row's end. */
  fact?: string | null
  /** A second line under the title: a meeting's place, a book's author. */
  sub?: ReactNode
  /** What the row ends with instead of `fact`: a duration and a project, a status. */
  trail?: ReactNode
}

export type OwnThings = {
  things: OwnThing[]
  isPending: boolean
  isError: boolean
  retry: () => void
  /**
   * Things that join a project rather than being made in it: the block's + finds one to
   * `add`, or `make`s one under the name typed; each row can `remove` it from the project.
   */
  join?: Join
}

export type Join = {
  add: (id: string) => void
  remove: (id: string) => void
  make: (name: string) => void
  /** An add or a remove is on its way; `key` is its mutation's, to ask again from elsewhere. */
  busy: boolean
  key: MutationKey
  /** Why the last add or remove did not take. */
  error: string | null
}

export type RelationContribution = {
  /** Exactly one module answers for each type. */
  type: ObjectType
  /** One of them, named, for the eyebrow. */
  kind: string
  /** Several of them: the heading where they are listed together. */
  plural: string
  /** Its page; `params` as for `edit`, from the inspector alone. */
  to: (id: string, params?: URLSearchParams) => string
  /** Where search takes one, when not to `to`: a task to its row in its project's tree. */
  found?: (thing: LinkCandidate) => string
  /**
   * The row's first column where things of every kind are listed: a status, an
   * avatar. Without it the kind's icon on its tint stands there.
   */
  Mark?: ComponentType<{ thing: LinkCandidate }>
  /**
   * The mark inside a mention of one in a note, where only its id is known: a person's photo.
   * `fallback` is the kind's icon, for when there is nothing better.
   */
  MentionMark?: ComponentType<{ id: string; fallback: ReactNode }>
  /** The one fact in the third column, from what the kind carries; nothing when there is none. */
  Fact?: ComponentType<{ thing: LinkCandidate }>
  /**
   * A change this kind logged, as a line of its timeline: a mark and words, or null for
   * a change not worth a line of its own.
   */
  describeChange?: (
    event: { type: string; payload: unknown },
    timeZone: string,
    today: string,
  ) => ChangeLine | null
  /**
   * Finishing one, for a kind that can be finished: "Mark done" on coming back from a resource
   * opened from it.
   */
  finish?: (id: string) => Promise<unknown>
  /**
   * Its narrow page in the inspector: the full page's blocks, in its order,
   * in one column, 400 wide. Without it the inspector offers only the full page.
   */
  Narrow?: ComponentType<{ id: string; at?: string | undefined }>
  /**
   * Its edit page, for the inspector's Edit; none where it is edited in place (a task).
   * `params` is the search of the page under the inspector, for a filter to go on with.
   */
  edit?: (id: string, at: string | undefined, params: URLSearchParams) => string
  /** The inspector's "…" for one of this kind, where a reminder is not all it offers. */
  More?: ComponentType<{ id: string; at?: string | undefined; className?: string | undefined }>
  /** Its narrow page has a head of its own (a task's pane); the inspector's goes. */
  ownHead?: boolean
}

/**
 * One change on a timeline, in its module's words. Its mark sits on the colour of `kind`, the kind
 * the change is about (a role is an organisation's), or of the thing's own kind without one.
 */
export type ChangeLine = { mark: ReactNode; kind?: Kind; text: ReactNode }

/** A calendar entry as its module gives it; `step`, what is to be done that day: "Call back". */
export type DatedEntry = CalendarEntry & { step?: string }

/** A calendar entry with its times said on the account's clock, as every reader of one draws it. */
export type SaidEntry = DatedEntry & {
  /** The time of day in the account's zone, for a thing that has one; squares sort by it. */
  time: string | null
  /** When it ends on the same clock, for a thing that lasts. */
  endTime: string | null
  /** The zone it was agreed in ("EDT"), when that is not the account's. */
  zone: string | null
  /** Its time on that zone's clock, when the zone is not the account's. */
  zoneTime: string | null
}

/** A calendar entry as the shell draws it: said, with its module's route and words. */
export type ShownEntry = SaidEntry & {
  /** Unique among the entries of one window: a task is planned and due, a series recurs. */
  key: string
  /** Where clicking it goes, inside the app. */
  to: string
  /** What the date is, in words: "planned", "Birthday". */
  label: string
}

/** One block in Today's right column, given the account's today. */
export type TodayBlock = {
  id: string
  /** Its name, for the line that says which have nothing. */
  title: string
  order: number
  /** Draws nothing when it has nothing, and says so with `useSaysEmpty`. */
  Block: ComponentType<{ today: string }>
  /** What it is on a phone's Today, after Overdue; without one it is not on a phone. */
  Phone?: ComponentType<{ today: string }>
  /** Starts what the block will read, when Today is opened. */
  prefetch: (qc: QueryClient, today: string) => void
  /** The key of what it reads: Today draws its blocks once every one of them is in. */
  key: (today: string) => QueryKey
}

/** A module's half of the calendar; the shell merges them. */
export type CalendarContribution = {
  /** The name in the grid's view tabs. */
  label: string
  /** A hook: this module's entries for an inclusive day range. */
  useEntries: (range: { from: string; to: string }) => {
    entries: DatedEntry[]
    isError: boolean
    /** Nothing read yet: empty is not the answer. Said by a source Today's top line reads. */
    isPending?: boolean
    /** Reads them again, after a failure. */
    retry: () => void
  }
  /** Starts what `useEntries` will read for the range, before the page is drawn. */
  prefetch?: (qc: QueryClient, range: { from: string; to: string }) => void
  /**
   * Where an entry goes and the words for its date, and its title when the module words it: the
   * server says only what and which it is.
   */
  show: (entry: SaidEntry, today: string) => { to: string; label: string; title?: string }
  /**
   * What opens over the grid when an entry is clicked: the address parameters that name it, and
   * the pane that reads them back. Without it the entry links to its `to`.
   */
  opens?: {
    params: (entry: CalendarEntry) => Record<string, string>
    Pane: ComponentType
  }
}

/**
 * The places on the workbench a module fills. The shell owns the arrangement,
 * the launcher, the next seven days and the widgets not built yet.
 */
export type WorkbenchPlace = 'now' | 'meetings' | 'awaiting' | 'birthdays' | 'reading'

export type FirstStep = {
  /** The kind its creator makes, and the badge of the row. */
  kind: 'task' | 'person'
  title: string
  words: string
  order: number
  /** Whether the account has one; undefined while that is not known. */
  useAny: () => boolean | undefined
}

export type Widget = {
  /** At most one module fills each place. */
  place: WorkbenchPlace
  /** Takes no props: a widget is about the workspace. It draws its own block, filling its place. */
  Component: ComponentType
}

export type ModulePage = {
  /** Unique within the module; `pinned` names it as `<module id>:<page id>`. */
  id: string
  /** Absolute, inside the module's own namespace. */
  to: string
  label: string
  /** NavLink's exact match, for a path that is a prefix of another. */
  end?: boolean
  /** The id of the chord that goes here, so search can show its key. */
  chord?: string
  /** The count beside the label. A component, so the rail never knows the module's query. */
  Count?: ComponentType
  /** What a phone's More says beside it, where that is not `Count`. */
  MoreCount?: ComponentType
  /** The glyph over the label where a phone shows the page as a tab: paths in a 22px box. */
  icon?: ReactNode
  /**
   * A list of its own in the sidebar's place, for a page across kinds that has one: Review's
   * weeks. `label` heads it.
   */
  Sidebar?: { label: string; List: ComponentType }
}

/**
 * One thing a module counts of a week for the review's "Also this week": the name the
 * server counts it by, its words and its icon, and where it goes among the others.
 */
export type WeekCount = {
  key: string
  label: string
  icon: IconComponent
  order: number
  /** Counted of a day too, for its wrap-up: the colour of its icon there, and which they are. */
  day?: { tone: string; List: ComponentType<{ day: string }> }
}

/** Where a day is wrapped up, and what the calendar says of it. */
export type WrapUpContribution = {
  /** The page's address: a day's, or today's without one. */
  to: (day?: string) => string
  /** A hook: how many tasks were finished on a day; undefined until it is known. */
  useFinished: (day: string) => number | undefined
}

/** A kind of thing, as Things lists it. */
export type KindEntry = {
  /** Plural: "People", "Meetings". */
  label: string
  to: string
  /** The phone's way back to it from a thing's page, by that page's search; without it, `to`. */
  back?: (params: URLSearchParams) => string
  /** How many there are, a bare number for the sidebar's head, zero included. */
  Count?: ComponentType
  /** What a phone's More says beside it, where that is not `Count`. */
  MoreCount?: ComponentType
  /** The module's list in its sidebar, under the head. */
  List?: ComponentType
  /** One line of what is current ("Next birthday: …"); renders nothing when there is nothing. */
  Status?: ComponentType
  /** The id of the chord that goes here, so Things can show its key. */
  chord?: string
  /** An editorial order, not registration order. */
  order?: number
}

export type CaptureContribution = {
  /** Which kind the box makes when this module takes the line. */
  kind: 'task' | 'reading'
  /** A hook: the module's default capture target, and why there is none when there is none. */
  useTarget: () => CaptureTargetState
  /**
   * Whether this module claims the line; the first claimer in registration order takes it, else
   * the configured `captureModuleId`. Pure rather than a hook: it runs on every keystroke.
   */
  accepts?: (line: string) => boolean
  /**
   * The line's days are read for this kind (a plan, a deadline, a repeat), and a repeat read is
   * said this way. Without it only `#project` is read.
   */
  repeatName?: (repeat: Repeat, today: string) => string
}

export type CaptureTargetState = {
  /** null while unknown, or when this module cannot capture right now. */
  target: CaptureTarget | null
  /** The destination is genuinely absent, a broken install rather than a slow network: what to say. */
  missing?: string | null
  /** The destination could not be loaded and retrying may work: what to say. */
  unavailable?: string | null
}

export type CaptureTarget = {
  /** What to call the place the line lands in when no project is picked ("Inbox", "To read"). */
  name: string
  /** Where the confirmation links to then. */
  to: string
  /**
   * Writes the line into the project picked, or the default place, on the day picked if any; and
   * starts refreshing the lists that now contain it without waiting. Answers where the made thing
   * opens, for a New made from search, which opens it; the capture box stays put. What it makes, it
   * makes through `make`, so that a line sent again after a failure is not made twice.
   */
  submit: (title: string, where: CaptureWhere, make: MakeOnce) => Promise<string>
}

/** What the box lets the person choose beside the line. */
type CaptureWhere = {
  projectId: ProjectId | null
  date: string | null
  /** A task in the project to put it under (a phone's Lands in); a reading has none. */
  parentId?: TaskId | null
  /** A deadline and a repeat read from the line; only a kind that reads days gets them. */
  dueAt?: string | null
  repeat?: Repeat | null
}

/** One search result. The module decides what it says; the shell lays it out so modules line up. */
export type SearchHit = {
  /** A uuid in practice, so unique across modules; also the row's test handle. */
  id: string
  /** Which kind it is: the tab it sits under, and what the inspector opens. */
  type: ObjectType
  to: string
  title: string
  /** The column after the title: where it belongs, or when it is, in the module's own wording. */
  meta: ReactNode
  /** The 24px marker at the head of the row. */
  mark: ReactNode
}

/**
 * One way to make a thing: `N` then `key` anywhere, and a row of the New menu. Either a
 * dialog the shell mounts, given the project the page is on, or a page to go to.
 */
export type Creator = {
  kind: ObjectType
  /** The second key after `N`. One keyspace across the app. */
  key: string
  /** "Task", "Meeting": the menu's word. */
  label: string
  Dialog?: ComponentType<{
    projectId: ProjectId | null
    /**
     * The thing whose page it was made from, which it is made with where its kind can be: a
     * meeting from a person's page has them attending.
     */
    about: { type: ObjectType; id: string; title: string } | null
    onClose: () => void
    /**
     * Open the made thing's page once it is made: it was made from its module's own sidebar or
     * page. Otherwise the page it was made from stays, and its block shows it.
     */
    opens: boolean
    /** The day it is for, made from a day on the calendar: a task planned, a meeting held. */
    day: string | null
    /** What it is to be called, typed already (in search): in the form's own box for it. */
    name: string | null
    /**
     * Called as one is made, whatever became of the form by then: the frame connects it to the
     * thing it was made for.
     */
    onMade: (id: string) => void
  }>
  /**
   * The kinds from whose page one made is connected to the thing of the page, where its form does
   * not say so itself.
   */
  joins?: readonly ObjectType[]
  /**
   * Opens a place to make one without leaving the page, given the page it is made from; false
   * when it has none for that page, and `to` is followed.
   */
  open?: (about: { type: ObjectType; id: string; title: string } | null) => boolean
  /** Where to go instead, when the kind is made on its own page; given the page it is made from. */
  to?: string | ((about: { type: ObjectType; id: string; title: string } | null) => string)
  /** Made from words typed already, where `to` has nowhere to put them; else they go as `name`
   * in the history entry `to` is opened with. */
  startWith?: (name: string) => void
  /**
   * Where one is written about a thing, from that thing's page, whose name is `on` in the history
   * entry.
   */
  on?: (thing: { type: ObjectType; id: string }) => string
  /** Makes one with no more than its name, where that is enough, for a thing to be connected to. */
  quick?: (name: string, make: MakeOnce) => Promise<{ id: string; title: string }>
}

/** A key in the shell's key table, read after the `g` prefix. */
export type Chord = {
  id: string
  /** The second key. One keyspace for the whole app: two modules cannot both claim `t`. */
  key: string
  /** The help overlay's wording. */
  label: string
  /**
   * Where this chord goes, or null when that cannot be resolved yet. Not a hook: it runs on the
   * keypress, so a chord costs no query while nobody presses it.
   */
  resolve: (ctx: ChordContext) => string | null
  /** The order the help overlay teaches; explicit, so it does not follow registration order. */
  order: number
}

type ChordContext = { queryClient: QueryClient }

/**
 * A full list in the inspector: the rest of a block that shows five,
 * opened by its "All N" beside the page, which stays put. Named in the address as
 * `?inspect=list:<name>`, or `list:<name>.<arg>` for one that needs to know whose it is.
 */
export type InspectorList = {
  name: string
  /** The inspector's eyebrow while it is open: where the list is from ("Today"). */
  label: string
  icon: IconComponent
  Body: ComponentType<{ arg: string }>
}
