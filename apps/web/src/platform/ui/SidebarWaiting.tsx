import { useDelayed } from '../time/useDelayed'

/** A sidebar's list while it is read: grey rows, after the first 300 ms. */
export function SidebarWaiting() {
  const shown = useDelayed()
  if (!shown) return <div className="h-25" />
  return (
    <div aria-busy="true" className="flex flex-col gap-3.5 px-3.5 py-2">
      {[0, 1].map((i) => (
        <div key={i} className="flex items-center gap-2.5">
          <span className="size-6 shrink-0 rounded-full bg-line" />
          <span className="flex flex-1 flex-col gap-1.5">
            <span className="h-2.5 rounded-small bg-line" style={{ width: `${80 - i * 10}%` }} />
            <span className="h-2 w-1/2 rounded-small bg-line opacity-60" />
          </span>
        </div>
      ))}
    </div>
  )
}
