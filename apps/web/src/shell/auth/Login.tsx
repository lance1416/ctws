import { api, type ProjectColor, type WorkspaceId } from '@ctws/contracts'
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
import { GATED, LINK } from '../../platform/ui/buttonStyles'
import { AccessEnded } from '../../platform/ui/AccessEnded'
import { Button } from '../../platform/ui/Button'
import { setPageTitle } from '../../platform/ui/pageTitle'
import { draftsAre } from '../../platform/ui/drafts'
import { BackIcon } from '../../platform/ui/icons'
import { TeamMark } from '../teams/TeamMark'
import { emailProblem, newPasswordProblem, PasswordField, TextField } from './fields'
import { SignedOutPage } from './SignedOutPage'

/** What the frame hands over when it sends someone here to sign in. */
export type SessionEnded = {
  /** The page to go back to. */
  from: string
  /** They were signed in on it, and did not sign out. */
  wasIn: boolean
}

/** What the two pages hand each other besides: the email typed so far. */
type Handed = Partial<SessionEnded> & { email?: string; joining?: Joining }

/** What an invitation hands over to sign in on the way to its team; it is gone back to after. */
export type Joining = {
  token: string
  team: string
  color: ProjectColor
  tried?: Tried | undefined
}

/** An attempt to join that got no answer: whose it was, and the teams they were in before it. */
export type Tried = { email: string; before: WorkspaceId[]; team: string; color: ProjectColor }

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
  const joining = how === 'login' ? ended?.joining : undefined
  // Signing in joins nobody: the invitation is there again, for its own button.
  const [from, state] = joining
    ? ['/join', { token: joining.token, tried: joining.tried }]
    : [ended?.from ?? WORKBENCH_PATH, null]
  const me = useMe()
  const open = useRegistrationOpen()
  const [email, setEmail] = useState(ended?.email ?? '')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  // A field's own problem, said under it; `error` is the answer's, under both.
  const [wrong, setWrong] = useState<{ email?: string | undefined; password?: string | undefined }>(
    {},
  )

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
      // if it still saw the stale null. The invitation reads the whole account itself: this answer
      // does not have its name.
      if (!joining) qc.setQueryData(meKey, user)
      navigate(from, { replace: true, state })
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
    const next = {
      email: emailProblem(email),
      password:
        how === 'register'
          ? newPasswordProblem(password)
          : password === ''
            ? 'Enter your password.'
            : undefined,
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
  if (me.data) return <Navigate to={from} replace state={state} />

  const making = how === 'register'
  const { submit, other, ask: question, to } = COPY[how]
  const id = (part: string) => `${how}-${part}`
  const way = `-mx-1 rounded-control px-1 py-0.5 max-lg:tap ${LINK}`

  const form = (
    <form
      // The page says what is wrong, under the box, in its own words.
      noValidate
      className={`${making || joining ? 'mt-4' : 'mt-10'} flex flex-col gap-4`}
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
      <TextField
        id={id('email')}
        label="Email"
        type="email"
        autoComplete="username"
        value={email}
        onChange={setEmail}
        wrong={wrong.email}
      />
      <PasswordField
        id={id('password')}
        label="Password"
        autoComplete={making ? 'new-password' : 'current-password'}
        value={password}
        onChange={setPassword}
        wrong={wrong.password}
        rule={making}
      />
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
  )

  if (joining) {
    const invitation = { to: '/join', replace: true, state: { ...state, email } }
    return (
      <SignedOutPage
        title={submit}
        step="sign-in-to-join"
        isForm
        top={
          <>
            <Link
              {...invitation}
              className="mb-3.5 flex w-fit items-center gap-1 text-ui text-task-t hover:underline max-lg:-mt-3 max-lg:mb-2 max-lg:min-h-11 max-lg:text-prose"
            >
              <BackIcon size={16} aria-hidden="true" />
              Invitation
            </Link>
            <div className="mb-3">
              <TeamMark color={joining.color} size={48} />
            </div>
          </>
        }
        heading={
          <>
            Sign in to join <span className="inline-block max-w-full">{joining.team}</span>
          </>
        }
      >
        {form}
        <p className="mt-4 flex items-baseline gap-2 text-ui text-muted">
          {question}
          <Link {...invitation} className={way}>
            {other}
          </Link>
        </p>
      </SignedOutPage>
    )
  }

  return (
    <div className="flex min-h-screen flex-col">
      <AccessEnded />
      <main className="flex flex-1 items-center justify-center px-4 py-10">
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

          {making && !open ? <SignUpsClosed id={id('closed')} className="mt-4" /> : form}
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
    </div>
  )
}
