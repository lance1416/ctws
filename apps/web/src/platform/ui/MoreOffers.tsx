/** What a list cut short says last: "97 more. Type more letters." */
export const moreOffersWords = (more: number): string =>
  `${more.toLocaleString('en-US')} more. Type more letters.`

/** The last line of a picker that offers only some of what fits; nothing when it offers all. */
export function MoreOffers({ more }: { more: number }) {
  if (more <= 0) return null
  return (
    <li
      role="presentation"
      data-more-offers
      // A press here keeps the box's focus, and picks nothing.
      onMouseDown={(e) => e.preventDefault()}
      className="px-3 pt-2 pb-1.5 text-meta text-muted"
    >
      {moreOffersWords(more)}
    </li>
  )
}
