import { ForwardIcon } from './icons'

/** Under the first few rows of a list that holds more: a press shows all of them in place. */
export function AllHere({
  count,
  words,
  onPress,
}: {
  count: number
  /** What they are, for a reader: "messages". */
  words: string
  onPress: () => void
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      className="flex h-9 w-full items-center gap-1 border-t border-line pr-3 pl-(--edge,0.75rem) text-ui text-muted hover:bg-hover hover:text-ink max-lg:h-11"
    >
      All {count}
      <span className="sr-only"> {words}</span>
      <ForwardIcon size={14} aria-hidden="true" />
    </button>
  )
}
