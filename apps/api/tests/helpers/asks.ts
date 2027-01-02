import { randomUUID } from 'node:crypto'
import { api, type Endpoint, OBJECT_TYPES, type ObjectType } from '@ctws/contracts'
import sharp from 'sharp'

type Api = typeof api
export type Name = {
  [G in keyof Api & string]: `${G}.${keyof Api[G] & string}`
}[keyof Api & string]

/** A file as the body is sent as it is; anything else as JSON. */
export type Ask = { params?: object; query?: object; body?: unknown }

const KINDS = [
  ...OBJECT_TYPES,
  'user',
  'stage',
  'blocker',
  'role',
  'channel',
  'alias',
  'circle',
  'thread',
  /** A series that goes on as another from a date on, that other, and a change to a whole one. */
  'series',
  'laterPart',
  'change',
  'folder',
  'relation',
  'resource',
  /** Another of the same thing. */
  'otherResource',
  /** The photo of some person, that of the account, and what puts back one that was taken off. */
  'photo',
  'myPhoto',
  'photoUndo',
  'myPhotoUndo',
  'deletedNote',
  /** Two deletes: one to bring back, one to forget. */
  'deletion',
  'otherDeletion',
  /** More to bring back; the task's own project went after it, and is the one that is deleted. */
  'taskDeletion',
  'projectDeletion',
  'folderDeletion',
  'meetingDeletion',
  'resourceDeletion',
  /** Where a task goes that has no project to go back to. */
  'inbox',
  /** Of a team only. */
  'invitation',
] as const

/**
 * Every id that a request can name, one of each kind; the words in the texts of these things, by
 * which a search finds them; and the name of an address, a link, a folder, a circle and a stage
 * that others may have too.
 */
export type Ids = Record<(typeof KINDS)[number], string> & { mark: string; shared: string }

/** Ids of things that never were. */
export const idsOfNothing = (mark: string, shared = 'shared'): Ids =>
  ({ ...Object.fromEntries(KINDS.map((kind) => [kind, randomUUID()])), mark, shared }) as Ids

/** The day on which the worlds stand still, a Monday. */
export const TODAY = '2026-12-28'
export const PASSWORD = 'correct horse battery'
/** Of a weekly meeting: its first date, one held since, and one that is cancelled. */
export const FIRST = '2026-12-07T09:00'
export const HELD = '2026-12-21T09:00'
export const CANCELLED = '2027-01-25T09:00'
/** Of the series that goes on as another: its first two dates, and where the other begins. */
export const SERIES_FIRST = '2026-12-08T09:00'
const SECOND = '2026-12-15T09:00'
export const LATER = '2026-12-22T09:00'
export const addressOf = (mark: string) => `${mark.replaceAll(' ', '-')}@example.com`
export const linkOf = (mark: string) => `https://example.com/${mark.replaceAll(' ', '-')}`
/** A sentence that names a person, a project and an organisation without a mention. */
export const sentenceOf = (mark: string) =>
  `Ask ${mark} Person about ${mark} project and ${mark} firm.`
export const itemOf = (mark: string) => `${mark} item`
/** The name of a folder that was deleted, which another may have taken. */
export const backOf = (shared: string) => `${shared} back`

export const pictureOf = (background: string): Promise<Buffer> =>
  sharp({ create: { width: 64, height: 64, channels: 3, background } })
    .png()
    .toBuffer()
const PHOTO = await pictureOf('#ffffff')

const WHOLE_PHOTO = { x: 0, y: 0, size: 64 }
const YESTERDAY = '2026-12-27'
const WINDOW = { from: '2026-12-01', to: '2027-01-31' }
const CALENDAR = { query: { view: 'calendar', ...WINDOW } }

/** One question of each kind of thing. */
const ofEach = (ids: Ids, ask: (end: { type: ObjectType; id: string }) => Ask): Ask[] =>
  OBJECT_TYPES.map((type) => ask({ type, id: ids[type] }))
const end = (type: ObjectType, ids: Ids) => ({ type, id: ids[type] })
/** The same search for the whole mark and for each word of it. */
const forWords = (ids: Ids, query: object = {}): Ask[] =>
  [...new Set([ids.mark, ...ids.mark.split(' ')])].map((q) => ({ query: { ...query, q } }))
const view = (name: string, more: object = {}): Ask => ({ query: { view: name, ...more } })
const at = (recurrenceId: string, ids: Ids) => ({ params: { id: ids.meeting, recurrenceId } })

/** Whose tasks a list can be asked for. */
const ofPersons = (ids: Ids) => ['me', 'none', ids.user].map((person) => ({ person }))

/** Where the note of `ids` names `person` of `of`. */
const placeIn = (ids: Ids, of: Ids) => {
  const excerpt = sentenceOf(ids.mark)
  const name = `${of.mark} Person`
  const start = Math.max(0, excerpt.indexOf(name))
  return { source: end('note', ids), excerpt, start, end: start + name.length }
}
/** A place in their text named for my person, and one in mine for theirs. */
const places = (theirs: Ids, mine: Ids): Ask[] => [
  { params: end('person', theirs), body: placeIn(mine, mine) },
  { params: end('person', mine), body: placeIn(theirs, mine) },
]

/**
 * What to ask of each endpoint: about `theirs`, and about `mine` with something of `theirs` in
 * it. Given my own ids twice, it is what anyone asks of their own things. An endpoint that is not
 * here does not compile.
 *
 * Asked in this order (reads, writes, then deletes from the last to the first), most find their
 * thing still there and as it was made.
 */
export const ASKS: Record<Name, (theirs: Ids, mine: Ids) => readonly Ask[]> = {
  'auth.registration': () => [{}],
  'auth.register': (t) => [
    { body: { email: `${t.user}@example.com`, password: PASSWORD, timezone: 'UTC' } },
  ],
  'auth.login': (t) => [{ body: { email: addressOf(t.mark), password: 'not the password' } }],
  'auth.logout': () => [{}],
  'auth.me': () => [{}],
  'auth.updateMe': () => [{ body: { givenName: 'Robin' } }],
  'auth.changePassword': () => [{ body: { current: PASSWORD, next: PASSWORD } }],
  'auth.resetLook': () => [{ body: { token: 'guess' } }],
  'auth.reset': () => [{ body: { token: 'guess', password: PASSWORD } }],

  'admin.listUsers': () => [{}],
  'admin.createUser': () => [
    { body: { email: 'made@example.com', password: PASSWORD, timezone: 'UTC', role: 'member' } },
  ],
  'admin.getUser': (t) => [{ params: { id: t.user } }],
  'admin.updateUser': (t) => [{ params: { id: t.user }, body: { disabled: true } }],
  'admin.resetLink': (t) => [{ params: { id: t.user } }],
  'admin.trace': (t) => [{}, { query: { account: t.user } }, { query: { q: t.mark } }],

  'projects.list': () => [{}, { query: { archived: 'true' } }, { query: { limit: 1 } }],
  'projects.get': (t) => [{ params: { id: t.project } }],
  'projects.create': () => [{ body: { name: 'New' } }],
  'projects.update': (t) => [{ params: { id: t.project }, body: { purpose: 'Changed' } }],
  'projects.putStages': (t, m) => [
    { params: { id: t.project }, body: { stages: [{ name: m.shared }] } },
    { params: { id: m.project }, body: { stages: [{ id: t.stage, name: 'Renamed' }] } },
    {
      params: { id: m.project },
      body: {
        stages: [
          { id: m.stage, name: 'Merged', mergeInto: t.stage },
          { id: t.stage, name: 'Kept' },
        ],
      },
    },
  ],
  'projects.remove': (t) => [{ params: { id: t.project } }],
  'projects.lines': () => [{ query: { week: TODAY } }],
  'projects.setLine': (t) => [
    { params: { id: t.project, week: TODAY }, body: { line: 'Changed' } },
  ],

  'links.candidates': (t) => [
    view('candidates'),
    ...forWords(t, { view: 'candidates' }),
    ...ofEach(t, (thing) => view('candidates', { ...thing, connected: 'without' })),
  ],

  'connections.of': (t) => [
    ...ofEach(t, (thing) => ({ query: thing })),
    ...forWords(t, { ...end('project', t), kind: 'task' }),
  ],
  'connections.pair': (t, m) => [
    { query: { ...end('project', t), withType: 'task', withId: m.task } },
    { query: { ...end('project', m), withType: 'task', withId: t.task } },
  ],
  'connections.connect': (t, m) => [
    { body: { from: end('reading', t), to: end('project', m) } },
    { body: { from: end('reading', m), to: end('project', t), as: 'field', move: true } },
    { body: { from: end('note', m), to: end('task', t), why: 'Why' } },
  ],
  'connections.disconnect': (t, m) => [
    { body: { from: end('reading', t), to: end('project', m) } },
    { body: { from: end('reading', m), to: end('project', t) } },
  ],
  'connections.undo': (t, m) =>
    [
      { do: 'why', relationId: t.relation, note: 'Changed' },
      { do: 'why', relationId: t.relation, note: 'Again', ifStill: { note: 'Other' } },
      { do: 'unlink', relationId: t.relation },
      {
        do: 'link',
        relationId: t.relation,
        from: end('task', t),
        to: end('note', t),
        note: null,
        createdAt: `${YESTERDAY}T09:00:00Z`,
      },
      {
        do: 'put',
        field: 'project',
        holder: end('reading', m),
        value: end('project', t),
        over: null,
      },
      { do: 'take', field: 'project', holder: end('reading', t), value: end('project', t) },
    ].map((step) => ({ body: { steps: [step] } })),

  'migration.get': () => [{}],
  'migration.check': () => [{ params: { key: 'guess' }, body: { checked: true } }],
  'migration.done': () => [{}],

  'unlinked.of': (t) =>
    (['person', 'project', 'organisation'] as const).flatMap((type) =>
      [{}, { all: 'true' }].map((query) => ({ params: end(type, t), query })),
    ),
  'unlinked.link': places,
  'unlinked.unlink': places,
  'unlinked.dismiss': places,

  'reminders.list': () => [view('list')],
  'reminders.due': () => [view('due')],
  'reminders.calendar': () => [CALENDAR],
  'reminders.of': (t) => ofEach(t, (params) => ({ params })),
  'reminders.set': (t) => ofEach(t, (params) => ({ params, body: { onDay: TODAY, why: 'Why' } })),
  'reminders.dismiss': (t) => ofEach(t, (params) => ({ params })),
  'reminders.restore': (t) =>
    ofEach(t, (params) => ({
      params,
      // Each another minute, as those of one instant have no order.
      body: {
        onDay: TODAY,
        why: 'Why',
        createdAt: `${YESTERDAY}T09:0${OBJECT_TYPES.indexOf(params.type)}:00Z`,
      },
    })),

  'files.get': (t) => [{ params: { fileId: t.photo } }, { params: { fileId: t.myPhoto } }],
  'outside.picture': () => [{ query: { url: 'https://example.com/picture.png' } }],
  'photos.get': (t) => [{ params: { avatarId: t.photo } }, { params: { avatarId: t.myPhoto } }],
  'photos.restoreMine': (t) => [
    { body: { undoToken: t.myPhotoUndo } },
    { body: { undoToken: t.photoUndo } },
  ],
  'photos.setMine': () => [{ query: WHOLE_PHOTO, body: PHOTO }],
  'photos.removeMine': () => [{}],

  'teams.create': () => [{ body: { name: 'New', color: 'red' } }],
  'teams.update': () => [{ body: { name: 'Changed' } }],
  'teams.members': () => [{}],
  'teams.removeMember': (t) => [{ params: { userId: t.user } }],
  'teams.leave': () => [{}],
  // By its name, which the ask above has changed; about the things of others, by another.
  'teams.remove': (t, mine) => [{ body: { name: t.mark === mine.mark ? 'Changed' : t.mark } }],
  'teams.invite': () => [{}],
  'teams.invitations': () => [{}],
  'teams.withdraw': (t) => [{ params: { id: t.invitation } }],

  'invitations.look': () => [{ body: { token: 'guess' } }],
  'invitations.join': () => [{ body: { token: 'guess', yourName: 'Robin' } }],

  'tombstones.get': (t) => [
    ...ofEach(t, (params) => ({ params })),
    { params: { type: 'note', id: t.deletedNote } },
  ],
  'deletions.list': (t) => [{}, { query: { type: 'note' } }, ...forWords(t)],
  // The task before its project, which is then still gone.
  'deletions.restore': (t) =>
    [
      t.deletion,
      t.taskDeletion,
      t.projectDeletion,
      t.folderDeletion,
      t.meetingDeletion,
      t.resourceDeletion,
    ].map((id) => ({ params: { id } })),
  // The first is refused when there is anything, so its answer says whether there is.
  'deletions.empty': () =>
    [0, 1000].map((count) => ({ query: { upTo: '2027-12-01T00:00:00Z', count } })),
  'deletions.remove': (t) => [{ params: { id: t.otherDeletion } }],

  'resources.of': (t) => ofEach(t, (query) => ({ query })),
  'resources.pinned': () => [{}],
  'resources.create': (t, m) => [
    { body: { owner: end('task', t), url: 'https://example.com/new' } },
    { body: { owner: end('task', m), url: linkOf(m.shared) } },
  ],
  'resources.update': (t, m) => [
    { params: { id: t.resource }, body: { name: 'Changed' } },
    { params: { id: m.resource }, body: { beforeId: t.otherResource } },
  ],
  'resources.remove': (t) => [{ params: { id: t.resource } }],
  'resources.refreshPreview': (t) => [{ params: { id: t.resource } }],

  'timeline.of': (t) => ofEach(t, (query) => ({ query })),
  'calendar.days': () => [{ query: WINDOW }],
  'search.everything': (t) => [
    { query: { q: '' } },
    { query: { q: '', kind: 'task', recent: t.task, limit: 1 } },
    ...forWords(t, { notes: 'true' }),
  ],
  'review.counts': () => [{ query: WINDOW }],
  'hub.today': () => [{}],
  'hub.ready': () => [{}],
  'hub.calendar': () => [{ query: WINDOW }],
  'hub.reminders': () => [{}],
  'hub.finished': () => [{ query: WINDOW }],
  'hub.review': () => [{ query: WINDOW }],
  'hub.weeks': () => [{}],
  'cities.search': () => [{ query: { q: 'Oxford' } }],

  'tasks.board': (t, m) => [
    { query: { projectId: t.project } },
    ...ofPersons(t).map((query) => ({ query: { projectId: m.project, ...query } })),
  ],
  'tasks.all': (t) => [view('all'), ...ofPersons(t).map((query) => view('all', query))],
  'tasks.calendar': () => [CALENDAR],
  'tasks.today': (t) => [view('today'), ...ofPersons(t).map((query) => view('today', query))],
  'tasks.ready': (t) => [view('ready'), ...ofPersons(t).map((query) => view('ready', query))],
  'tasks.reviewWeeks': () => [view('review-weeks')],
  'tasks.review': () => [view('review', WINDOW)],
  'tasks.untouchedPlan': () => [view('untouched-plan', { day: YESTERDAY })],
  'tasks.pushed': () => [view('pushed', WINDOW)],
  'tasks.untouched': () => [view('untouched'), view('untouched', { all: 'true' })],
  'tasks.day': () => [view('day', { day: TODAY })],
  'tasks.seen': (t) => [{ params: { id: t.task } }],
  'tasks.keep': (t) => [{ params: { id: t.task } }],
  'tasks.movement': () => [view('movement')],
  'tasks.search': (t) => forWords(t),
  'tasks.create': (t, m) => [
    { body: { projectId: t.project, title: 'New' } },
    { body: { projectId: m.project, title: 'New', parentId: t.task } },
    { body: { projectId: m.project, title: 'New', stageId: t.stage } },
    { body: { projectId: m.project, title: 'New', assigneeId: t.user } },
  ],
  'tasks.get': (t) => [{ params: { id: t.task } }],
  'tasks.update': (t, m) => [
    { params: { id: t.task }, body: { title: 'Changed' } },
    ...[
      { stageId: t.stage },
      { projectId: t.project, parentId: null },
      { projectId: m.project, parentId: t.blocker },
      { projectId: m.project, parentId: null, beforeId: t.blocker },
      { projectId: m.project, parentId: null, afterId: t.blocker },
      { assigneeId: t.user },
      {
        title: 'Changed',
        ifStill: {
          projectId: t.project,
          parentId: t.blocker,
          stageId: t.stage,
          assigneeId: t.user,
        },
      },
    ].map((body) => ({ params: { id: m.task }, body })),
  ],
  'tasks.remove': (t) => [{ params: { id: t.task } }],
  'tasks.dependencies': (t) => [{ params: { id: t.task } }],
  'tasks.addDependency': (t, m) => [
    { params: { id: t.task, blockerId: m.blocker } },
    { params: { id: m.task, blockerId: t.blocker } },
  ],
  'tasks.removeDependency': (t, m) => [
    { params: { id: t.task, blockerId: m.blocker } },
    { params: { id: m.task, blockerId: t.blocker } },
  ],

  'meetings.all': (t) => [
    view('all'),
    view('all', { notes: 'none' }),
    view('all', { projectId: t.project }),
    view('all', { with: t.person }),
    ...forWords(t, { view: 'all' }),
  ],
  'meetings.list': () => [{ query: WINDOW }, { query: { ...WINDOW, limit: 1 } }],
  'meetings.calendar': () => [CALENDAR],
  'meetings.series': (t) => [{ params: { id: t.meeting } }],
  'meetings.occurrences': (t) => [
    { params: { id: t.meeting }, query: WINDOW },
    { params: { id: t.meeting }, query: { to: TODAY, parts: 'all' } },
  ],
  'meetings.occurrence': (t) => [at(HELD, t)],
  'meetings.contactsBefore': (t) => [at(HELD, t)],
  'meetings.takeBack': (t, m) => [
    { params: { id: t.meeting }, body: { change: t.change } },
    { params: { id: m.meeting }, body: { change: t.change } },
  ],
  'meetings.create': (t) =>
    [{}, { projectId: t.project }, { attendeeIds: [t.person] }, { members: [t.user] }].map(
      (more) => ({
        body: {
          title: 'New',
          startsLocal: HELD,
          timeZone: 'UTC',
          durationMinutes: 30,
          ...more,
        },
      }),
    ),
  'meetings.update': (t, m) => [
    { params: { id: t.meeting }, body: { title: 'Changed' } },
    { params: { id: m.meeting }, body: { projectId: t.project } },
    { params: { id: m.meeting }, body: { attendeeIds: [t.person] } },
    { params: { id: m.meeting }, body: { members: [t.user] } },
    {
      params: { id: m.meeting },
      body: { title: 'Changed', ifStill: { projectId: t.project, members: [t.user] } },
    },
  ],
  'meetings.updateOccurrence': (t) => [{ ...at(HELD, t), body: { durationMinutes: 45 } }],
  'meetings.rejoin': (t) => [{ params: { id: t.laterPart } }],
  'meetings.continueAs': (t, m) => [
    { params: { id: t.series }, body: { from: SECOND, title: 'Changed' } },
    { params: { id: m.series }, body: { from: SECOND, projectId: t.project } },
    { params: { id: m.series }, body: { from: SECOND, attendeeIds: [t.person] } },
    // Later than all that the other questions are about, as a mate can be chosen.
    { params: { id: m.meeting }, body: { from: '2027-03-01T09:00', members: [t.user] } },
  ],
  'meetings.lost': (t) => [
    { params: { id: t.meeting }, body: { startsLocal: '2026-12-07T10:00' } },
  ],
  'meetings.cancel': (t) => [
    { params: { id: t.laterPart } },
    { params: { id: t.meeting }, query: { parts: 'all' } },
  ],
  'meetings.cancelOccurrence': (t) => [at(HELD, t)],
  'meetings.restoreOccurrence': (t) => [at(CANCELLED, t)],
  'meetings.cancelFrom': (t) => [
    { params: { id: t.meeting }, query: { from: '2027-01-11T09:00', held: 0 } },
  ],

  'organisations.list': (t) => [{}, { query: { type: t.mark } }, { query: { limit: 1 } }],
  'organisations.types': () => [view('types')],
  'organisations.overview': () => [view('overview')],
  'organisations.search': (t) => forWords(t),
  'organisations.get': (t) => [{ params: { id: t.organisation } }],
  'organisations.create': () => [{ body: { name: 'New' } }],
  'organisations.update': (t) => [{ params: { id: t.organisation }, body: { note: 'Changed' } }],
  'organisations.merge': (t, m) => [
    { params: { id: t.organisation }, body: { into: m.organisation } },
    { params: { id: m.organisation }, body: { into: t.organisation } },
  ],
  'organisations.remove': (t) => [{ params: { id: t.organisation } }],

  'people.list': () => [{}, { query: { limit: 1 } }],
  'people.rows': (t) => [
    view('list'),
    view('list', { circle: t.circle }),
    view('list', { touch: 'recent' }),
    view('list', { birthday: 'soon' }),
    ...forWords(t, { view: 'list' }),
  ],
  'people.birthdays': () => [view('birthdays')],
  'people.touch': () => [view('touch')],
  'people.calendar': () => [CALENDAR],
  'people.circles': () => [{}],
  'people.putCircles': (t, m) => [
    { body: { circles: [{ id: m.circle, name: 'Kept' }, { name: m.shared }] } },
    { body: { circles: [{ id: t.circle, name: 'Renamed' }] } },
  ],
  'people.setCircleTouch': (t) => [{ params: { id: t.circle }, body: { touchEvery: '1m' } }],
  'people.getInTouch': () => [view('get-in-touch')],
  'people.touchOf': (t) => [{ params: { id: t.person } }],
  'people.touchLater': (t) => [{ params: { id: t.person }, body: { until: '2027-01-04' } }],
  'people.birthdayPreview': () => [{ query: { calendar: 'solar', month: 4, day: 15 } }],
  'people.search': (t, m) => [...forWords(t), { query: { q: addressOf(m.shared) } }],
  'people.get': (t) => [{ params: { id: t.person } }],
  'people.create': (t) =>
    [{}, { circleIds: [t.circle] }, { projectIds: [t.project] }].map((more) => ({
      body: { name: 'New Person', ...more },
    })),
  'people.update': (t, m) => [
    { params: { id: t.person }, body: { note: 'Changed' } },
    { params: { id: m.person }, body: { circleIds: [t.circle] } },
    { params: { id: m.person }, body: { projectIds: [t.project] } },
  ],
  'people.remove': (t) => [{ params: { id: t.person } }],
  'people.restorePhoto': (t, m) => [
    { params: { id: t.person }, body: { undoToken: t.photoUndo } },
    { params: { id: m.person }, body: { undoToken: t.photoUndo } },
  ],
  'people.setPhoto': (t) => [{ params: { id: t.person }, query: WHOLE_PHOTO, body: PHOTO }],
  'people.removePhoto': (t) => [{ params: { id: t.person } }],
  'people.putRoles': (t, m) =>
    [t, m].map(({ person }) => ({
      params: { id: person },
      body: { roles: [{ id: t.role, organisationId: t.organisation, title: 'New' }] },
    })),
  'people.addRole': (t, m) =>
    [t, m].map(({ person }) => ({
      params: { id: person },
      body: { organisationId: t.organisation, title: 'New' },
    })),
  'people.updateRole': (t, m) => [
    { params: { id: t.person, itemId: t.role }, body: { title: 'Changed' } },
    { params: { id: m.person, itemId: t.role }, body: { title: 'Changed' } },
    { params: { id: m.person, itemId: m.role }, body: { organisationId: t.organisation } },
  ],
  'people.removeRole': (t, m) =>
    [t, m].map(({ person }) => ({ params: { id: person, itemId: t.role } })),
  'people.addChannel': (t) => [
    { params: { id: t.person }, body: { kind: 'email', value: 'new@example.com' } },
  ],
  'people.updateChannel': (t, m) =>
    [t, m].map(({ person }) => ({
      params: { id: person, itemId: t.channel },
      body: { label: 'Changed' },
    })),
  'people.removeChannel': (t, m) =>
    [t, m].map(({ person }) => ({ params: { id: person, itemId: t.channel } })),
  'people.addAlias': (t) => [{ params: { id: t.person }, body: { name: 'New' } }],
  'people.updateAlias': (t, m) =>
    [t, m].map(({ person }) => ({
      params: { id: person, itemId: t.alias },
      body: { name: 'Changed' },
    })),
  'people.removeAlias': (t, m) =>
    [t, m].map(({ person }) => ({ params: { id: person, itemId: t.alias } })),

  'communication.threads': (t, m) => [
    { query: { months: 'true' } },
    { query: { awaiting: 'true' } },
    { query: { with: `person:${t.person}` } },
    { query: { with: `organisation:${t.organisation}` } },
    { query: { with: `address:${addressOf(m.shared)}` } },
    { query: { projectId: t.project } },
    ...forWords(t),
  ],
  'communication.thread': (t) => [{ params: { id: t.thread } }],
  'communication.renameThread': (t) => [{ params: { id: t.thread }, body: { title: 'Changed' } }],
  'communication.parties': (t) => [{}, ...forWords(t)],
  'communication.suggestThread': (t, m) =>
    [`person:${t.person}`, `address:${addressOf(m.shared)}`].map((parties) => ({
      query: { subject: `${t.mark} message`, parties },
    })),
  'communication.threadChoices': (t, m) => [
    { query: { messageId: t.communication } },
    ...forWords(t, { messageId: m.communication }),
  ],
  'communication.addressPerson': (t, m) =>
    [addressOf(t.mark), addressOf(m.shared)].map((address) => ({ query: { address } })),
  'communication.assignAddress': (t, m) => [
    { body: { address: addressOf(m.shared), personId: t.person } },
    { body: { address: addressOf(m.shared), personId: m.person } },
  ],
  'communication.awaiting': () => [view('awaiting')],
  'communication.followUps': () => [view('followups', { to: '2027-01-31' })],
  'communication.overview': () => [view('overview')],
  'communication.lastContacts': () => [view('last-contacts')],
  'communication.day': () => [view('day', { day: YESTERDAY })],
  'communication.get': (t) => [{ params: { id: t.communication } }],
  'communication.create': (t, m) =>
    [
      { parties: [end('person', t)] },
      { parties: [end('person', m)], threadId: t.thread },
      { parties: [end('person', m)], projectId: t.project },
    ].map((more) => ({ body: { direction: 'sent', channel: 'call', ...more } })),
  'communication.update': (t, m) => [
    { params: { id: t.communication }, body: { subject: 'Changed' } },
    { params: { id: m.communication }, body: { threadId: t.thread } },
    { params: { id: m.communication }, body: { projectId: t.project } },
    { params: { id: m.communication }, body: { parties: [{ ...end('person', t), role: 'to' }] } },
  ],
  'communication.reply': (t, m) => [
    { params: { id: t.communication }, body: { body: 'New' } },
    { params: { id: m.communication }, body: { projectId: t.project } },
  ],
  'communication.remove': (t) => [{ params: { id: t.communication } }],

  'notes.list': (t) => [
    {},
    { query: { limit: 1 } },
    { query: { folderId: t.folder } },
    ...(['meeting', 'project', 'person', 'organisation'] as const).map((type) => ({
      query: { anchor: `${type}:${t[type]}` },
    })),
    ...forWords(t),
  ],
  'notes.get': (t) => [{ params: { id: t.note } }],
  'notes.create': (t) =>
    [
      {},
      { folderId: t.folder },
      { anchor: end('project', t) },
      // Kept as it is written, and not read as a mention of anything that is not there.
      { body: OBJECT_TYPES.map((type) => `[@New](ctws://${type}/${t[type]})`).join(' ') },
    ].map((more) => ({ body: { body: 'New', ...more } })),
  'notes.update': (t, m) => [
    { params: { id: t.note }, body: { title: 'Changed' } },
    { params: { id: m.note }, body: { folderId: t.folder } },
    { params: { id: m.note }, body: { folderId: null, anchor: end('project', t) } },
  ],
  'notes.remove': (t) => [{ params: { id: t.note } }],
  'notes.day': () => [{ params: { day: TODAY } }],
  'notes.earlier': (t) => [view('earlier', { meetingId: t.meeting, recurrenceId: CANCELLED })],
  'notes.tickItem': (t) => [
    { params: { id: t.note }, body: { line: 2, text: itemOf(t.mark), done: true } },
    { params: { id: t.note }, body: { line: 2, text: itemOf(t.mark), done: false } },
  ],
  'notes.itemTask': (t, m) => [
    {
      params: { id: t.note },
      body: { line: 2, text: itemOf(t.mark), taskId: m.task, title: 'New' },
    },
    {
      params: { id: m.note },
      body: { line: 3, text: `other ${itemOf(m.mark)}`, taskId: t.task, title: 'New' },
    },
  ],
  'notes.putDay': () => [{ params: { day: TODAY }, body: { body: 'Changed' } }],
  'notes.calendar': () => [CALENDAR],

  'noteFolders.list': () => [{}],
  'noteFolders.create': (t, m) => [
    { body: { name: m.shared } },
    { body: { name: 'New', parentId: t.folder } },
  ],
  'noteFolders.update': (t) => [{ params: { id: t.folder }, body: { open: true } }],
  'noteFolders.remove': (t) => [{ params: { id: t.folder } }],

  'reading.list': (t) => [
    {},
    { query: { unfiled: 'true' } },
    { query: { projectId: t.project } },
    ...forWords(t, { view: 'list' }),
  ],
  'reading.finished': () => [view('finished', { day: TODAY })],
  'reading.calendar': () => [CALENDAR],
  'reading.search': (t) => forWords(t),
  'reading.get': (t) => [{ params: { id: t.reading } }],
  'reading.create': (_, m) => [
    { body: { kind: 'book', title: 'New' } },
    { body: { kind: 'link', url: linkOf(m.shared) } },
  ],
  'reading.update': (t, m) => [
    { params: { id: t.reading }, body: { title: 'Changed' } },
    { params: { id: m.reading }, body: { projectId: t.project } },
    { params: { id: m.reading }, body: { recommendedById: t.person } },
  ],
  'reading.remove': (t) => [{ params: { id: t.reading } }],

  'relations.of': (t) => ofEach(t, (thing) => ({ query: { ...thing, goes: 'true' } })),
  'relations.get': (t) => [{ params: { id: t.relation } }],
  'relations.create': (t, m) => [
    { body: { from: end('task', t), to: end('reading', m), note: 'Why' } },
    { body: { from: end('task', m), to: end('reading', t), note: 'Why' } },
  ],
  'relations.update': (t) => [{ params: { id: t.relation }, body: { note: 'Changed' } }],
  'relations.remove': (t) => [{ params: { id: t.relation } }],
}

/** Every endpoint, by the name it has in `ASKS`. */
export const ENDPOINTS = Object.fromEntries(
  Object.entries(api).flatMap(([group, of]) =>
    Object.entries(of).map(([name, endpoint]) => [`${group}.${name}`, endpoint]),
  ),
) as Record<Name, Endpoint>
