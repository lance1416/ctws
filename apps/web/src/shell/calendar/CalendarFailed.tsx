import { BUTTON } from '../../platform/ui/buttonStyles'

/** Said where a module's entries could not be read: the days may hold more than they show. */
export function CalendarFailed({
  sources,
}: {
  sources: readonly { isError: boolean; retry: () => void }[]
}) {
  const failed = sources.filter((s) => s.isError)
  if (failed.length === 0) return null
  return (
    <p role="alert" className="flex items-center gap-2 text-ui text-stop-t">
      Some entries failed to load
      <button
        type="button"
        onClick={() => failed.forEach((s) => s.retry())}
        className={`${BUTTON.inline} max-lg:tap`}
      >
        Try again
      </button>
    </p>
  )
}
