import { useEffect, useState } from 'react'
import { useNavigate, useRouteError } from 'react-router-dom'
import { isOffline, useOnline } from '../../platform/http/online'
import { Button } from '../../platform/ui/Button'

/**
 * What failed with no connection. The browser and React both keep a part that did not arrive as
 * failed, so asked for again, connected, the page fails with the same: only a reload loads it.
 */
const failedOffline = new WeakSet<object>()

function useFailedOffline(): boolean {
  const error = useRouteError()
  const [wasOffline] = useState(isOffline)
  const isKnown = error !== null && typeof error === 'object'
  if (isKnown && wasOffline) failedOffline.add(error)
  return wasOffline || (isKnown && failedOffline.has(error))
}

/** Between two looks at whether the server answers yet. */
const LOOKS_MS = 2000

/**
 * A page not opened before has code still to load, which offline it cannot: once the server
 * answers again the page is loaded anew. Only then, or the browser's own page would take its place.
 */
function useLoadedOnceBack(waits: boolean) {
  useEffect(() => {
    if (!waits) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const gone = new AbortController()
    const look = () =>
      fetch(window.location.href, { method: 'HEAD', cache: 'no-store', signal: gone.signal }).then(
        ({ ok }) => (ok ? window.location.reload() : again()),
        () => again(),
      )
    const again = () => {
      if (!gone.signal.aborted) timer = setTimeout(() => void look(), LOOKS_MS)
    }
    void look()
    return () => {
      gone.abort()
      clearTimeout(timer)
    }
  }, [waits])
}

/**
 * The page could not be drawn: what happened in plain words and two ways on, in the
 * main area only, so the icon bar and the sidebar still work. On its own when the frame itself
 * or sign-in threw.
 */
export function RouteError() {
  const navigate = useNavigate()
  const wasOffline = useFailedOffline()
  const online = useOnline()
  useLoadedOnceBack(wasOffline && online)
  return (
    <div className="flex flex-1 items-start justify-center p-6 sm:pt-16">
      <div
        role="alert"
        className="flex max-w-xl flex-col gap-2 rounded-container border border-line bg-panel p-5"
      >
        <h1 className="text-subject text-ink">
          {!wasOffline
            ? 'Something went wrong on this page'
            : online
              ? 'Connecting…'
              : 'You are offline'}
        </h1>
        <p className="text-ui text-muted">
          {!wasOffline
            ? 'This page could not be drawn. Reloading usually fixes it.'
            : online
              ? 'This page opens by itself when the server answers.'
              : 'This page has not been loaded yet. It opens by itself once the connection is back.'}
        </p>
        <div className="mt-1.5 flex gap-2">
          <Button look="secondary" onClick={() => navigate(-1)}>
            Go back
          </Button>
          {!wasOffline && (
            <Button look="primary" onClick={() => window.location.reload()}>
              Reload
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
