import {
  type Deletion,
  deletionsResponse,
  DELETION_REFUSALS,
  type RestoredResponse,
  restoredResponse,
} from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../platform/http/api'
import {
  emptiedWords,
  emptyQuestion,
  forEverQuestion,
  isSoon,
  leftWords,
  refusedWords,
  restoredWords,
  whatWords,
} from './words'

const ID = '01890a5d-ac96-774b-bcce-b302099a8057'
const TODAY = '2026-12-29'
type Held = { type: Deletion['type']; title: string }
const held = ({ type, title }: Held) => ({ type, id: ID, title })

const gone = (of: Record<string, unknown> & { in?: Held | null }): Deletion =>
  deletionsResponse.shape.deletions.element.parse({
    id: ID,
    type: 'task',
    objectId: ID,
    title: 'Old flat',
    meeting: null,
    message: null,
    square: null,
    color: null,
    tasks: 0,
    people: 0,
    by: null,
    deletedAt: '2026-12-28T10:00:00.000Z',
    until: '2027-01-27T23:59:59.999Z',
    daysLeft: 29,
    ...of,
    in: of.in ? held(of.in) : null,
  })

const back = (of: Record<string, unknown> & { in?: Held | null }): RestoredResponse =>
  restoredResponse.parse({
    type: 'task',
    objectId: ID,
    title: 'Measure the windows',
    archived: false,
    meeting: null,
    elsewhere: null,
    renamedFrom: null,
    repeatsNoMore: false,
    seriesStays: false,
    personLeft: null,
    leftElsewhere: 0,
    missingConnections: 0,
    ...of,
    in: of.in ? held(of.in) : null,
  })

const project = (title: string): Held => ({ type: 'project', title })
const HACKNEY = project('Move to Hackney')

describe('what was deleted', () => {
  const message = (of: object) => ({
    type: 'communication',
    message: { channel: 'email', direction: 'sent', names: ['Marsh Lane Lettings'], ...of },
  })
  it.each([
    [{ in: HACKNEY }, 'Task in Move to Hackney'],
    [{ in: HACKNEY, tasks: 3 }, 'Task in Move to Hackney, with 3 subtasks'],
    [
      { in: { type: 'task', title: 'Sign the new lease' } as const },
      'Subtask of Sign the new lease',
    ],
    [{ in: project('') }, 'Task'],
    [{ type: 'project' }, 'Project'],
    [{ type: 'project', tasks: 1 }, 'Project, with 1 task'],
    [{ type: 'note', in: HACKNEY }, 'Note on Move to Hackney'],
    [{ type: 'note', in: { type: 'folder', title: 'Talks' } as const }, 'Note in Talks'],
    [{ type: 'note' }, 'Note'],
    [{ type: 'folder' }, 'Folder'],
    [{ type: 'person' }, 'Person'],
    [{ type: 'meeting', meeting: { span: 'once' } }, 'Meeting'],
    [{ type: 'meeting', meeting: { span: 'whole' } }, 'Meeting, the whole series'],
    [
      { type: 'meeting', meeting: { span: 'end', from: '2027-01-05T10:00' } },
      'Meeting, from Tue, Jan 5, 2027 on',
    ],
    [message({}), 'Message to Marsh Lane Lettings'],
    [message({ direction: 'received' }), 'Message from Marsh Lane Lettings'],
    [message({ channel: 'call', names: ['Tom Okafor'] }), 'Call with Tom Okafor'],
    [
      message({ channel: 'in_person', names: ['Tom Okafor', 'Mira Chen'] }),
      'In person, with Tom Okafor and Mira Chen',
    ],
    [message({ names: ['A', 'B', 'C', 'D', 'E'] }), 'Message to A, B and 3 more'],
    [message({ names: [] }), 'Message'],
    [{ type: 'resource', in: HACKNEY }, 'Web link on Move to Hackney'],
    [{ type: 'team', people: 4 }, 'Team, with 4 people'],
    [{ type: 'team', people: 1 }, 'Team, with 1 person'],
    [{ type: 'team' }, 'Team'],
  ])('%j', (of, words) => {
    expect(whatWords(gone(of), TODAY)).toBe(words)
  })

  it('says how long is left, in amber for the last week', () => {
    expect([30, 2, 1, 0].map(leftWords)).toEqual(['30 days', '2 days', '1 day', 'Last day'])
    expect([8, 7, 0].map(isSoon)).toEqual([false, true, true])
  })
})

describe('what came of a restore', () => {
  it.each([
    [{ in: HACKNEY }, 'Restored Measure the windows in Move to Hackney'],
    [{ type: 'person', title: 'Theo Knight' }, 'Restored Theo Knight'],
    [
      { in: project('Old flat'), archived: true },
      'Restored Measure the windows in Old flat, an archived project',
    ],
    [
      {
        type: 'meeting',
        title: 'Weekly review',
        meeting: { span: 'end', from: '2026-12-31T10:00' },
      },
      'Restored Weekly review from Thu, Dec 31 on',
    ],
    [
      { in: project('Inbox'), elsewhere: { why: 'gone', lost: 'project' } },
      'Restored Measure the windows to Inbox. Its project is gone.',
    ],
    [
      { type: 'meeting', title: 'Flat viewing', elsewhere: { why: 'gone', lost: 'project' } },
      'Restored Flat viewing. Its project is gone.',
    ],
    [
      { title: 'Call the bank', in: HACKNEY, elsewhere: { why: 'gone', lost: 'task' } },
      'Restored Call the bank in Move to Hackney. Its parent task is gone.',
    ],
    [
      { title: 'Call the bank', in: HACKNEY, elsewhere: { why: 'no_subtasks', lost: null } },
      'Restored Call the bank in Move to Hackney. Its parent task cannot have subtasks now.',
    ],
    [
      { type: 'note', title: 'Packing list', elsewhere: { why: 'gone', lost: 'folder' } },
      'Restored Packing list to Notes. Its folder is gone.',
    ],
    [
      {
        type: 'communication',
        title: 'Quote for the van',
        elsewhere: { why: 'gone', lost: 'communication' },
      },
      'Restored Quote for the van in a new thread. Its thread is gone.',
    ],
    [
      {
        type: 'note',
        title: 'Notes on Thursday, December 24',
        elsewhere: { why: 'new_note', lost: null },
      },
      'Restored Notes on Thursday, December 24 to Notes. That day has a new note.',
    ],
    [
      { type: 'note', title: 'Weekly review', elsewhere: { why: 'new_note', lost: 'meeting' } },
      'Restored Weekly review to Notes. That meeting has a new note.',
    ],
    [
      { type: 'folder', title: 'Talks (restored)', renamedFrom: 'Talks' },
      'Restored Talks as Talks (restored). There is a new Talks.',
    ],
    [
      { title: 'Pay the rent', in: HACKNEY, repeatsNoMore: true },
      'Restored Pay the rent. It does not repeat; the next one does.',
    ],
    [
      { type: 'meeting', title: 'Weekly review', seriesStays: true },
      'Restored a part of Weekly review. How it repeats stays as it is now.',
    ],
    [
      { title: 'Loop for the harbour theme', personLeft: 'Owen Park' },
      'Restored Loop for the harbour theme. Owen Park left the team, so it has no person.',
    ],
    [
      { type: 'folder', title: 'Talks', leftElsewhere: 2 },
      'Restored Talks. 2 notes stay where they are now.',
    ],
    [
      { type: 'person', title: 'Theo Knight', missingConnections: 1 },
      'Restored Theo Knight. 1 connection is missing: the other thing is deleted.',
    ],
  ])('%j', (of, words) => {
    expect(restoredWords(back(of), TODAY).said).toBe(words)
  })

  it('says one sentence, the weightiest', () => {
    const both = back({
      in: project('Inbox'),
      elsewhere: { why: 'gone', lost: 'project' },
      missingConnections: 2,
    })
    expect(restoredWords(both, TODAY)).toEqual({
      said: 'Restored Measure the windows to Inbox. Its project is gone.',
      asItWas: false,
    })
  })

  it('cuts long names only where a sentence follows them', () => {
    const title = 'Measure every window in the flat and send the sizes to the shop'
    expect(restoredWords(back({ title, in: HACKNEY }), TODAY).said).toBe(
      `Restored ${title} in Move to Hackney`,
    )
    const lost = back({
      title,
      in: project('Move to the new flat in Hackney'),
      elsewhere: { why: 'gone', lost: 'task' },
    })
    expect(restoredWords(lost, TODAY).said).toEqual({
      short:
        'Restored Measure every window in the flat and sen… in Move to the new flat in… Its parent task is gone.',
      whole: `Restored ${title} in Move to the new flat in Hackney. Its parent task is gone.`,
    })
  })
})

describe('why it does not come back', () => {
  const refused = (type: string) => new ApiError(409, 'Conflict', 'No.', type)
  it.each([
    [refused(DELETION_REFUSALS.expired), 'The 30 days of Old flat are over.'],
    [refused(DELETION_REFUSALS.deletedAgain), 'Couldn’t restore Old flat. It was deleted again.'],
    [
      refused(DELETION_REFUSALS.ownerDeleted),
      'Couldn’t restore Old flat. Restore Move to Hackney first.',
    ],
    [
      refused(DELETION_REFUSALS.ownerGone),
      'Couldn’t restore Old flat. The page it was on is gone.',
    ],
    [
      refused(DELETION_REFUSALS.seriesChanged),
      'Couldn’t restore Old flat. The series was changed since.',
    ],
    [
      refused(DELETION_REFUSALS.tooOld),
      'Couldn’t restore Old flat. It was deleted in an older version.',
    ],
    [new ApiError(404, 'Not found'), 'Old flat is gone for ever.'],
    [new ApiError(500, 'Oops'), null],
  ])('%s', (error, words) => {
    expect(refusedWords(error, 'Old flat', 'Move to Hackney')).toBe(words)
  })
})

describe('for ever', () => {
  it.each([
    [
      { type: 'person', title: 'Theo Knight' },
      'Delete Theo Knight for ever? You cannot get this person back.',
    ],
    [
      { type: 'project', tasks: 9 },
      'Delete Old flat for ever? Its 9 tasks go too. You cannot get this project back.',
    ],
    [
      { tasks: 1 },
      'Delete Old flat for ever? Its 1 subtask goes too. You cannot get this task back.',
    ],
    [
      { type: 'meeting', meeting: { span: 'whole' } },
      'Delete Old flat for ever? You cannot get this series back.',
    ],
    [
      { type: 'meeting', meeting: { span: 'end', from: '2027-01-05T10:00' } },
      'Delete the later dates of Old flat for ever? You cannot get them back.',
    ],
  ])('%j', (of, words) => {
    expect(forEverQuestion(gone(of))).toBe(words)
  })

  it('counts all of them, and those out of sight', () => {
    expect(emptyQuestion(7, 0)).toBe('Delete all 7 things for ever? You cannot get them back.')
    expect(emptyQuestion(7, 5)).toBe(
      'Delete all 7 things for ever, also the 5 that do not show now? You cannot get them back.',
    )
    expect(emptyQuestion(7, 1)).toContain('also the 1 that does not show now')
    expect([emptiedWords(7), emptiedWords(1)]).toEqual([
      '7 things are gone for ever.',
      '1 thing is gone for ever.',
    ])
  })
})
