/**
 * A time of day typed any way: "16:30", "1630", "16.30", "9", "9:05", "4:30 pm". Returns `HH:MM` on
 * a 24-hour clock, or null for what is no time.
 */
export function parseTime(text: string): string | null {
  const m = /^(\d{1,2}?)(?:[:.]?(\d{2}))?\s*(?:([ap])\.?m?\.?)?$/.exec(
    text.trim().toLocaleLowerCase(),
  )
  if (!m) return null
  const half = m[3]
  let hour = Number(m[1])
  const minute = Number(m[2] ?? 0)
  if (minute > 59 || hour > 23) return null
  if (half) {
    if (hour < 1 || hour > 12) return null
    hour = (hour % 12) + (half === 'p' ? 12 : 0)
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}
