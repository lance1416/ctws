import { api, type InvitationLook, type MeResponse, type ProjectColor } from '@ctws/contracts'
import { cityOf } from '@ctws/core/clock'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ApiError, call, isOtherAccount, problemText } from '../../platform/http/api'
import { mayHaveLanded } from '../../platform/http/retry'
import { addressIn } from '../../platform/http/space'
import { browserZone } from '../../platform/time/dates'
import { Avatar } from '../../platform/ui/Avatar'
import { Button } from '../../platform/ui/Button'
import { BUTTON, LINK } from '../../platform/ui/buttonStyles'
import { LockIcon, OwnServerIcon, TeamIcon } from '../../platform/ui/icons'
import { emailProblem, newPasswordProblem, PasswordField, TextField } from '../auth/fields'
import { isLinkOver, isNoLink, useLinkToken } from '../auth/link'
import type { Joining, Tried } from '../auth/Login'
import { LinkMissing, LinkUnread, NothingLeft, SignedOutPage } from '../auth/SignedOutPage'
import { useForgetAccount } from '../auth/useForgetAccount'
import { initialsOf, readMeNow, useMe } from '../auth/useMe'
import { TeamMark } from './TeamMark'

const TITLE = 'Invitation'
const WAY = `-mx-1 rounded-control px-1 py-0.5 max-lg:tap ${LINK}`

/** A lookup, not a template: Tailwind only emits classes it can see. */
const TEXT: Record<ProjectColor, string> = {
  blue: 'text-project-blue',
  amber: 'text-project-amber',
  green: 'text-project-green',
  violet: 'text-project-violet',
  red: 'text-project-red',
  olive: 'text-project-olive',
  teal: 'text-project-teal',
  pink: 'text-project-pink',
}

/** Loads the team's pages, in place of the entry that has the token. */
const openTeam = (team: Parameters<typeof addressIn>[0]) =>
  window.location.replace(addressIn(team, '/'))

/** What the history entry has besides the token. */
type Kept = { email?: string; tried?: Tried }
const useKept = () => (useLocation().state as Kept | null) ?? {}

/** The team that the attempt without an answer joined after all, if it did. */
const joinedBy = (me: MeResponse, { email, before, team }: Tried) =>
  me.email === email.trim().toLowerCase()
    ? me.teams.find((t) => t.name === team && !before.includes(t.id))
    : undefined

/**
 * After an attempt that failed: one that got no answer is kept with the entry, as the account may
 * be in the team all the same, with the invitation used up. Who is signed in then says so.
 */
function useAfterFailure(token: string, tried: Tried, onOver: () => void) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const kept = useKept().tried
  return async (e: Error) => {
    const isUnsure = mayHaveLanded(e)
    if (isUnsure) void navigate('/join', { replace: true, state: { token, tried } })
    if (isUnsure || kept || isOtherAccount(e)) await readMeNow(qc)
    if (isLinkOver(e)) onOver()
  }
}

/** What an invitation to a team opens, for somebody with an account and for somebody without. */
export function Join() {
  const token = useLinkToken()
  const me = useMe()
  const look = useQuery({
    queryKey: ['invitation', token],
    queryFn: ({ signal }) => call(api.invitations.look, { body: { token: token! } }, { signal }),
    enabled: token !== null,
    staleTime: Infinity,
  })
  /** It stopped working after the page was read. */
  const [isOver, setOver] = useState(false)
  const { tried } = useKept()
  const joined = tried && me.data ? joinedBy(me.data, tried) : undefined
  useEffect(() => {
    if (joined) openTeam(joined.id)
  }, [joined])

  if (joined) return <LinkUnread error={null} onRetry={() => {}} />
  if (token === null && !tried) return <LinkMissing title={TITLE} />
  const isDead = token === null || isOver || isNoLink(look.error)
  // Not in the team, as last read: a read on its way may say otherwise.
  const isAsking = me.data === undefined || me.isError || (me.data !== null && me.isFetching)
  if (isDead && tried && isAsking)
    return <LinkUnread error={me.error} onRetry={() => void me.refetch()} />
  if (isDead && tried && me.data === null)
    return (
      <NothingLeft
        title={TITLE}
        step="invitation-maybe"
        heading="Your account may be ready"
        about="The invitation was used, but the answer did not arrive. Sign in with the email and the password you chose. If that does not work, ask for a new link."
      >
        <Link
          to="/login"
          replace
          state={{
            joining: { token: token ?? '', team: tried.team, color: tried.color, tried },
            email: tried.email,
          }}
          className={`mt-5 w-full justify-center ${BUTTON.primary}`}
        >
          Sign in
        </Link>
      </NothingLeft>
    )
  if (isDead)
    return (
      <NothingLeft
        title={TITLE}
        step="invitation-over"
        heading="This invitation does not work any more"
        about="It was used, withdrawn, or older than 7 days. Ask the person who sent it for a new link."
      />
    )
  if (!look.data || me.data === undefined)
    return (
      <LinkUnread
        error={look.error ?? me.error}
        onRetry={() => {
          if (!look.data) void look.refetch()
          if (me.data === undefined) void me.refetch()
        }}
      />
    )
  const { team, color, invitedBy } = look.data
  const onOver = () => setOver(true)
  return (
    <SignedOutPage
      title={TITLE}
      step={me.data ? 'join' : 'join-new'}
      isForm={me.data?.name === null}
      top={
        <div className="mb-3">
          <TeamMark color={color} size={48} />
        </div>
      }
      heading={
        <>
          {invitedBy} invites you to <span className="inline-block max-w-full">{team}</span>
        </>
      }
    >
      <ul className="mt-5 divide-y divide-line rounded-phone border border-line bg-panel text-ui lg:rounded-container">
        <Fact icon={<TeamIcon size={16} className={TEXT[color]} />}>
          The team sees everything in the team’s workspace.
        </Fact>
        <Fact icon={<LockIcon size={16} />}>Nobody sees your private workspace in CTWS.</Fact>
        <Fact icon={<OwnServerIcon size={16} />}>
          The owner of this server can read its database and its backups.
        </Fact>
      </ul>
      {me.data ? (
        <JoinAs me={me.data} token={token} look={look.data} onOver={onOver} />
      ) : (
        <NewAccount token={token} look={look.data} onOver={onOver} />
      )}
    </SignedOutPage>
  )
}

function Fact({ icon, children }: { icon: ReactNode; children: string }) {
  return (
    <li className="flex gap-3 px-3 py-3.5">
      <span aria-hidden="true" className="mt-0.5 shrink-0 text-muted">
        {icon}
      </span>
      {children}
    </li>
  )
}

type Opened = { token: string; look: InvitationLook; onOver: () => void }

/** Makes an account, which is in the team from the start. */
function NewAccount({ token, look, onOver }: Opened) {
  const { email: typed, tried } = useKept()
  const [name, setName] = useState('')
  const [email, setEmail] = useState(typed ?? '')
  const [password, setPassword] = useState('')
  const [wrong, setWrong] = useState<
    Partial<Record<'name' | 'email' | 'password', string | undefined>>
  >({})
  const timezone = browserZone()
  const afterFailure = useAfterFailure(
    token,
    { email, before: [], team: look.team, color: look.color },
    onOver,
  )

  const make = useMutation({
    mutationFn: async () => {
      await call(api.auth.register, {
        body: { email, password, timezone, invitation: token, name },
      })
      // The account is made and in the team, whatever becomes of this read.
      const me = await call(api.auth.me).catch(() => null)
      return me?.teams[0]?.id ?? null
    },
    meta: { refresh: false, ownsError: true },
    onSuccess: openTeam,
    onError: afterFailure,
  })
  const submit = () => {
    if (make.isPending || make.isSuccess) return
    const next = {
      name: nameProblem(name),
      email: emailProblem(email),
      password: newPasswordProblem(password),
    }
    setWrong(next)
    make.reset()
    if (!next.name && !next.email && !next.password) make.mutate()
  }
  const joining: Joining = { token, team: look.team, color: look.color, tried }
  return (
    <>
      <JoinForm
        onSubmit={submit}
        error={make.error}
        unsure="No answer from the server. Your account may be ready. Try again, or sign in."
        unreadable="Check your name, email and password."
        press="Create account and join"
        busy={make.isPending || make.isSuccess}
      >
        <TextField
          id="join-name"
          label="Name"
          type="text"
          autoComplete="name"
          value={name}
          onChange={setName}
          wrong={wrong.name}
          about={SEEN}
        />
        <TextField
          id="join-email"
          label="Email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={setEmail}
          wrong={wrong.email}
        />
        <div>
          <PasswordField
            id="join-password"
            label="Password"
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
            wrong={wrong.password}
            rule
          />
          <WhatTheySee timezone={timezone} />
        </div>
      </JoinForm>
      <p className="mt-4 text-ui text-muted">
        Have an account?{' '}
        <Link to="/login" replace state={{ joining, email }} className={`inline-block ${WAY}`}>
          Sign in
        </Link>
      </p>
    </>
  )
}

/** Joins with the account that is signed in, which gives a name if it has none. */
function JoinAs({ me, token, look, onOver }: Opened & { me: MeResponse }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const forgetAccount = useForgetAccount()
  const [name, setName] = useState('')
  const [wrong, setWrong] = useState<string>()
  const asksName = me.name === null
  const afterFailure = useAfterFailure(
    token,
    {
      email: me.email,
      before: me.teams.map((t) => t.id),
      team: look.team,
      color: look.color,
    },
    onOver,
  )

  const join = useMutation({
    mutationFn: () =>
      call(
        api.invitations.join,
        { body: { token, ...(asksName ? { yourName: name } : {}) } },
        // Never for somebody who signed in from another tab since.
        { account: me.id },
      ),
    meta: { refresh: false, ownsError: true },
    onSuccess: ({ workspaceId }) => openTeam(workspaceId),
    onError: afterFailure,
  })
  const signOut = useMutation({
    mutationFn: () => call(api.auth.logout),
    meta: { refresh: false, ownsError: true },
    onSuccess: () => {
      forgetAccount()
      qc.setQueryData(['invitation', token], look)
      // The same page again: this one still draws from the cache that was just emptied.
      void navigate('/join', { replace: true, state: { token } })
    },
  })
  const isBusy = join.isPending || join.isSuccess || signOut.isPending
  const submit = () => {
    if (isBusy) return
    const problem = asksName ? nameProblem(name) : undefined
    setWrong(problem)
    join.reset()
    if (!problem) join.mutate()
  }
  return (
    <>
      <p className="mt-5 text-meta text-muted">Signed in as</p>
      <div className="mt-1.5 flex items-center gap-3">
        <Avatar initials={initialsOf(me)} photo={me.avatarId} size={32} />
        <div className="min-w-0 text-ui">
          <p className="truncate font-medium">{me.name ?? me.email}</p>
          {!asksName && <p className="truncate text-muted">{me.email}</p>}
        </div>
      </div>
      <JoinForm
        onSubmit={submit}
        error={join.error ?? signOut.error}
        unreadable="Check your name."
        press={`Join ${look.team}`}
        busy={isBusy}
      >
        {asksName && (
          <div>
            <TextField
              id="join-name"
              label="Name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={setName}
              wrong={wrong}
              about={SEEN}
            />
            <WhatTheySee timezone={me.timezone} />
          </div>
        )}
      </JoinForm>
      <button
        type="button"
        disabled={isBusy}
        onClick={() => signOut.mutate()}
        className={`mt-4 text-ui ${WAY}`}
      >
        Use another account
      </button>
    </>
  )
}

const nameProblem = (typed: string) => (typed.trim() === '' ? 'Enter your name.' : undefined)

const SEEN = 'join-seen'

function WhatTheySee({ timezone }: { timezone: string }) {
  return (
    <p id={SEEN} className="mt-1.5 text-meta text-muted">
      The team sees your name and your time zone, {cityOf(timezone)}.
    </p>
  )
}

function JoinForm({
  onSubmit,
  error,
  unsure,
  unreadable,
  press,
  busy,
  children,
}: {
  onSubmit: () => void
  error: Error | null
  /** Said when no answer came, in place of the failure's own words. */
  unsure?: string
  /** Said when the server cannot read what was typed, in place of the validator's words. */
  unreadable: string
  press: string
  busy: boolean
  children: ReactNode
}) {
  return (
    <form
      noValidate
      className="mt-5 flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      {children}
      {error && (
        <p role="alert" className="text-ui text-stop-t">
          {error instanceof ApiError && error.status === 400
            ? unreadable
            : unsure && mayHaveLanded(error)
              ? unsure
              : problemText(error)}
        </p>
      )}
      <Button look="primary" type="submit" disabled={busy} className="w-full justify-center">
        <span className="truncate">{press}</span>
      </Button>
    </form>
  )
}
