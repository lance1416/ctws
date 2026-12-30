/** Waiting on them, or mine to do: on or off. */
export function TurnSwitch({
  id,
  name,
  checked,
  onChange,
}: {
  id?: string | undefined
  name: string
  checked: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <input
      id={id}
      type="checkbox"
      role="switch"
      aria-label={name}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="relative mt-0.5 h-4.5 w-8 shrink-0 cursor-pointer appearance-none rounded-full bg-line-strong transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-3.5 before:rounded-full before:bg-panel before:transition-transform checked:bg-ink checked:before:translate-x-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-communication"
    />
  )
}
