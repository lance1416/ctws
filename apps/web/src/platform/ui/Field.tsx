import type { ReactNode } from 'react'

/** A labelled value in a detail pane: the label above, the value under it. */
export function Field({
  id,
  label,
  children,
}: {
  id?: string
  label: string
  children: ReactNode
}) {
  return (
    <div id={id}>
      <span className="block text-meta text-muted">{label}</span>
      <div className="mt-1">{children}</div>
    </div>
  )
}
