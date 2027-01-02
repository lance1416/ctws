import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { problemText } from '../../platform/http/api'
import { Button } from '../../platform/ui/Button'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { isFocusFree } from '../../platform/ui/focusFree'
import { setPageTitle } from '../../platform/ui/pageTitle'
import { Waiting } from '../../platform/ui/Waiting'

/** The step that was drawn last. On the first one of a visit the focus is the browser's to place. */
let lastStep: string | null = null

/**
 * The frame of the pages that a link opens, and of the sign-in on the way from one. What was
 * pressed to go on goes with its step: the focus is then put on the new step's heading.
 */
export function SignedOutPage({
  title,
  step,
  top,
  heading,
  about,
  children,
}: {
  /** In the browser's title. */
  title: string
  /** Tells this step from the others, whatever its heading says. */
  step: string
  /** Over the heading. */
  top?: ReactNode
  heading: ReactNode
  about?: string
  children: ReactNode
}) {
  const h1 = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => setPageTitle(title), [title])
  useEffect(() => {
    if (lastStep !== null && lastStep !== step && isFocusFree(null)) h1.current?.focus()
    lastStep = step
  }, [step])
  return (
    <Frame>
      {top}
      <h1 ref={h1} tabIndex={-1} className="text-title wrap-anywhere">
        {heading}
      </h1>
      {about && <p className="mt-1.5 text-ui text-muted">{about}</p>}
      {children}
    </Frame>
  )
}

/** A link that works no more, or has done its work: the way on is to sign in. */
export function NothingLeft({
  title,
  step,
  heading,
  about,
}: {
  title: string
  step: string
  heading: string
  about: string
}) {
  return (
    <SignedOutPage title={title} step={step} heading={heading} about={about}>
      <Link to="/login" replace className={`mt-5 w-full justify-center ${BUTTON.primary}`}>
        Sign in
      </Link>
    </SignedOutPage>
  )
}

/** While what the link opens is read, or when it could not be: that says nothing of the link. */
export function LinkUnread({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <Frame>
      {error ? (
        <>
          <p role="alert" className="text-ui text-stop-t">
            {problemText(error)}
          </p>
          <Button look="secondary" onClick={onRetry} className="mt-4">
            Try again
          </Button>
        </>
      ) : (
        <Waiting />
      )}
    </Frame>
  )
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen justify-center px-4 py-7 lg:items-center lg:py-10">
      <div className="w-full max-w-[25rem]">
        <p className="mb-7 flex items-center gap-2 text-row-head">
          <span aria-hidden="true" className="h-4.5 w-[3px] rounded-full bg-ink" />
          CTWS
        </p>
        {children}
      </div>
    </main>
  )
}
