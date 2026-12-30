import { expect, test, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, WEB } from './helpers'
import { PHONE } from './targets'

/**
 * The page of one thing reads its parts beside each other, and any of them can be the last to
 * come. None may move what is on the page already.
 */
const LATE = {
  'its connections': /\/api\/v1\/.*\bconnections\b/,
  'its timeline': /\/api\/v1\/.*\btimeline\b/,
  'its resources': /\/api\/v1\/.*\bresources\b/,
  'its notes': /\/api\/v1\/.*\bnotes\b/,
  'its tasks': /\/api\/v1\/.*\btasks\b/,
  'the projects': /\/api\/v1\/projects(\?|$)/,
  'its reminder': /\/api\/v1\/.*\breminders\b/,
  'when they were last in touch': /\/api\/v1\/.*(last-contacts|touch)/,
}
/** Of the window, moved: a line of words that is drawn again in its own place is under it. */
const LIMIT = 0.01

type Moved = { much: number; what: string[] }

async function watchMoves(page: Page) {
  await page.addInitScript(() => {
    const moves: Moved[] = []
    Object.assign(window, { moves })
    type Shift = PerformanceEntry & {
      value: number
      sources: { node: Node | null; previousRect: DOMRect; currentRect: DOMRect }[]
    }
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as Shift[])
        moves.push({
          much: e.value,
          what: e.sources.map(
            (s) =>
              `${s.node?.textContent?.trim().slice(0, 40)}: ${s.previousRect.y} to ${s.currentRect.y}`,
          ),
        })
    }).observe({ type: 'layout-shift', buffered: true })
  })
}
const moved = async (page: Page) => {
  const moves = await page.evaluate(() => (window as unknown as { moves: Moved[] }).moves)
  return { much: moves.reduce((n, m) => n + m.much, 0), what: moves.flatMap((m) => m.what) }
}

/** One of each, connected to the others, with everything their pages can show. */
async function makeThings(page: Page) {
  const project = await apiPost(page, '/projects', { name: 'Atlas' })
  const organisation = await apiPost(page, '/organisations', { name: 'Morrow Legal' })
  const person = await apiPost(page, '/people', { name: 'Lena Fischer' })
  const reading = await apiPost(page, '/reading', { kind: 'book', title: 'Dune' })
  const meeting = await apiPost(page, '/meetings', {
    title: 'Weekly',
    startsLocal: '2026-11-02T10:30',
    durationMinutes: 30,
    timeZone: 'Europe/London',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    projectId: project.id,
  })
  await apiPost(page, '/notes', {
    body: '- [ ] Ask Mira\n- [ ] Book the room',
    anchor: { type: 'meeting', id: meeting.meetingId, occurrenceId: '2026-11-02T10:30' },
  })
  for (const subject of ['The contract', 'The draft', 'The lease'])
    await apiPost(page, '/communication', {
      subject,
      direction: 'received',
      channel: 'email',
      parties: [
        { type: 'person', id: person.id, role: 'from' },
        { type: 'organisation', id: organisation.id, role: 'cc' },
      ],
    })
  const all = [
    { type: 'person', id: person.id },
    { type: 'organisation', id: organisation.id },
    { type: 'meeting', id: meeting.meetingId },
    { type: 'reading', id: reading.id },
  ]
  for (const title of ['Draft the brief', 'Ask Sam', 'Book the room']) {
    const task = await apiPost(page, '/tasks', { projectId: project.id, title })
    for (const to of all)
      await apiPost(page, '/connections', { from: { type: 'task', id: task.id }, to })
  }
  for (const [type, id] of [
    ['project', project.id],
    ['person', person.id],
    ['organisation', organisation.id],
    ['meeting', meeting.meetingId],
  ])
    // Far off: only its place in the head is looked at.
    expect(
      (
        await page.request.put(`/api/v1/reminders/${type}/${id}`, {
          headers: WEB,
          data: { onDay: '2099-01-01', why: null },
        })
      ).ok(),
    ).toBe(true)
  return {
    project: `/projects/${project.id}`,
    person: `/people/${person.id}`,
    organisation: `/organisations/${organisation.id}`,
    meeting: `/meetings/${meeting.meetingId}?at=2026-11-16T10:30`,
    reading: `/reading/${reading.id}`,
  }
}

for (const viewport of [{ width: 1440, height: 900 }, PHONE])
  for (const kind of ['project', 'person', 'organisation', 'meeting', 'reading'] as const)
    test(`on the page of a thing (${kind}), what is read last moves nothing, at ${viewport.width}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport)
      await registerFreshUser(page)
      const at = (await makeThings(page))[kind]
      await watchMoves(page)
      for (const [what, address] of Object.entries(LATE))
        await test.step(`${what} last`, async () => {
          let isHeld = false
          await page.route(address, async (r) => {
            if (r.request().resourceType() === 'document') return r.continue()
            isHeld = true
            await new Promise((done) => setTimeout(done, 600))
            await r.continue()
          })
          await page.goto(at)
          await page.waitForLoadState('networkidle')
          await page.unrouteAll({ behavior: 'wait' })
          if (!isHeld) return
          const { much, what: things } = await moved(page)
          expect.soft(much, `${what}: ${things.join('; ')}`).toBeLessThan(LIMIT)
        })
    })
