import { problemText } from '../../../platform/http/api'
import { useMutation } from '@tanstack/react-query'
import { idFrom, readingId, type PersonId } from '@ctws/contracts'
import { createReadingItem, patchReadingItem, readingKeys } from '../api'
import { isReadingUrl } from '../logic/readingUrl'
import { useLineEntry } from '../../../platform/ui/useLineEntry'
import { textbox } from '../../../platform/ui/formStyles'

/**
 * One input for both kinds: a url becomes a link, anything else a book, and the field says which
 * before Enter is pressed.
 */
export function AddReading({
  recommendedBy = null,
}: {
  /** Added from a person's page: what they recommended. */
  recommendedBy?: { id: PersonId; name: string } | null
}) {
  const line = useLineEntry()
  const trimmed = line.value.trim()
  const isLink = isReadingUrl(trimmed)

  const send = line.sends(async (text, make) => {
    const said = isReadingUrl(text)
      ? ({ kind: 'link', url: text } as const)
      : ({ kind: 'book', title: text } as const)
    const { kind, ...words } = said
    const made = await make(
      kind,
      (id) => createReadingItem({ id: idFrom(readingId, id), ...said }),
      (there) => patchReadingItem(there.id, words),
    )
    return recommendedBy ? patchReadingItem(made.id, { recommendedById: recommendedBy.id }) : made
  })
  const add = useMutation({
    mutationFn: send,
    meta: { changes: ['reading'], awaits: [readingKeys.all], ownsError: true },
  })

  return (
    <div>
      <input
        // Drawn only when asked for from a person's page: the caret goes there.
        autoFocus={recommendedBy !== null}
        {...line.field({ onSubmit: add.mutate, busy: add.isPending })}
        placeholder="Paste a link, or type a book title"
        aria-label="Add to the reading list"
        className={`w-full bg-panel ${textbox}`}
      />
      {recommendedBy && (
        <p className="mt-1 text-meta text-muted">Recommended by {recommendedBy.name}</p>
      )}
      {trimmed !== '' && (
        <p className="mt-1 text-meta text-muted">
          {isLink ? 'Enter saves it as a link' : 'Enter saves it as a book'}
        </p>
      )}
      {add.isError && (
        <p role="alert" className="mt-1 text-ui text-stop-t">
          {problemText(add.error) ?? 'Couldn’t add that'}
        </p>
      )}
    </div>
  )
}
