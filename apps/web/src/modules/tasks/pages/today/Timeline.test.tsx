import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { minutesOf, type TimedItem } from './dayLine'
import { Timeline } from './Timeline'

const meeting = (key: string, start: string, end: string): TimedItem => ({
  key,
  kind: 'meeting',
  title: key,
  start: minutesOf(start),
  end: minutesOf(end),
})
const draw = (items: TimedItem[]) =>
  renderToStaticMarkup(
    <Timeline items={items} nowMinutes={minutesOf('07:00')} failed={false} onRetry={() => {}} />,
  )

describe('a node of several on the timeline', () => {
  it('runs from the first start to the latest end', () => {
    expect(draw([meeting('a', '08:30', '09:15'), meeting('b', '09:00', '09:45')])).toContain(
      '2 meetings, 08:30–09:45',
    )
    // The first to start is not always the last to end.
    expect(draw([meeting('a', '17:30', '18:30'), meeting('b', '17:45', '18:00')])).toContain(
      '2 meetings, 17:30–18:30',
    )
  })
})
