import { api } from '@ctws/contracts'
import { call, isSignedOut } from '../../platform/http/api'
import { useAccessEnded } from '../../platform/http/access'
import { AccessEnded } from '../../platform/ui/AccessEnded'
import { NotLoadedYet } from './NotLoadedYet'
import { useOnceBack } from './useOnceBack'

/** Whether the server says who is signed in, or that nobody is. */
const sessionAnswers = (signal: AbortSignal) =>
  call(api.auth.me, {}, { signal }).then(() => true, isSignedOut)

/** In place of the app when it opened and the server gave no answer: `onBack` once it does. */
export function Unreached({ onBack }: { onBack: () => void }) {
  useOnceBack(true, sessionAnswers, onBack)
  const hasEnded = useAccessEnded()
  if (hasEnded)
    return (
      <div className="flex min-h-screen flex-col bg-ground">
        <AccessEnded />
        <NotLoadedYet />
      </div>
    )
  return (
    <div className="flex min-h-screen items-center justify-center bg-ground p-6">
      <div role="alert" className="flex max-w-prose flex-col gap-1 text-ui">
        <p className="text-stop-t">Can’t reach the server.</p>
        <p className="text-muted">This page opens by itself when the server answers.</p>
      </div>
    </div>
  )
}
