import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// Not called here; its imports are most of the app, loaded again for each page.
vi.mock('./auth/useMe', () => ({ useMe: () => ({ data: undefined }) }))

const ME = 'user-1'
const T = '0190a7c2-6f00-7000-8000-00000000000a'
const KEPT = 'Ask for a second desk'

let held: Map<string, string>
beforeEach(() => {
  held = new Map()
  const storage = {
    getItem: (k: string) => held.get(k) ?? null,
    setItem: (k: string, v: string) => void held.set(k, v),
    removeItem: (k: string) => void held.delete(k),
  }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('sessionStorage', storage)
})
afterEach(() => vi.unstubAllGlobals())

/** The code of a page just loaded at `pathname`. */
async function pageAt(pathname: string) {
  vi.resetModules()
  vi.stubGlobal('window', { location: { pathname }, localStorage, sessionStorage })
  return {
    search: await import('./search/recent'),
    creates: await import('./creates/recent'),
    actions: await import('./actions/used'),
    away: await import('./webLinks/away'),
    trail: await import('./layout/trail'),
    drafts: await import('../platform/ui/drafts'),
  }
}
type Loaded = Awaited<ReturnType<typeof pageAt>>

const recent = { type: 'task', id: 'a', title: KEPT, to: '/tasks/a', kind: 'Task' }
const away = {
  url: 'https://example.com',
  name: KEPT,
  from: { type: 'task' as const, id: 'a', title: KEPT, projectId: null },
  at: 0,
}
const visit = { idx: 0, from: null, pathname: '/a', to: '/a', label: KEPT, tab: null }

/** What is kept, the name it has had so far, and what a page reads where nothing is kept. */
const KEEPERS: [string, string, (p: Loaded) => void, (p: Loaded) => unknown, unknown][] = [
  [
    'what was opened lately',
    `ctws.recent.${ME}`,
    (p) => p.search.recordRecent(ME, recent),
    (p) => p.search.recentList(ME),
    [],
  ],
  [
    'the kinds made lately',
    'ctws:new-recent',
    (p) => p.creates.rememberKind('note'),
    (p) => p.creates.recentKinds(),
    [],
  ],
  [
    'the actions run lately',
    `ctws.actions.${ME}`,
    (p) => p.actions.recordAction(ME, 'pin'),
    (p) => p.actions.actionsUsed(ME),
    [],
  ],
  [
    'the web link gone out by',
    `ctws.away.${ME}`,
    (p) => p.away.keepAway(ME, away),
    (p) => p.away.awayKept(ME),
    null,
  ],
  [
    'the pages come by',
    'ctws:trail',
    (p) => p.trail.setTrail({ a: visit }),
    (p) => p.trail.trailNow(),
    {},
  ],
  [
    'what was typed in a form',
    'ctws.draft.task',
    (p) => p.drafts.keepDraft('task', { title: KEPT }),
    (p) => p.drafts.keptDraft('task'),
    undefined,
  ],
]

it.each(KEEPERS)('%s: each workspace has its own', async (_, name, keep, read, nothing) => {
  keep(await pageAt('/tasks'))
  expect([...held.keys()]).toEqual([name])

  const ofTeam = await pageAt(`/t/${T}/tasks`)
  expect(read(ofTeam)).toEqual(nothing)
  held.clear()
  keep(ofTeam)
  expect(read(await pageAt(`/t/${T}/notes`))).not.toEqual(nothing)
  expect(read(await pageAt('/tasks'))).toEqual(nothing)
})
