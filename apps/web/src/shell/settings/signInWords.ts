import {
  KEPT_OF_ACCOUNT,
  KEPT_OF_NOBODY,
  TRACE_DAYS,
  type Traced,
  type TracedAccount,
} from '@ctws/contracts'
import { longDay, nearDay } from '../../platform/time/dates'

/** What a line says was done. */
export const TRACED_WORDS: Record<Traced, string> = {
  signed_in: 'Signed in',
  sign_in_refused: 'Sign-in refused',
  signed_out: 'Signed out',
  password_changed: 'Changed the password',
  reset_link_made: 'Made a password reset link',
  password_reset: 'Set a new password with a link',
  team_made: 'Made the team',
  team_deleted: 'Deleted the team',
  team_restored: 'Restored the team',
  invited: 'Made an invitation link',
  invitation_withdrawn: 'Withdrew an invitation link',
  joined: 'Joined the team',
  left: 'Left the team',
  removed: 'Removed a member',
}

export const UNKNOWN_ACCOUNT = 'Unknown account'

/** An account as the reader calls it: itself “You”, without a name its e-mail. */
export const accountWords = (who: TracedAccount, reader: string | undefined): string =>
  who.id === reader ? 'You' : (who.name ?? who.email ?? 'Deleted account')

/** The days of the list: “Today”, “Saturday, January 9”. */
export const dayHead = (day: string, today: string): string =>
  nearDay(day, today) ?? longDay(day, today)

const number = (n: number) => n.toLocaleString('en-US')

/** What the list holds. Once the oldest of too many gave way, it says that too. */
export const aboutWords = (isFull: boolean): string =>
  `Sign-ins, passwords, invitations and teams of the last ${TRACE_DAYS} days. Only the admin sees this page.` +
  (isFull
    ? ` Some older ones may be gone: of each account this page keeps the newest ${number(KEPT_OF_ACCOUNT)} sign-ins, ${number(KEPT_OF_ACCOUNT)} sign-outs and ${number(KEPT_OF_ACCOUNT)} refused sign-ins, and of unknown accounts the newest ${number(KEPT_OF_NOBODY)} refused sign-ins.`
    : '')
