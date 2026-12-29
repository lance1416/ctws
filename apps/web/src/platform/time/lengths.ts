/** "1h 30m", "45m": how long a meeting is. */
export function lasted(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`
}

const UNIT: Record<string, string> = {
  DAILY: 'day',
  WEEKLY: 'week',
  MONTHLY: 'month',
  YEARLY: 'year',
}

/** "every week", "every 2 weeks": how often a rule comes round. */
export function howOften(rrule: string): string {
  const unit = UNIT[/FREQ=([A-Z]+)/i.exec(rrule)?.[1]?.toUpperCase() ?? '']
  if (!unit) return 'repeats'
  const every = Number(/INTERVAL=(\d+)/i.exec(rrule)?.[1] ?? 1)
  return every > 1 ? `every ${every} ${unit}s` : `every ${unit}`
}
