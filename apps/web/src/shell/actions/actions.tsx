import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react'
import type { ObjectType } from '@ctws/contracts'
import type { IconComponent } from '../../platform/ui/icons'

/** Something search can do, not find: what a key or a "…" menu does, by its name. */
export type Action = {
  /** What the ones used lately are kept by. The same one on two things has the same id. */
  id: string
  label: string
  /** Other words it is found by: "overdue" for the late tasks. */
  also?: string
  icon: IconComponent
  /** What it is done to, when its group does not say: "This note". */
  on?: string
  /** Its keys, as the help writes them: `Ctrl+Shift+V`, `N T`. */
  keys?: string
  /** It takes something away. */
  stop?: boolean
  run: () => void
}

/** A kind inside a sentence: "This note". */
export const ABOUT: Record<ObjectType, string> = {
  task: 'task',
  reading: 'reading',
  person: 'person',
  meeting: 'meeting',
  project: 'project',
  organisation: 'organisation',
  communication: 'message',
  note: 'note',
}

/** Where a group's actions are done: to the row or pane in hand, on this page, or anywhere. */
const PLACES = ['selected', 'page', 'anywhere'] as const

export type ActionGroup = {
  at: (typeof PLACES)[number]
  /** The heading: the selected thing's name, "On this project", "Anywhere". */
  title: string
  actions: readonly Action[]
}

type Source = () => ActionGroup | null
const ActionsContext = createContext<Set<{ current: Source }> | null>(null)

export function ActionsProvider({ children }: { children: ReactNode }) {
  const sources = useRef(new Set<{ current: Source }>())
  return <ActionsContext.Provider value={sources.current}>{children}</ActionsContext.Provider>
}

/**
 * Offers actions while the caller is mounted. `source` is asked as search opens, with the focus
 * still where it was; what cannot be done just then it leaves out.
 */
export function useActions(source: Source): void {
  const sources = useContext(ActionsContext)
  const latest = useRef(source)
  useLayoutEffect(() => {
    latest.current = source
  })
  useEffect(() => {
    sources?.add(latest)
    return () => void sources?.delete(latest)
  }, [sources])
}

/** What can be done now, the selected thing's first. */
export function useActionsNow(): () => ActionGroup[] {
  const sources = useContext(ActionsContext)
  return () => arranged([...(sources ?? [])].flatMap((s) => s.current() ?? []))
}

/**
 * One group for the thing selected, the first that has one; then the page's, then what works
 * anywhere. An action the group before offers is not said again: its key would do that one.
 */
export function arranged(groups: readonly ActionGroup[]): ActionGroup[] {
  const said = new Set<string>()
  return PLACES.flatMap((at) => {
    const here = groups.filter((g) => g.at === at)
    const titles = at === 'selected' ? here.slice(0, 1) : here
    const merged = new Map<string, Action[]>()
    for (const g of titles)
      for (const action of g.actions) {
        if (said.has(action.id)) continue
        said.add(action.id)
        merged.set(g.title, [...(merged.get(g.title) ?? []), action])
      }
    return [...merged].map(([title, actions]) => ({ at, title, actions }))
  })
}

/** Whether every word typed starts a word of the action's name: "source" is not in "resource". */
export function named(action: Action, typed: string): boolean {
  const words = `${action.label} ${action.also ?? ''}`.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u)
  return typed
    .toLocaleLowerCase()
    .split(/\s+/)
    .every((word) => words.some((w) => w.startsWith(word)))
}
