/**
 * The end of a board while a task's pane floats over it: as far again to scroll, so the last column
 * can be brought out from under the pane. It takes no room itself, so opening one moves no column.
 */
export function UnderPane() {
  return (
    <span
      aria-hidden="true"
      className="relative -ml-3 w-0 shrink-0 before:absolute before:h-px before:w-inspector max-xl:hidden"
    />
  )
}
