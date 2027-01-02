import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { on, serve } from '../../platform/http/serve'
import { currentUser } from './authenticated'
import { clearSessionCookie, SESSION_COOKIE, setSessionCookie } from './cookie'
import { InvalidCredentialsError, WrongPasswordError } from './errors'
import { signInLimits } from './limits'
import {
  authenticate,
  changePassword,
  loadAccount,
  passwordChangedAt,
  setChoices,
  choicesOf,
  registerUser,
  registrationOpen,
  setTimezone,
} from './service'
import { teamsOf } from './membership'
import { profileOf, setProfile } from './profile'
import { checkResetLink, resetPassword } from './reset'
import {
  createSession,
  createSessionIfUnchanged,
  revokeOtherSessions,
  revokeSession,
} from './session'
import { migrationPending } from '../migration'
import type { Account } from './service'

/** Registration, sign-in, sign-out and a new password by a link: reachable without a session. */
export const publicAuthRoutes: FastifyPluginAsyncZod = async (app) => {
  const authLimit = signInLimits(app)

  serve(app, [
    on(api.auth.registration, async () => ({
      open: await registrationOpen(app.db, app.env.authRegistration),
    })),

    on(
      api.auth.register,
      async (req, reply) => {
        const { env, db } = app
        // Closed: only the first account gets through.
        const { userId, workspaceId, role } = await registerUser(db, req.body, {
          now: app.clock(),
          onlyIfFirst: env.authRegistration === 'closed',
        })
        const session = await createSession(db, userId, {
          ttlDays: env.sessionTtlDays,
          now: app.clock(),
        })
        setSessionCookie(reply, env, session.token, session.expiresAt)
        return {
          id: userId,
          email: req.body.email,
          timezone: req.body.timezone,
          workspaceId,
          role,
        }
      },
      authLimit,
    ),

    on(
      api.auth.login,
      async (req, reply) => {
        const { env, db } = app
        // An unknown email, a wrong password and a disabled account all read the same.
        const result = await authenticate(db, req.body.email, req.body.password)
        if (!result) throw new InvalidCredentialsError()
        // Everything a 200 needs is read before a session exists, so a refusal never leaves one.
        const user = await loadAccount(db, result.userId)
        if (!user) throw new InvalidCredentialsError()

        const session = await createSessionIfUnchanged(db, result, {
          ttlDays: env.sessionTtlDays,
          now: app.clock(),
        })
        if (!session) throw new InvalidCredentialsError()
        setSessionCookie(reply, env, session.token, session.expiresAt)
        return user
      },
      authLimit,
    ),

    on(api.auth.logout, async (req, reply) => {
      const token = req.cookies[SESSION_COOKIE]
      if (token) await revokeSession(app.db, token)
      clearSessionCookie(reply, app.env)
    }),

    on(
      api.auth.resetLook,
      async (req) => checkResetLink(app.db, req.body.token, app.clock()),
      authLimit,
    ),

    on(api.auth.reset, async (req) => resetPassword(app.db, req.body, app.clock()), authLimit),
  ])
}

/** The signed-in account; registered inside the authenticated scope. */
export const sessionRoutes: FastifyPluginAsyncZod = async (app) => {
  const passwordLimit = signInLimits(app)
  const me = async (account: Account) => ({
    ...account,
    ...(await profileOf(app.db, account.id)),
    photos: app.storage !== null,
    linkCards: app.previews !== null,
    outsidePictures: app.pictures !== null,
    now: app.clock().toISOString(),
    clockPinned: app.env.clockPinnedAt !== undefined,
    migrationReport: await migrationPending(app.db, account.workspaceId),
    passwordChangedAt: (await passwordChangedAt(app.db, account.id))?.toISOString() ?? null,
    ...(await choicesOf(app.db, account.id)),
    teams: app.env.teams ? await teamsOf(app.db, account.id) : [],
    teamsOffered: app.env.teams && account.role === 'admin',
  })

  serve(app, [
    // Read already, with the session that let the request in.
    on(api.auth.me, async (req) => me(currentUser(req))),

    on(api.auth.updateMe, async (req) => {
      const account = currentUser(req)
      const { timezone, givenName, middleName, familyName, username, ...choices } = req.body
      await setProfile(app.db, account.id, { givenName, middleName, familyName, username })
      if (timezone !== undefined) await setTimezone(app.db, account.id, timezone)
      await setChoices(app.db, account.id, choices)
      return me({ ...account, timezone: timezone ?? account.timezone })
    }),

    on(
      api.auth.changePassword,
      async (req) => {
        const account = currentUser(req)
        await app.db.transaction(async (tx) => {
          if (!(await changePassword(tx, account.id, req.body, app.clock())))
            throw new WrongPasswordError()
          // Anyone signed in elsewhere with the old one is signed out; this session stays.
          const token = req.cookies[SESSION_COOKIE]
          if (token) await revokeOtherSessions(tx, account.id, token)
        })
      },
      passwordLimit,
    ),
  ])
}
