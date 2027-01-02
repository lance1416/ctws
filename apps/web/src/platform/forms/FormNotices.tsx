import { useEffect, useRef } from 'react'
import { OutOfTeamBox } from '../ui/OutOfTeam'
import { UnsavedAsk } from '../ui/UnsavedAsk'
import type { UnsavedGuard } from '../ui/unsavedGuard'
import { ChangedElsewhere } from './ChangedElsewhere'
import type { FormSaving } from './useKeptForm'

/** What a form has to say at its head: whether to leave it, why it was not saved. */
export function FormNotices({
  form,
  guard,
}: {
  form: Pick<FormSaving, 'elsewhere' | 'error'>
  guard?: UnsavedGuard
}) {
  const head = useRef<HTMLDivElement>(null)
  const { elsewhere, error } = form
  const said = elsewhere !== null || error !== null
  // Save stays in reach at the end of a long form, and the head of it may be far above.
  useEffect(() => {
    if (said) head.current?.scrollIntoView({ block: 'nearest' })
  }, [said])
  return (
    <>
      {/* A form's own page on a phone: its bar lies over the frame's line. */}
      {guard && (
        <div className="empty:hidden lg:hidden">
          <OutOfTeamBox />
        </div>
      )}
      {guard?.asking && <UnsavedAsk guard={guard} />}
      {said && (
        <div ref={head} className="flex scroll-mt-20 flex-col gap-3">
          <ChangedElsewhere form={form} />
          {error && (
            <p role="alert" className="text-ui text-stop-t">
              {error}
            </p>
          )}
        </div>
      )}
    </>
  )
}
