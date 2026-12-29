/**
 * Something made in more than one write. When a later one fails and the form is sent again, what
 * the first made is changed to what the form now says: it is not made a second time.
 */
export function makeOnce<Body, Made>(
  make: (body: Body) => Promise<Made>,
  change: (made: Made, body: Body) => Promise<Made>,
) {
  let half: Made | null = null
  return async (body: Body, rest: (made: Made) => Promise<unknown>): Promise<Made> => {
    half = half ? await change(half, body) : await make(body)
    await rest(half)
    const made = half
    half = null
    return made
  }
}
