import { OBJECT_TYPES } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { placesFor } from '../shell/layout'
import { JUMP_PREFIX } from '../shell/shortcuts'
import { SHELL_CONFIG } from './config'
import { MODULES } from './modules'
import { registry, registryFor } from './registry'

describe('this workspace', () => {
  it('registers every module it has', () => {
    // A module imported and never listed is invisible, and nothing else fails.
    expect(MODULES.map((m) => m.id)).toEqual([
      'tasks',
      'reading',
      'people',
      'organisations',
      'meetings',
      'communication',
      'notes',
    ])
  })
})

describe("the rail's pinned pages", () => {
  it('are the four that cut across every kind, in reading order', () => {
    expect(registry.pinned.map((p) => p.label)).toEqual([
      'Workbench',
      'Today',
      'Calendar',
      'Review',
    ])
  })

  it('never number more than five', () => {
    expect(SHELL_CONFIG.pinned.length).toBeLessThanOrEqual(5)
  })

  it('each name the chord that goes there, so its key can be shown beside it', () => {
    const keys = new Map(registry.chords.map((c) => [c.id, c.key]))
    expect(registry.pinned.map((p) => (p.chord ? keys.get(p.chord) : undefined))).toEqual([
      'w',
      't',
      'c',
      'v',
    ])
  })
})

describe('the kinds of thing', () => {
  it("are every kind this workspace has, the shell's Projects first", () => {
    expect(registry.kinds.map((k) => k.label)).toEqual([
      'Projects',
      'Tasks',
      'People',
      'Organisations',
      'Meetings',
      'Communication',
      'Reading',
      'Notes',
    ])
  })
})

describe('the workbench widgets', () => {
  it('fills each of the workbench’s places from the module that owns it', () => {
    const owners = Object.fromEntries(
      Object.entries(registry.widgets).map(([place, w]) => [place, w.moduleId]),
    )
    expect(owners).toEqual({
      now: 'tasks',
      meetings: 'meetings',
      awaiting: 'communication',
      birthdays: 'people',
      reading: 'reading',
    })
  })
})

describe('where another module keeps its things', () => {
  it('answers for every kind of thing the contract names', () => {
    const answered = registry.relations.map((r) => r.type)
    expect([...answered].sort()).toEqual([...OBJECT_TYPES].sort())
    // One answer each: two modules claiming a type would make its route depend on order.
    expect(new Set(answered).size).toBe(answered.length)
  })
})

describe('jump chords', () => {
  const chords = registry.chords

  it('resolves each destination, in the order the help list teaches them', () => {
    expect(chords.map((c) => c.key).join('')).toBe('wtcvpkeomxrn,')
    expect(chords.map((c) => c.id)).toEqual([
      'workbench',
      'today',
      'calendar',
      'review',
      'projects',
      'tasks',
      'people',
      'organisations',
      'meetings',
      'communication',
      'reading',
      'notes',
      'settings',
    ])
  })

  it('resolves nothing for a key that starts no jump', () => {
    for (const key of ['q', 'g', 'f', 'T', '/', '?', 'b', 'i', 'l'])
      expect(registry.chordFor(key)).toBeNull()
  })

  it('has one target per key and does not use the prefix as a second key', () => {
    // A duplicate key would leave one destination unreachable; `g g` would eat its own prefix.
    expect(new Set(chords.map((c) => c.key)).size).toBe(chords.length)
    expect(new Set(chords.map((c) => c.id)).size).toBe(chords.length)
    expect(chords.map((c) => c.key)).not.toContain(JUMP_PREFIX)
  })

  // A chord's key may be a shortcut of its own elsewhere (`G C` and `c`, `G X` and `x`): the
  // prefix claims the next press before anything else sees it.
})

describe('the hub of a team', () => {
  const team = registryFor(MODULES, true)

  it('has the pages, the kinds and the keys of a team, and no others', () => {
    const places = ['Workbench', 'Today', 'Calendar', 'Tasks', 'Projects', 'Meetings', 'Notes']
    expect(placesFor(true).map((p) => p.label)).toEqual(places)
    expect(team.pinned.map((p) => p.label)).toEqual(['Workbench', 'Today', 'Calendar'])
    expect(team.kinds.map((k) => k.label)).toEqual(['Projects', 'Tasks', 'Meetings', 'Notes'])
    expect(team.chords.map((c) => `${c.key} ${c.label}`)).toEqual([
      'w Workbench',
      't Today',
      'c Calendar',
      'p Projects',
      'k Tasks',
      'm Meetings',
      'n Notes',
      ', Settings',
    ])
  })

  it('makes a task, a meeting or a note, and captures tasks', () => {
    expect(team.creates.map((c) => `${c.key} ${c.label}`)).toEqual([
      't Task',
      'm Meeting',
      'n Note',
    ])
    expect(team.captures.map((c) => c.moduleId)).toEqual(['tasks'])
    // The help lists what the keys do from these.
    expect(team.anywhere.rows.map((r) => r.keys).filter((k) => /^[GN] /.test(k))).toEqual([
      ...['G W', 'G T', 'G C', 'G P', 'G K', 'G M', 'G N', 'G ,'],
      ...['N T', 'N M', 'N N', 'N L'],
    ])
  })

  it('shows two blocks beside Today, two widgets, and the dates of tasks and meetings', () => {
    expect(team.todayBlocks.map((b) => b.title)).toEqual(['Ready to start', 'This week'])
    expect(Object.keys(team.widgets)).toEqual(['now', 'meetings'])
    expect(team.calendar.map((c) => c.label)).toEqual(['Tasks', 'Meetings'])
    expect(team.firstSteps.map((s) => s.title)).toEqual(['New task', 'New meeting'])
  })

  it('has nothing of the day’s wrap-up and of the week’s review', () => {
    expect([team.wrapUp, team.DayNote, team.weekCounts, team.pageSidebars]).toEqual([
      null,
      null,
      [],
      {},
    ])
    expect(team.personLinked).toEqual([])
  })

  it('knows the pages that are in the private workspace only', () => {
    expect(team.privatePaths).toEqual([
      '/today/wrap-up',
      '/review',
      '/reading/*',
      '/people/*',
      '/organisations/*',
      '/communication/*',
    ])
    expect(team.routes.map((r) => r.path)).toEqual(['/today', '/tasks', '/meetings', '/notes'])
    expect(registry.privatePaths).toEqual([])
  })

  it('still says where each kind of thing is, as a text can name any', () => {
    expect(team.relations.map((r) => r.type).sort()).toEqual([...OBJECT_TYPES].sort())
  })
})

describe('the private workspace', () => {
  it('has every place, block and provider', () => {
    expect(placesFor(false).map((p) => p.id)).toHaveLength(12)
    expect(registry.todayBlocks.map((b) => b.title)).toEqual([
      'Follow up',
      'Reminders',
      'Get in touch',
      'Ready to start',
      'This week',
      'Birthdays',
    ])
    expect(registry.firstSteps.map((s) => s.title)).toEqual(['New task', 'New person'])
    expect(registry.creates.map((c) => c.key).join('')).toBe('tmpoxrn')
  })
})
