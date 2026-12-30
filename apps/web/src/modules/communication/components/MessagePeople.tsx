import {
  DIRECTIONS,
  partyProblem,
  type CommunicationResponse,
  type Direction,
  type MeAs,
  type NamedParty,
  type Turn,
} from '@ctws/contracts'
import { messageName, messageWay } from '@ctws/core'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { withDifference } from '../../../platform/forms/listChange'
import { goToField } from '../../../platform/forms/useWrongFields'
import { NotSaved } from '../../../platform/ui/NotSaved'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { EditIcon, NewIcon } from '../../../platform/ui/icons'
import { Segmented } from '../../../platform/ui/Segmented'
import { SetWindow } from '../../../platform/ui/SetWindow'
import { inWords, Saving, useThingValue } from '../../../shell/thing'
import { useOrganisations } from '../../organisations'
import { peopleKey, usePeople } from '../../people'
import { communicationKeys, makeNew, patchMessage, readMessage } from '../api'
import { asTheyStood } from '../logic/asTheyStood'
import { sentMeAs } from '../logic/draft'
import {
  formPartyName,
  fromNamed,
  reRole,
  reRow,
  settleTyped,
  stillHere,
  toBody,
  unreadWords,
  type FormParty,
  type PartyRow,
} from '../logic/parties'
import { messageParties } from '../../../shell/timeline'
import { PartyTag } from './Parties'
import { PartyRows } from './PartyRows'

type Who = {
  direction: Direction
  parties: FormParty[]
  meAs: MeAs
  turn: Turn | null
  followUpOn: string | null
}

const inPlace = (p: FormParty) =>
  JSON.stringify([p.type, p.type === 'address' ? p.address : p.id, p.role])

/** The row the cursor goes to in the window; none for the first. */
export type PeopleAsked = { row: 'from' | 'to' | 'cc' | 'bcc' | null }

/**
 * Who a message was with, a row for each place they stood, but for the one it is headed by. The
 * pencil of a row and the message's "…" open one window, which holds them all and which way it went.
 */
export function MessagePeople({
  m,
  sender,
  asked,
  onAsked,
}: {
  m: CommunicationResponse
  sender: NamedParty | 'you' | null
  asked: PeopleAsked | null
  onAsked: (asked: PeopleAsked | null) => void
}) {
  const value = useThingValue<Who>({
    thing: { type: 'communication', id: m.id, title: messageName(m) },
    id: 'people',
    is: {
      direction: m.direction,
      parties: m.parties.map(fromNamed),
      meAs: m.meAs ?? 'to',
      turn: m.turn,
      followUpOn: m.followUpOn,
    },
    says: () => 'People changed',
    send: async ({ direction, parties, meAs }, how) => {
      await makeNew(parties)
      return patchMessage(
        m.id,
        {
          direction,
          parties: parties.map(toBody),
          meAs: sentMeAs({ direction, channel: m.channel, meAs }),
        },
        how,
      )
    },
    // Its own change alone, from who is on it by then: one added after it stays.
    undo: async (was, next) => {
      const now = await readMessage(m.id)
      const turned = was.direction !== next.direction
      const parties = withDifference(now.parties.map(fromNamed), next.parties, was.parties, inPlace)
      return patchMessage(m.id, {
        parties: (turned
          ? asTheyStood(parties, was.parties, was.direction, m.channel)
          : parties
        ).map(toBody),
        ...(turned && { direction: was.direction }),
        // With nobody still here on it, it became nobody's turn.
        ...((turned || stillHere(next.parties).length === 0) && {
          turn: was.turn,
          followUpOn: was.followUpOn,
        }),
        ...((turned || was.meAs !== next.meAs) && {
          meAs: sentMeAs({ ...was, channel: m.channel }),
        }),
      })
    },
    changes: ['person', 'organisation'],
    awaits: [communicationKeys.all, peopleKey],
  })
  const email = m.channel === 'email'
  const rows = messageParties(m.channel, m.parties)
    .map((r) => ({ ...r, people: r.people.filter((p) => p !== sender) }))
    .filter((r) => r.people.length > 0)
  // An email has a Cc whether anyone is on it or not.
  if (email && !rows.some((r) => r.word === 'Cc'))
    rows.splice(rows.findIndex((r) => r.word === 'To') + 1, 0, { word: 'Cc', people: [] })
  const rowOf = (word: string) => (email ? (word.toLowerCase() as PeopleAsked['row']) : null)
  return (
    <>
      {rows.length > 0 && (
        <dl className="mt-2 flex flex-col gap-1.5 pl-9.5 max-lg:mt-2.5 max-lg:pl-0">
          {rows.map(({ word, people }) => {
            const label = `${people.length ? 'Change' : 'Add'} ${word}`
            return (
              <div key={word} className="flex items-start gap-3">
                <dt className="flex h-6 w-8 shrink-0 items-center text-meta text-muted">{word}</dt>
                <dd className="flex min-w-0 flex-wrap items-center gap-1.5 max-lg:flex-1">
                  {people.map((p) => (
                    <PartyTag key={p.type === 'address' ? p.address : p.id} party={p} />
                  ))}
                  {word === 'Bcc' && (
                    <>
                      <span className="inline-flex h-5 items-center rounded-small bg-warn-bg px-1.5 text-meta font-medium text-warn-t">
                        Bcc
                      </span>
                      <span className="text-meta text-muted">Only in your record</span>
                    </>
                  )}
                </dd>
                {/* On a phone in one column at the right, a finger’s size on a 24 line. */}
                <dd className="flex shrink-0">
                  <button
                    type="button"
                    aria-label={label}
                    title={label}
                    onClick={() => onAsked({ row: rowOf(word) })}
                    className={
                      people.length
                        ? `${ICON_BUTTON} size-6 max-lg:-my-2.5`
                        : 'inline-flex h-6 items-center gap-1 rounded-control px-1.5 text-meta font-medium text-muted hover:bg-hover hover:text-ink max-lg:tap'
                    }
                  >
                    {people.length ? (
                      <EditIcon size={14} aria-hidden="true" />
                    ) : (
                      <>
                        <NewIcon size={12} aria-hidden="true" />
                        Add
                      </>
                    )}
                  </button>
                </dd>
              </div>
            )
          })}
        </dl>
      )}
      <Saving shown={value.saving} />
      {value.notSaved && (
        <div className="mt-1 pl-9.5 max-lg:pl-0">
          <NotSaved
            id={`not-saved-${m.id}`}
            label="People"
            {...inWords(value, (v) => v.parties.map(formPartyName).join(', '))!}
          />
        </div>
      )}
      {asked && (
        <PeopleWindow
          m={m}
          start={value.start}
          row={asked.row}
          onSet={value.save}
          onClose={() => onAsked(null)}
        />
      )}
    </>
  )
}

function PeopleWindow({
  m,
  start,
  row,
  onSet,
  onClose,
}: {
  m: CommunicationResponse
  start: Who
  row: PeopleAsked['row']
  onSet: (next: Who) => void
  onClose: () => void
}) {
  const [who, setWho] = useState(start)
  const [typed, setTyped] = useState<Partial<Record<PartyRow, string>>>({})
  // Set was pressed with them as they are: what is wrong is said until one of them changes.
  const [refused, setRefused] = useState(false)
  const rows = useRef<HTMLDivElement>(null)
  const people = usePeople().data
  const organisations = useOrganisations().data
  const known = { people: people ?? [], organisations: organisations ?? [] }
  const { direction, meAs } = who
  const { parties, unknown } = settleTyped(typed, who.parties, known)
  const problem = unknown
    ? unreadWords(unknown)
    : parties.length === 0
      ? 'Say who it was with.'
      : (partyProblem({
          direction,
          channel: m.channel,
          parties,
          meAs: sentMeAs({ direction, channel: m.channel, meAs }),
        })?.message ?? null)
  const turned = (next: Direction) => {
    // Turned back to what it was, those who were on it stand as they did: nobody is made the
    // sender of one that named none.
    const parties =
      next === start.direction
        ? asTheyStood(who.parties, start.parties, next, m.channel)
        : reRole(who.parties, next, m.channel)
    setWho({ ...who, direction: next, parties })
    setTyped((was) => reRow(was, next, m.channel))
  }
  const set = () => {
    if (problem === null) return onSet({ ...who, parties })
    // Drawn before the caret moves, so the box is announced with what is wrong with it.
    flushSync(() => setRefused(true))
    if (rows.current) goToField({ label: 'People', at: rows.current })
    return Promise.reject(new Error(problem))
  }
  return (
    <SetWindow
      title="People"
      // Under the message's head, not under the button of one row.
      trigger={<span aria-hidden="true" className="block h-0" />}
      {...(row ? { first: `[data-party-row="${row}"] input` } : {})}
      onSet={set}
      onClose={onClose}
      className="w-96"
    >
      {m.channel !== 'in_person' && (
        <span className="self-start">
          <Segmented
            label="Direction"
            picks
            current={direction}
            onPick={(id) => turned(id as Direction)}
            segments={DIRECTIONS.map((id) => ({ id, label: messageWay(m.channel, id) }))}
          />
        </span>
      )}
      <div ref={rows}>
        <PartyRows
          direction={direction}
          channel={m.channel}
          parties={who.parties}
          onChange={(next) => {
            setRefused(false)
            setWho((was) => ({ ...was, parties: next }))
          }}
          typed={typed}
          onType={(at, words) => {
            setRefused(false)
            setTyped((was) => ({ ...was, [at]: words }))
          }}
          meAs={meAs}
          onMeAs={(next) => setWho((was) => ({ ...was, meAs: next }))}
          problem={refused ? problem : null}
          problemAt={unknown?.row ?? null}
          {...(row === 'cc' || row === 'bcc' ? { also: row } : {})}
        />
      </div>
    </SetWindow>
  )
}
