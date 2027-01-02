import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { problemText } from '../../platform/http/api'
import { AccessEnded } from '../../platform/ui/AccessEnded'
import { Button } from '../../platform/ui/Button'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { isFocusFree } from '../../platform/ui/focusFree'
import { setPageTitle } from '../../platform/ui/pageTitle'
import { Waiting } from '../../platform/ui/Waiting'

/** The step that was drawn last. */
let lastStep: string | null = null

/**
 * The frame of the pages that a link opens, and of the sign-in on the way from one. What was
 * pressed to go on goes with its step: the focus is then put in the new step's first empty field,
 * or on its heading when it has none.
 */
export function SignedOutPage({
  title,
  step,
  top,
  heading,
  about,
  isForm = false,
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
  /** Its field is what it is for: it has the focus on a first visit too. */
  isForm?: boolean
  children: ReactNode
}) {
  const h1 = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => setPageTitle(title), [title])
  useEffect(() => {
    const isNext = lastStep !== null && lastStep !== step
    lastStep = step
    if (!(isNext || isForm) || !isFocusFree(null)) return
    const fields = h1.current?.parentElement?.querySelectorAll('input') ?? []
    const empty = [...fields].find((field) => field.value === '')
    ;(empty ?? h1.current)?.focus()
  }, [step, isForm])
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

/** Nothing is left to do here but to sign in: with `children`, in a way of their own. */
export function NothingLeft({
  title,
  step,
  heading,
  about,
  children,
}: {
  title: string
  step: string
  heading: string
  about: string
  children?: ReactNode
}) {
  return (
    <SignedOutPage title={title} step={step} heading={heading} about={about}>
      {children ?? (
        <Link to="/login" replace className={`mt-5 w-full justify-center ${BUTTON.primary}`}>
          Sign in
        </Link>
      )}
    </SignedOutPage>
  )
}

/**
 * The page's address without the link: copied after the link was opened, or kept as a bookmark. The
 * link may still work.
 */
export function LinkMissing({ title }: { title: string }) {
  return (
    <NothingLeft
      title={title}
      step="link-missing"
      heading="The link is not complete"
      about="Open the link from the message again."
    />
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
    <div className="flex min-h-screen flex-col">
      <AccessEnded />
      <main className="flex flex-1 justify-center px-4 py-7 lg:items-center lg:py-10">
        <div className="w-full max-w-[25rem]">
          <p className="mb-7 flex items-center gap-2 text-row-head">
            <span aria-hidden="true" className="h-4.5 w-[3px] rounded-full bg-ink" />
            CTWS
          </p>
          {children}
        </div>
      </main>
    </div>
  )
}
