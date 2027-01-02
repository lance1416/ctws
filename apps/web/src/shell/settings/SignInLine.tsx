import type { TraceLine, TracedAccount } from '@ctws/contracts'
import { avatarInitials, splitName } from '@ctws/core'
import { clockTime } from '@ctws/core/clock'
import { Avatar } from '../../platform/ui/Avatar'
import { TRACED_ICON } from '../../platform/ui/icons'
import { OneLine } from '../../platform/ui/OneLine'
import { usePhone } from '../../platform/ui/phone'
import { useMe, useTimeZone } from '../auth'
import type { ListHead } from '../lists'
import { TeamTag } from '../teams/TeamMark'
import { accountWords, TRACED_WORDS, UNKNOWN_ACCOUNT } from './signInWords'

/** Where the list is not at its full width, a row says the rest under what was done. */
const NARROW = 'grid-cols-[3.125rem_minmax(0,1fr)]'
const COLS = `${NARROW} @min-[900px]/table:grid-cols-[3.125rem_minmax(0,1.85fr)_minmax(0,1.05fr)_minmax(0,1.41fr)_minmax(0,1fr)_minmax(0,1fr)]`
/** Only a reader hears the head of a column that is under what was done. */
const UNDER = '@max-[899px]/table:sr-only'

export const signInTable: { cols: string; heads: readonly ListHead[] } = {
  cols: COLS,
  heads: [
    ['Time'],
    ['What'],
    ['Account', UNDER],
    ['About', UNDER],
    ['Address', UNDER],
    ['Browser', UNDER],
  ],
}

/** One thing that was done: when, what, by whom, to whom or in which team, and from where. */
export function SignInLine({ line }: { line: TraceLine }) {
  const time = clockTime(new Date(line.at), useTimeZone())
  return usePhone() ? <Card line={line} time={time} /> : <Row line={line} time={time} />
}

type Drawn = { line: TraceLine; time: string }

function Row({ line, time }: Drawn) {
  return (
    <div
      role="row"
      data-sign-in={line.what}
      className={`grid min-h-10 items-center gap-x-3 border-b border-line px-3 text-ui last:border-b-0 @max-[899px]/table:py-1.5 ${COLS}`}
    >
      <span role="cell" className="font-mono text-meta text-muted tabular-nums">
        {time}
      </span>
      <span role="cell" className="flex min-w-0">
        <What line={line} />
      </span>
      <span className="col-start-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5 pl-5.5 @min-[900px]/table:contents">
        <span role="cell" className="flex min-w-0">
          <Account who={line.account} />
        </span>
        <span
          role="cell"
          className="flex min-w-0 items-center gap-3.5 empty:@max-[899px]/table:hidden"
        >
          {hasAbout(line) && (
            // At the full width its column's head says it.
            <span
              aria-hidden="true"
              className="-mr-1.5 text-meta text-muted @min-[900px]/table:hidden"
            >
              About
            </span>
          )}
          <About line={line} />
        </span>
        <span role="cell" className="flex min-w-0">
          <Address line={line} />
        </span>
        <span role="cell" className="flex min-w-0 text-muted">
          <OneLine>{browserWords(line)}</OneLine>
        </span>
      </span>
    </div>
  )
}

function Card({ line, time }: Drawn) {
  return (
    <li
      data-sign-in={line.what}
      className="flex gap-4.5 border-b border-line px-3.5 py-2.5 last:border-b-0"
    >
      <span className="font-mono text-meta leading-6 text-muted tabular-nums">{time}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-1 text-ui">
        <span className="flex min-w-0 text-row">
          <What line={line} />
        </span>
        <span className="flex min-w-0">
          <Account who={line.account} />
        </span>
        {hasAbout(line) && (
          <span className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-meta text-muted">About</span>
            <About line={line} />
          </span>
        )}
        <span className="flex min-w-0 flex-wrap gap-x-3.5 text-meta text-muted">
          <span className="font-mono wrap-anywhere">{addressWords(line)}</span>
          <span>{browserWords(line)}</span>
        </span>
      </span>
    </li>
  )
}

const hasAbout = ({ about, team }: TraceLine) => about !== null || team !== null
const addressWords = ({ address }: TraceLine) => address ?? 'Unknown address'
const browserWords = ({ browser }: TraceLine) => browser ?? 'Unknown browser'

function What({ line: { what } }: { line: TraceLine }) {
  const Icon = TRACED_ICON[what]
  const isRefused = what === 'sign_in_refused'
  return (
    <span className={`flex min-w-0 items-center gap-2 ${isRefused ? 'text-stop-t' : 'text-ink'}`}>
      <Icon size={14} aria-hidden="true" className={`shrink-0 ${isRefused ? '' : 'text-muted'}`} />
      <OneLine className="font-medium">{TRACED_WORDS[what]}</OneLine>
    </span>
  )
}

/** Its initials alone: a photo is for who shares a team with its person. */
export const AccountMark = ({ who: { name } }: { who: TracedAccount }) => (
  <Avatar initials={name === null ? null : avatarInitials(splitName(name))} size={20} />
)

function Account({ who }: { who: TracedAccount | null }) {
  const me = useMe().data?.id
  if (!who) return <OneLine className="text-muted">{UNKNOWN_ACCOUNT}</OneLine>
  const isGone = who.email === null
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <AccountMark who={who} />
      <span
        // Two accounts can have one name.
        title={[who.name, who.email].filter(Boolean).join(', ') || undefined}
        className={`truncate ${isGone ? 'text-muted' : 'text-ink'}`}
      >
        {accountWords(who, me)}
      </span>
    </span>
  )
}

/** Nothing at all where it was about nobody and no team. */
function About({ line: { about, team } }: { line: TraceLine }) {
  return (
    <>
      {about && <Account who={about} />}
      {team && (
        <span className={`flex min-w-0 ${about ? 'max-w-3/5 shrink-0' : ''}`}>
          {team.name !== null && team.color !== null ? (
            <TeamTag team={{ name: team.name, color: team.color }} />
          ) : (
            <span className="truncate text-muted">Deleted team</span>
          )}
        </span>
      )}
    </>
  )
}

/** An IPv4 address always fits. */
const FITS = 15

/** Cut where it does not fit; whole in its title, and in its place once it has the focus. */
function Address({ line }: { line: TraceLine }) {
  const words = addressWords(line)
  return (
    <span
      title={words}
      {...(words.length > FITS && line.address !== null && { tabIndex: 0 })}
      className="truncate font-mono text-meta text-muted focus:whitespace-normal focus:wrap-anywhere"
    >
      {words}
    </span>
  )
}
