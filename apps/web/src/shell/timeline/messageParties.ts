type Named = { type: string; name: string; role: string | null }

const ROLES = [
  ['from', 'From'],
  ['to', 'To'],
  ['cc', 'Cc'],
  ['bcc', 'Bcc'],
] as const

/**
 * Who a message on a timeline was with, a phrase for each place they stood: "To Lena Fischer",
 * "Cc James Okoro"; "With Lena" off an email. An organisation that came along with a person is
 * left out.
 */
export function messageParties(channel: string, parties: readonly Named[]): string[] {
  const kept = parties.filter(
    (p) => !(p.type === 'organisation' && !p.role && parties.some((o) => o.type === 'person')),
  )
  const names = (list: readonly Named[]) => list.map((p) => p.name).join(', ')
  if (channel !== 'email') return kept.length > 0 ? [`With ${names(kept)}`] : []
  return ROLES.flatMap(([role, word]) => {
    const on = kept.filter((p) => p.role === role)
    return on.length > 0 ? [`${word} ${names(on)}`] : []
  })
}
