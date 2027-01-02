import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useRouteError } from 'react-router-dom'
import { finishValues } from '../../platform/forms/saves'
import {
  findAccessEnded,
  mayFindAccessEnded,
  pageAnswers,
  useAccessEnded,
} from '../../platform/http/access'
import { isOffline, useOnline } from '../../platform/http/online'
import { pathNow } from '../../platform/http/space'
import { AccessEnded } from '../../platform/ui/AccessEnded'
import { Button } from '../../platform/ui/Button'
import { Waiting } from '../../platform/ui/Waiting'
import { useNoteDrafts } from '../notes'
import { MessageCard, NotLoadedYet } from './NotLoadedYet'
import { useOnceBack } from './useOnceBack'

/**
 * What failed while the server could not be asked. The browser and React both keep a part that did
 * not arrive as failed, so asked for again, connected, the page fails with the same: only a reload
 * loads it.
 */
const failedUnasked = new WeakSet<object>()

/** Whether it failed for want of a connection or a sign-in; null until that is known. */
function useFailedUnasked(hasEnded: boolean): boolean | null {
  const error = useRouteError()
  const [wasOffline] = useState(isOffline)
  // The browser does not say why a part did not arrive.
  const [isLooking, setLooking] = useState(mayFindAccessEnded)
  const [wasEnded, setWasEnded] = useState(hasEnded)
  if (hasEnded && !wasEnded) setWasEnded(true)
  useEffect(() => {
    let isLeft = false
    void findAccessEnded().then(() => {
      if (!isLeft) setLooking(false)
    })
    return () => void (isLeft = true)
  }, [])
  const isKnown = error !== null && typeof error === 'object'
  const was = wasOffline || wasEnded
  if (isKnown && was) failedUnasked.add(error)
  if (was || (isKnown && failedUnasked.has(error))) return true
  return isLooking ? null : false
}

/** The longest the page waits for words that are being saved before it is loaded anew. */
const LAST_SAVES_MS = 10_000

/**
 * The page could not be drawn: what happened in plain words and two ways on, in the
 * main area only, so the icon bar and the sidebar still work. `alone`, when the frame itself
 * or sign-in threw.
 */
export function RouteError({ alone = false }: { alone?: boolean }) {
  const navigate = useNavigate()
  const drafts = useNoteDrafts()
  const hasEnded = useAccessEnded()
  const wasUnasked = useFailedUnasked(hasEnded)
  const online = useOnline()
  const { pathname } = useLocation()
  // Left for another page, this one is drawn until that is ready, the address already its own.
  const isLeft = () => pathNow() !== pathname
  /** What cannot be saved even now does not keep the page shut: the browser asks about it. */
  const finishWords = async () => {
    await Promise.all([drafts.finish(LAST_SAVES_MS), finishValues(LAST_SAVES_MS)])
    return true
  }
  // A page not opened before has code still to load, which it cannot while the server is not to be
  // asked: once it answers again the page is loaded anew. Only then, or the browser's own page would
  // take its place; and after what was written on the page before is saved.
  useOnceBack(
    wasUnasked === true && online && !hasEnded,
    async (signal) =>
      !isLeft() &&
      (await pageAnswers(window.location.href, signal)) &&
      (await finishWords()) &&
      !isLeft(),
    () => window.location.reload(),
  )
  const back = (
    <Button look="secondary" onClick={() => navigate(-1)}>
      Go back
    </Button>
  )
  let says = (
    <MessageCard
      title="Something went wrong on this page"
      says="This page could not be drawn. Reloading usually fixes it."
    >
      {back}
      <Button look="primary" onClick={() => window.location.reload()}>
        Reload
      </Button>
    </MessageCard>
  )
  if (wasUnasked === null) says = <Waiting />
  else if (wasUnasked && !online)
    says = (
      <MessageCard
        title="You are offline"
        says="This page has not been loaded yet. It opens by itself once the connection is back."
      >
        {back}
      </MessageCard>
    )
  else if (wasUnasked && hasEnded) says = <NotLoadedYet>{back}</NotLoadedYet>
  else if (wasUnasked)
    says = (
      <MessageCard title="Connecting…" says="This page opens by itself when the server answers.">
        {back}
      </MessageCard>
    )
  if (!alone) return says
  return (
    <div className="flex min-h-screen flex-col bg-ground">
      <AccessEnded />
      {says}
    </div>
  )
}
