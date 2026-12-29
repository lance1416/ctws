import { describe, expect, it } from 'vitest'
import { nearer } from './connections'
import { occurrencesIn } from './occurrences'

const day = (iso: string) => new Date(`${iso}T00:00:00Z`)

describe('a rule begun nearer', () => {
  it.each([
    'FREQ=DAILY',
    'FREQ=DAILY;INTERVAL=3',
    'FREQ=DAILY;UNTIL=20260320T000000',
    'FREQ=WEEKLY',
    'FREQ=WEEKLY;BYDAY=MO,TH',
    'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH',
    'FREQ=WEEKLY;INTERVAL=5;BYDAY=TH;UNTIL=20260601T000000',
    'FREQ=MONTHLY;BYMONTHDAY=31',
    'FREQ=DAILY;COUNT=1000',
  ])('has the same dates: %s', (rrule) => {
    for (const timeZone of ['Pacific/Kiritimati', 'America/Toronto', 'Pacific/Pago_Pago']) {
      const startsLocal = rrule.includes('MONTHLY') ? '2023-08-31T23:30' : '2023-08-31T00:15'
      const series = { startsLocal, timeZone, durationMinutes: 30, rrule }
      for (const from of ['2023-08-30', '2024-02-29', '2026-03-07', '2026-03-30', '2026-11-01']) {
        for (const days of [2, 10, 60]) {
          const window = { from: day(from), to: new Date(day(from).getTime() + days * 86_400_000) }
          expect(occurrencesIn(nearer(series, window.from), [], window)).toEqual(
            occurrencesIn(series, [], window),
          )
        }
      }
    }
  })
})
