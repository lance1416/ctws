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
  return (
    <>
      {guard?.asking && <UnsavedAsk guard={guard} />}
      <ChangedElsewhere form={form} />
      {form.error && (
        <p role="alert" className="text-ui text-stop-t">
          {form.error}
        </p>
      )}
    </>
  )
}
