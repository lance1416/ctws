import type { WorkspaceId } from '@ctws/contracts'
import { expect, it, onTestFinished } from 'vitest'
import { type Ask, type Name, PASSWORD } from '../../helpers/asks'
import { ok } from '../../helpers/deletions'
import { appWithUser, secondUser } from '../../helpers/harness'
import { everything } from '../../helpers/snapshot'
import { inTeam } from '../../helpers/teams'
import { scrub, send } from '../../helpers/wall'

/**
 * A token opens one thing, once. Any other question with it, and any question with one that is
 * over, has the answer of a token that never was, and changes nothing.
 */
it('a token that is not for this is the same as one that never was', async () => {
  const a = await appWithUser('a@example.com', {
    env: { teams: true, authRateLimitMax: 10_000, authCeiling: 10_000 },
  })
  onTestFinished(a.stop)
  const [b, c] = [await secondUser(a, 'b@example.com'), await secondUser(a, 'c@example.com')]
  const makeTeam = async (name: string) => {
    const body = { name, color: 'teal', yourName: 'Ada' }
    return inTeam(a, (await ok<{ id: WorkspaceId }>(a, 'POST', '/teams', body)).id)
  }
  type Invitation = { id: string; token: string }
  const invite = (team: typeof a) => ok<Invitation>(team, 'POST', '/teams/this/invitations')
  const { id } = await ok<{ id: string }>(b, 'GET', '/auth/me')
  const reset = async () =>
    (await ok<{ token: string }>(a, 'POST', `/admin/users/${id}/reset-link`)).token

  const [open, closed] = [await makeTeam('Marsh Lane'), await makeTeam('Mill Road')]
  const [used, withdrawn, invitation, ofClosed] = [
    await invite(open),
    await invite(open),
    await invite(open),
    await invite(closed),
  ]
  await ok(b, 'POST', '/invitations/join', { token: used.token, yourName: 'Bo' })
  await ok(open, 'DELETE', `/teams/this/invitations/${withdrawn.id}`)
  await ok(closed, 'POST', '/teams/this/remove', { name: 'Mill Road' })
  const usedReset = await reset()
  await ok(b, 'POST', '/auth/reset', { token: usedReset, password: PASSWORD })
  const [replaced, resetLink] = [await reset(), await reset()]

  const over = {
    'an invitation that was used': used.token,
    'one that was withdrawn': withdrawn.token,
    'one to a team that is deleted': ofClosed.token,
    'a link for a password that was used': usedReset,
    'one that another replaced': replaced,
  }
  const ofInvitations = { ...over, 'a link for a password': resetLink }
  const ofPasswords = { ...over, 'an invitation': invitation.token }
  const account = { email: 'new@example.com', password: PASSWORD, timezone: 'UTC' }
  const questions: [Name, Record<string, string>, (token: string) => Ask][] = [
    ['invitations.look', ofInvitations, (token) => ({ body: { token } })],
    ['invitations.join', ofInvitations, (token) => ({ body: { token, yourName: 'Cy' } })],
    [
      'auth.register',
      ofInvitations,
      (token) => ({ body: { ...account, invitation: token, name: 'Cy' } }),
    ],
    ['auth.resetLook', ofPasswords, (token) => ({ body: { token } })],
    ['auth.reset', ofPasswords, (token) => ({ body: { token, password: 'another long one' } })],
  ]
  const before = await everything(a)
  for (const [name, tokens, ask] of questions) {
    const answerTo = async (token: string) => scrub((await send(c, name, ask(token))).res, {})
    const never = await answerTo('n'.repeat(43))
    expect(never, name).toMatchObject({
      status: 404,
      body: { type: 'urn:ctws:problem:link-over' },
    })
    for (const [what, token] of Object.entries(tokens)) {
      expect(await answerTo(token), `${name}: ${what}`).toEqual(never)
    }
  }
  expect(await everything(a)).toEqual(before)
  // The two that are open were only not for that.
  for (const [path, { token }] of [
    ['/invitations/look', invitation],
    ['/auth/reset/look', { token: resetLink }],
  ] as const) {
    await ok(c, 'POST', path, { token })
  }
})
