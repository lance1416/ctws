import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { onSchemeChange, shownScheme } from '../ui/theme'
import { diagramFault, drawDiagram, placeDiagram } from './drawDiagram'

export default function MermaidDiagram({ source }: { source: string }) {
  const host = useRef<HTMLDivElement | null>(null)
  const [state, setState] = useState<'drawing' | 'ready' | 'failed'>('drawing')
  const [failure, setFailure] = useState('')
  // Colours are baked into the svg, so the scheme the page shows (picked in the menu, else the
  // system's) is a render input.
  const scheme = useSyncExternalStore(onSchemeChange, shownScheme)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const drawing = await drawDiagram(source)
        const node = host.current
        if (!live || !node) return
        placeDiagram(node, drawing)
        setState('ready')
      } catch (err) {
        if (!live) return
        setFailure(diagramFault(err))
        setState('failed')
      }
    })()
    return () => {
      live = false
    }
  }, [source, scheme])

  return (
    <>
      {state === 'drawing' && <p className="my-3 text-ui text-muted">Drawing…</p>}
      {state === 'failed' && (
        <div className="my-3">
          <p className="text-ui text-stop-t">{failure}</p>
          <pre className="mt-1 overflow-x-auto rounded-control bg-ground p-3 text-ui">
            <code>{source}</code>
          </pre>
        </div>
      )}
      {/* Empty to React: the effect fills it, so the two never fight over it. */}
      <div
        ref={host}
        data-note-diagram={state}
        className={`overflow-x-auto ${state === 'ready' ? 'my-3' : 'hidden'}`}
      />
    </>
  )
}
