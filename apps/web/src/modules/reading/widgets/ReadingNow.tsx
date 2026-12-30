import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { AllOfThem } from '../../../platform/ui/AllOfThem'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { useRowsThatFit } from '../../../shell/workbench'
import { readingQuery } from '../api'
import { KindGlyph } from '../components/marks'
import { READING_ID } from '../logic/id'
import { readingLabel } from '../logic/item'

/** A row of what is being read: two lines and its padding. */
const ROW_PX = 52
/** Of what is still to read: one line; and the caption over those. */
const TODO_PX = 32
const CAPTION_PX = 30
/** The padding over and under the lists. */
const PADDING_PX = 12
/** Where the block has no height of its own (one column, on a phone): this many being read. */
const UNFIXED = 5

/** "stripe.com/blog/idempotency": an address without its scheme, as it is read aloud. */
const shortAddress = (url: string | null) =>
  url?.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '') ?? ''

/**
 * Reading on the workbench: what is being read now, each with its kind, its title, and its author
 * or address; then, where there is room, what is still to read. "All N" counts both.
 */
export function ReadingNow() {
  const items = useQuery(readingQuery())
  // By the pixel: the two lists have rows of their own heights.
  const [measured, height] = useRowsThatFit(1, 0, PADDING_PX, true)
  const reading = (items.data ?? []).filter((i) => i.status === 'reading')
  const todo = (items.data ?? []).filter((i) => i.status === 'todo')
  // Nothing to measure in one column: `height` is then 0.
  const shown = reading.slice(0, height ? Math.floor(height / ROW_PX) : UNFIXED)
  const rest = height - shown.length * ROW_PX - CAPTION_PX
  const next =
    shown.length < reading.length ? [] : todo.slice(0, Math.max(0, Math.floor(rest / TODO_PX)))
  const all = reading.length + todo.length
  return (
    <Block
      kind="reading"
      title="Reading"
      empty={items.data !== undefined && all === 0 ? 'Nothing you’re reading.' : null}
      actions={
        items.data !== undefined &&
        shown.length + next.length < all && <AllOfThem to={`/${READING_ID}`} count={all} />
      }
      keepsSize
    >
      {isUnread(items) ? (
        <BlockFailed what="reading" onRetry={() => void items.refetch()} />
      ) : items.data === undefined ? (
        <SkeletonRows rows={2} />
      ) : (
        <div ref={measured} className="flex min-h-0 flex-1 flex-col overflow-hidden p-1.5">
          <ul>
            {shown.map((item) => {
              const under = item.kind === 'book' ? (item.author ?? '') : shortAddress(item.url)
              return (
                <li key={item.id}>
                  <Link
                    to={`/${READING_ID}/${item.id}`}
                    data-reading-now={item.id}
                    className={`grid h-13 grid-cols-[16px_minmax(0,1fr)] gap-x-2.5 rounded-control px-3 py-2 hover:bg-hover ${under ? 'items-start' : 'items-center'}`}
                  >
                    <span className={`text-reading ${under ? 'mt-0.5' : ''}`}>
                      <KindGlyph kind={item.kind} />
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-ui font-medium text-ink">
                        {readingLabel(item)}
                      </span>
                      {under && <span className="truncate text-meta text-muted">{under}</span>}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
          {next.length > 0 && (
            <section aria-label="To read">
              <h3 className="flex h-7.5 items-end px-3 pb-1.5 text-overline text-muted uppercase">
                To read <span className="ml-1.5 tabular-nums">{todo.length}</span>
              </h3>
              <ul>
                {next.map((item) => (
                  <li key={item.id}>
                    <Link
                      to={`/${READING_ID}/${item.id}`}
                      data-reading-next={item.id}
                      className="grid h-8 grid-cols-[16px_minmax(0,1fr)] items-center gap-x-2.5 rounded-control px-3 hover:bg-hover"
                    >
                      <span className="text-reading">
                        <KindGlyph kind={item.kind} />
                      </span>
                      <span className="truncate text-ui text-ink">{readingLabel(item)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Block>
  )
}
