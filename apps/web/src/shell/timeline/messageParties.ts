type Named = { type: string; name: string; role: string | null }

const ROLES = [
  ['from', 'From'],
  ['to', 'To'],
  ['cc', 'Cc'],
  ['bcc', 'Bcc'],
] as const

/**
 * Who a message on a timeline was with, by the place they stood: "To" Lena Fischer, "Cc" James
 * Okoro; "With" Lena off an email. An organisation that came along with a person is
 * left out.
 */
export function messageParties<P extends Named>(
  channel: string,
  parties: readonly P[],
): { word: string; people: P[] }[] {
  const kept = parties.filter(
    (p) => !(p.type === 'organisation' && !p.role && parties.some((o) => o.type === 'person')),
  )
  if (channel !== 'email') return kept.length > 0 ? [{ word: 'With', people: kept }] : []
  return ROLES.flatMap(([role, word]) => {
    const people = kept.filter((p) => p.role === role)
    return people.length > 0 ? [{ word, people }] : []
  })
}
