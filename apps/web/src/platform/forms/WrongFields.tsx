import { AlertIcon } from '../ui/icons'
import { goToField, type WrongField } from './useWrongFields'

/** At a form's head: that it was not sent, and each field that is wrong, a press away. */
export function WrongFields({
  fields,
  not,
}: {
  fields: WrongField[]
  /** What did not happen: "Not created yet". */
  not: 'created' | 'saved' | 'logged'
}) {
  if (fields.length === 0) return null
  return (
    <div
      role="alert"
      data-wrong-fields
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control bg-stop-bg px-3 py-2 text-ui text-stop-t"
    >
      <span className="flex items-center gap-2 font-medium">
        <AlertIcon size={14} aria-hidden="true" className="shrink-0" />
        Not {not} yet:
      </span>
      {fields.map((f, i) => (
        <button
          key={i}
          type="button"
          onClick={() => goToField(f)}
          className="underline underline-offset-2 max-lg:tap"
        >
          {f.label}
        </button>
      ))}
    </div>
  )
}
