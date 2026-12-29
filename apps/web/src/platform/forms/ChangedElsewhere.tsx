import { Button } from '../ui/Button'
import type { FormSaving } from './useKeptForm'

/** Where the caret goes once the last of them is taken: the field, or the first control in it. */
function focusField(id: string) {
  const at = document.getElementById(id)
  const control = at?.matches('input, textarea, button, select, [contenteditable]')
    ? at
    : at?.querySelector<HTMLElement>('input, textarea, button, select, [contenteditable]')
  control?.focus()
}

/**
 * The fields of an edit that were changed somewhere else since it was opened, each as it is there.
 * Nothing was saved: Save again keeps what was typed, "Use this" takes the other.
 */
export function ChangedElsewhere({ form }: { form: Pick<FormSaving, 'elsewhere'> }) {
  if (!form.elsewhere) return null
  const { fields } = form.elsewhere
  return (
    <div
      role="alert"
      data-changed-elsewhere
      className="@container rounded-control border border-line-strong p-3 text-ui"
    >
      <p className="text-ink">
        {fields.length === 1 ? 'This was' : 'These were'} also changed somewhere else. Save again to
        keep what you typed.
      </p>
      <ul className="mt-2 flex flex-col gap-2">
        {fields.map((f) => (
          <li
            key={f.label}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 @md:grid-cols-[8rem_minmax(0,1fr)_auto]"
          >
            <span className="text-muted">{f.label}</span>
            <span
              className={`line-clamp-3 min-w-0 wrap-anywhere whitespace-pre-line max-@md:row-start-2 ${
                f.says === '' ? 'text-muted' : 'text-ink'
              }`}
            >
              {f.says === '' ? 'Empty' : f.says}
            </span>
            <Button
              look="secondary"
              aria-label={`Use this for ${f.label}`}
              className="max-@md:col-start-2 max-@md:row-span-2 max-@md:row-start-1"
              onClick={() => {
                f.take()
                if (fields.length === 1) requestAnimationFrame(() => focusField(f.at))
              }}
            >
              Use this
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
