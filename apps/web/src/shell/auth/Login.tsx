import { api } from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useLayoutEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { WORKBENCH_PATH } from '../registry'
import { ApiError, call, problemText } from '../../platform/http/api'
import { teamPageIs } from '../../platform/http/outOfTeam'
import { Waiting } from '../../platform/ui/Waiting'
import { browserZone } from '../../platform/time/dates'
import { meKey, useMe, useRegistrationOpen } from './useMe'
import { SignUpsClosed } from './SignUpsClosed'
import { GATED, ICON_BUTTON, LINK } from '../../platform/ui/buttonStyles'
import { Button } from '../../platform/ui/Button'
import { setPageTitle } from '../../platform/ui/pageTitle'
import { draftsAre } from '../../platform/ui/drafts'
import { textbox } from '../../platform/ui/formStyles'
import { AlertIcon, HideIcon, ShowIcon } from '../../platform/ui/icons'

/** Something, an @, something, a dot, something: enough to catch a slip, as the server's is the rule. */
const WRONG = 'mt-1.5 flex items-center gap-1 text-meta text-stop-t'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** What the frame hands over when it sends someone here to sign in. */
export type SessionEnded = {
  /** The page to go back to. */
  from: string
  /** They were signed in on it, and did not sign out. */
  wasIn: boolean
}

/** What the two pages hand each other besides: the email typed so far. */
type Handed = Partial<SessionEnded> & { email?: string }

const COPY = {
  login: { submit: 'Sign in', other: 'Create an account', ask: 'First time?', to: '/signup' },
  register: {
    submit: 'Create account',
    other: 'Sign in',
    ask: 'Already have an account?',
    to: '/login',
  },
}

/** Signing in, and on a page of its own making an account. */
export function Login({ how }: { how: 'login' | 'register' }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const ended = location.state as Handed | null
  const from = ended?.from ?? WORKBENCH_PATH
  const me = useMe()
  const open = useRegistrationOpen()
  const [email, setEmail] = useState(ended?.email ?? '')
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const [error, setError] = useState('')
  // A field's own problem, said under it; `error` is the answer's, under both.
  const [wrong, setWrong] = useState<{ email?: string; password?: string }>({})

  const act = useMutation({
    mutationFn: () =>
      how === 'register'
        ? call(api.auth.register, { body: { email, password, timezone: browserZone() } })
        : call(api.auth.login, { body: { email, password } }),
    // The session is new; `me` is set below.
    meta: { refresh: false, ownsError: true },
    onSuccess: (user) => {
      setError('')
      setWrong({})
      // A session that ended under an open page left that account's reads in the cache, and
      // this may be someone else.
      qc.clear()
      draftsAre(user.id)
      teamPageIs(user)
      // Seed the cache before navigating: Layout reads it and would bounce back to /login
      // if it still saw the stale null.
      qc.setQueryData(meKey, user)
      navigate(from, { replace: true })
    },
    // A form the server could not read is said as the person would put it, never the
    // validator's own words ("body/password Too small…").
    onError: (e: Error) =>
      setError(
        e instanceof ApiError && e.status === 400
          ? 'Check your email and password.'
          : (problemText(e) ?? ''),
      ),
  })
  /** Asks only once both read right; what does not is said under its box, and nothing is sent. */
  const ask = () => {
    if (act.isPending) return
    const typed = email.trim()
    const next = {
      ...(typed === ''
        ? { email: 'Enter your email.' }
        : !EMAIL.test(typed)
          ? { email: 'That doesn’t look like an email address.' }
          : {}),
      ...(password === ''
        ? { password: 'Enter your password.' }
        : // The account's rule, said before asking: a new password is twelve or more.
          how === 'register' && password.length < 12
          ? { password: 'Use at least 12 characters.' }
          : {}),
    }
    setWrong(next)
    setError('')
    if (next.email || next.password) return
    act.mutate()
  }

  useLayoutEffect(() => setPageTitle(how === 'register' ? 'Create an account' : 'Sign in'), [how])

  if (me.isLoading)
    return (
      <main className="p-5">
        <Waiting />
      </main>
    )
  if (me.data) return <Navigate to={from} replace />

  const making = how === 'register'
  const { submit, other, ask: question, to } = COPY[how]
  const id = (part: string) => `${how}-${part}`
  const hint = making && !wrong.password
  const way = `-mx-1 rounded-control px-1 py-0.5 ${LINK}`

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-[20rem]">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="h-7 w-[3px] rounded-full bg-ink" />
          {making ? <p className="text-title">CTWS</p> : <h1 className="text-title">CTWS</h1>}
        </div>
        {making ? (
          <h1 className="mt-10 text-subject">Create an account</h1>
        ) : (
          <p className="mt-2 text-ui text-muted">Your personal workbench</p>
        )}

        {making && !open ? (
          <SignUpsClosed id={id('closed')} className="mt-4" />
        ) : (
          <form
            // The page says what is wrong, under the box, in its own words.
            noValidate
            className={`${making ? 'mt-4' : 'mt-10'} flex flex-col gap-4`}
            onSubmit={(e) => {
              e.preventDefault()
              ask()
            }}
          >
            {ended?.wasIn && (
              <p role="status" className="text-ui text-ink">
                Your session ended. Sign in to continue.
              </p>
            )}
            <div>
              <label htmlFor={id('email')} className="block text-meta text-muted">
                Email
              </label>
              <input
                id={id('email')}
                type="email"
                autoComplete="username"
                className={`mt-1.5 w-full bg-panel ${textbox}`}
                value={email}
                aria-invalid={wrong.email ? true : undefined}
                aria-describedby={wrong.email ? id('email-wrong') : undefined}
                onChange={(e) => setEmail(e.target.value)}
              />
              {wrong.email && (
                <p id={id('email-wrong')} role="alert" className={WRONG}>
                  <AlertIcon size={12} aria-hidden="true" className="shrink-0" />
                  {wrong.email}
                </p>
              )}
            </div>
            <div>
              <label htmlFor={id('password')} className="block text-meta text-muted">
                Password
              </label>
              <div className="relative mt-1.5">
                <input
                  id={id('password')}
                  type={shown ? 'text' : 'password'}
                  autoComplete={making ? 'new-password' : 'current-password'}
                  className={`w-full bg-panel pr-10 max-lg:pr-12 ${textbox}`}
                  value={password}
                  aria-invalid={wrong.password ? true : undefined}
                  aria-describedby={
                    wrong.password ? id('password-wrong') : hint ? id('password-rule') : undefined
                  }
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  aria-label="Show password"
                  aria-pressed={shown}
                  onClick={() => setShown(!shown)}
                  className={`${ICON_BUTTON} absolute top-1/2 right-0.5 -translate-y-1/2`}
                >
                  {shown ? (
                    <HideIcon size={16} aria-hidden="true" />
                  ) : (
                    <ShowIcon size={16} aria-hidden="true" />
                  )}
                </button>
              </div>
              {hint && (
                <p id={id('password-rule')} className="mt-1.5 text-meta text-muted">
                  At least 12 characters.
                </p>
              )}
              {wrong.password && (
                <p id={id('password-wrong')} role="alert" className={WRONG}>
                  <AlertIcon size={12} aria-hidden="true" className="shrink-0" />
                  {wrong.password}
                </p>
              )}
            </div>
            {error && (
              <p role="alert" className="text-ui text-stop-t">
                {error}
              </p>
            )}
            <Button
              look="primary"
              type="submit"
              disabled={act.isPending}
              className="mt-2 w-full justify-center"
            >
              {submit}
            </Button>
          </form>
        )}
        <div className="mt-4">
          <div className="flex items-baseline gap-2 text-ui text-muted">
            {question}
            {making || open ? (
              <Link to={to} state={{ ...ended, email }} replace className={way}>
                {other}
              </Link>
            ) : (
              // Greyed, not hidden, while sign-ups are closed: the note under it says why.
              <button
                type="button"
                aria-disabled="true"
                aria-describedby={id('closed')}
                className={`${way} ${GATED}`}
              >
                {other}
              </button>
            )}
          </div>
          {!making && !open && <SignUpsClosed id={id('closed')} className="mt-1.5" />}
        </div>
      </div>
    </main>
  )
}
