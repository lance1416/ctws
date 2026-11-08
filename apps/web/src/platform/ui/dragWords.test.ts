import type { Announcements } from '@dnd-kit/core'
import { describe, expect, it } from 'vitest'
import { dragAnnouncements, movedWords, type DragPlace } from './dragWords'

type Arg = Parameters<Announcements['onDragEnd']>[0]
const at = (active: string, over: string | null) =>
  ({ active: { id: active }, over: over === null ? null : { id: over } }) as unknown as Arg

describe('dragAnnouncements, on a board', () => {
  const columns: Record<string, DragPlace> = {
    lease: { in: 'To do', at: 2, of: 5 },
    doing: { in: 'In progress', at: 1, of: 3 },
  }
  const say = dragAnnouncements({
    name: () => 'Send the lease to Harbour',
    from: () => columns.lease!,
    placeOf: (_, over) => columns[over] ?? null,
    refused: (_, over) => (over === 'child' ? "A task can't go under its own subtask" : null),
  })

  it('says where it was picked up, where it is over, and where it lands', () => {
    expect(say.onDragStart(at('lease', null))).toBe(
      'Picked up Send the lease to Harbour. In To do, 2 of 5.',
    )
    expect(say.onDragOver?.(at('lease', 'doing'))).toBe('In progress, 1 of 3.')
    expect(say.onDragEnd(at('lease', 'doing'))).toBe(
      'Send the lease to Harbour moved to In progress, 1 of 3.',
    )
  })

  it('says a drop where it was as staying, and a cancel as going back', () => {
    expect(say.onDragEnd(at('lease', 'lease'))).toBe(
      'Send the lease to Harbour dropped. Still in To do, 2 of 5.',
    )
    expect(say.onDragCancel(at('lease', null))).toBe(
      'Cancelled. Send the lease to Harbour is back in To do.',
    )
  })

  it('says why a place is refused, in place of the place', () => {
    expect(say.onDragOver?.(at('lease', 'child'))).toBe("A task can't go under its own subtask")
    expect(say.onDragEnd(at('lease', 'child'))).toBe("A task can't go under its own subtask")
  })
})

describe('dragAnnouncements, in a list of one kind', () => {
  const order = ['repo', 'art', 'spec', 'notes', 'status']
  const place = (id: string): DragPlace => ({ in: null, at: order.indexOf(id) + 1, of: 5 })
  const say = dragAnnouncements({
    name: (id) => ({ repo: 'Repository', spec: 'Spec' })[id] ?? id,
    from: place,
    placeOf: (_, over) => place(over),
  })

  it('names no column', () => {
    expect(say.onDragStart(at('spec', null))).toBe('Picked up Spec. 3 of 5.')
    expect(say.onDragEnd(at('spec', 'art'))).toBe('Spec moved to 2 of 5.')
    expect(say.onDragEnd(at('spec', 'spec'))).toBe('Spec dropped. Still 3 of 5.')
    expect(say.onDragCancel(at('spec', null))).toBe('Cancelled. Spec is back at 3 of 5.')
    expect(movedWords('Repository', { in: null, at: 2, of: 5 })).toBe(
      'Repository, moved to 2 of 5.',
    )
  })
})

describe('dragAnnouncements, into folders', () => {
  const folders: Record<string, DragPlace> = {
    reading: { in: 'Reading notes' },
    ideas: { in: 'Ideas' },
    talks: { in: 'Talks' },
  }
  const say = dragAnnouncements({
    name: () => 'Atlas kickoff',
    from: () => folders.reading!,
    placeOf: (_, over) => folders[over] ?? null,
    refused: (_, over) => (over === 'deep' ? 'Folders go three deep' : null),
  })

  it('names the folder alone, and says a place once while it stays over it', () => {
    expect(say.onDragStart(at('kickoff', null))).toBe('Picked up Atlas kickoff. In Reading notes.')
    expect(say.onDragOver?.(at('kickoff', 'ideas'))).toBe('Ideas.')
    expect(say.onDragOver?.(at('kickoff', 'ideas'))).toBeUndefined()
    expect(say.onDragOver?.(at('kickoff', 'deep'))).toBe('Folders go three deep')
    expect(say.onDragOver?.(at('kickoff', 'talks'))).toBe('Talks.')
    expect(say.onDragEnd(at('kickoff', 'talks'))).toBe('Atlas kickoff moved to Talks.')
    expect(say.onDragEnd(at('kickoff', 'reading'))).toBe(
      'Atlas kickoff dropped. Still in Reading notes.',
    )
  })
})
