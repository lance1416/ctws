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

describe('more names than three lines hold', () => {
  it('are said as "+N more", from the first start to the latest end', () => {
    const calls = ['17:30', '17:35', '17:40', '17:45', '17:50'].map((at, i) =>
      meeting(`A rather long name of a meeting ${'x'.repeat(60)} ${i}`, at, '18:30'),
    )
    expect(draw(calls)).toMatch(/aria-label="\d more, \d\d:\d\d–18:30"/)
  })
})
