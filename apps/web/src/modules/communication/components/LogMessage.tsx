import {
  CHANNELS,
  communicationId,
  idFrom,
  otherPartyOf,
  partyKey,
  partyProblem,
  replyParties,
  spoken,
  type Channel,
  type CommunicationResponse,
  type Direction,
  type MeAs,
  type ProjectId,
  type Turn,
} from '@ctws/contracts'
import { turnDay, messageName, untitledMessage } from '@ctws/core'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { FormNotices } from '../../../platform/forms/FormNotices'
import type { FormSpec } from '../../../platform/forms/kept'
import { useWrongFields } from '../../../platform/forms/useWrongFields'
import { WrongFields } from '../../../platform/forms/WrongFields'
import { orGone } from '../../../platform/forms/saves'
import { useFormGuard, useFormSave, useOpenedForm } from '../../../platform/forms/useKeptForm'
import { OFFLINE_WHY, useSaveGate } from '../../../platform/http/online'
import { keyLabel } from '../../../platform/keyboard/keys'
import { useComposing } from '../../../platform/keyboard/composition'
import {
  fromDayTimeInput,
  shortDay,
  toDayTimeInput,
  weekdayDay,
} from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { BUTTON, GATED, ICON_BUTTON, KEY_ON_INK } from '../../../platform/ui/buttonStyles'
import { DetailPane } from '../../../platform/ui/DetailPane'
import { area, boxed, field, label } from '../../../platform/ui/formStyles'
import {
  AddToThreadIcon,
  CloseIcon,
  DoneIcon,
  KIND_ICON,
  WebAddressIcon,
  NewIcon,
  ReplyIcon,
  SentIcon,
} from '../../../platform/ui/icons'
import { PhoneFormBar } from '../../../platform/ui/PhoneFormBar'
import { Segmented } from '../../../platform/ui/Segmented'
import { useUndo } from '../../../platform/ui/undo'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { DayField, DayPickButton, TimeField } from '../../../shell/dates'
import { ProjectPicker, useEveryProject } from '../../../shell/projects'
import { MarkdownField } from '../../../shell/links'
import { NOT_AN_ADDRESS, typedUrl } from '../../../shell/webLinks'
import { useOrganisations } from '../../organisations'
import { touchKey, usePeople } from '../../people'
import { LAYER } from '../../../platform/ui/layers'
import { usePhone } from '../../../platform/ui/phone'
import {
  communicationKeys,
  logMessage,
  logReply,
  patchMessage,
  readMessage,
  suggestionQuery,
} from '../api'
import {
  changedFields,
  changesRoles,
  sentMeAs,
  sentTurn,
  toFields,
  type Draft,
} from '../logic/draft'
import { CHANNEL_NAME, ROLE_NAME } from '../logic/filters'
import { COMMUNICATION_ID } from '../logic/id'
import {
  formPartyName,
  fromNamed,
  reRole,
  reRow,
  settleTyped,
  type FormParty,
  type PartyRow,
} from '../logic/parties'
import { titleOf } from '../logic/threads'
import { GROUPED, PartyRows } from './PartyRows'

/** Each channel's name, on its button's hover and to a screen reader. */
export const CHANNEL_WORDS: Record<Channel, string> = {
  email: 'Email',
  call: 'Call',
  message: 'Message',
  in_person: 'In person',
  other: 'Other',
}

/** What the form writes: a new message, a reply in a thread, or an edit of one. */
export type LogWhat =
  | { kind: 'new'; parties: FormParty[]; projectId: ProjectId | null; subject: string }
  | { kind: 'reply'; to: CommunicationResponse; threadTitle: string }
  | { kind: 'edit'; message: CommunicationResponse }

type Owed = Exclude<Turn, 'nobody'>
const owes = (turn: Turn | null): turn is Owed => turn === 'them' || turn === 'me'

/** A turn's switch, and the words before its day. */
function turnWords(turn: Owed, channel: Channel): { name: string; day: string } {
  if (turn === 'them')
    return {
      name:
        channel === 'call'
          ? 'Waiting for them to call'
          : channel === 'in_person'
            ? 'Waiting to hear from them'
            : 'Waiting for a reply',
      day: 'Follow up on',
    }
  if (channel === 'call') return { name: 'I must call back', day: 'Call back on' }
  if (channel === 'in_person')
    return { name: 'I must get back to them', day: 'Get back to them by' }
  return { name: 'I must answer', day: 'Answer by' }
}

const flip = (d: Direction): Direction => (d === 'sent' ? 'received' : 'sent')

function draftOf(what: LogWhat, now: string, zone: string): Draft {
  const meAs: MeAs = 'to'
  const blank = {
    meAs,
    when: now,
    body: '',
    typed: {},
    attachments: [],
    link: null,
    turn: null,
    followUpOn: null,
    thread: null,
    notNow: null,
  }
  switch (what.kind) {
    case 'new':
      return {
        ...blank,
        direction: 'sent',
        channel: 'email',
        parties: reRole(what.parties, 'sent', 'email'),
        subject: what.subject,
        projectId: what.projectId,
      }
    case 'reply': {
      const m = what.to
      // What I owe is mine to send, a call of my own included.
      const direction =
        m.turn === 'me' ? 'sent' : m.turn === 'them' ? 'received' : flip(m.direction)
      return {
        ...blank,
        direction,
        channel: m.channel,
        parties: replyParties(
          { direction: m.direction, parties: m.parties.map(fromNamed) },
          { direction, channel: m.channel },
        ),
        subject: m.subject ? `Re: ${m.subject.replace(/^Re: /i, '')}` : '',
        projectId: m.projectId,
      }
    }
    case 'edit': {
      const m = what.message
      return {
        ...blank,
        direction: m.direction,
        channel: m.channel,
        parties: m.parties.map(fromNamed),
        meAs: m.meAs ?? 'to',
        subject: m.subject ?? '',
        when: toDayTimeInput(m.occurredAt, zone),
        body: m.body ?? '',
        attachments: m.attachments,
        projectId: m.projectId,
        turn: m.turn,
        followUpOn: m.followUpOn,
      }
    }
  }
}

/** The contract's words for what is wrong with the parties, as a sentence. */
const sentence = (s: string) => `${s[0]!.toUpperCase()}${s.slice(1)}.`

/**
 * Log a message, beside the page it is logged from. Ctrl Enter logs it from any field. The same
 * form logs the reply to a waiting one, with whom fixed, and edits one.
 */
export function LogMessage({
  what,
  onClose,
  onDone,
  onMade,
}: {
  what: LogWhat
  onClose: () => void
  /** As one is made, though the form is gone by then. */
  onMade?: (id: string) => void
  onDone: (saved: CommunicationResponse) => void
}) {
  const ids = useId()
  const say = useUndo()
  const navigate = useNavigate()
  const zone = useTimeZone()
  const today = useAccountToday()
  const at = useNow()
  const now = toDayTimeInput(at.toISOString(), zone)
  const composing = useComposing()
  const spec = messageSpec(ids, today, useEveryProject().data ?? [])
  const form = useOpenedForm(keptKey(what), draftOf(what, now, zone), { spec })
  const [d, setDraft] = useState(form.values)
  const set = (patch: Partial<Draft>) => setDraft((was) => ({ ...was, ...patch }))
  const people = usePeople().data
  const organisations = useOrganisations().data
  const known = { people: people ?? [], organisations: organisations ?? [] }
  const [badLink, setBadLink] = useState(false)
  // Asked to go as it was: what is wrong with who it was with is said from then on.
  const [nobody, setNobody] = useState(false)
  /** The draft with the link being typed added to it, or null when it is no address. */
  const withLink = (d: Draft): Draft | null => {
    if (!d.link?.trim()) return { ...d, link: null }
    const url = typedUrl(d.link)
    if (!url) return null
    return {
      ...d,
      link: null,
      attachments: d.attachments.includes(url) ? d.attachments : [...d.attachments, url],
    }
  }
  const keepLink = () => {
    const next = withLink(d)
    setBadLink(!next)
    if (next) setDraft(next)
  }
  const dropLink = () => {
    setBadLink(false)
    set({ link: null })
  }
  // Offline it can still be written; only its last press is greyed, and says why.
  const gate = useSaveGate()

  const saving = useFormSave<Draft, CommunicationResponse>(form, {
    values: d,
    set,
    spec,
    name: what.kind === 'edit' ? messageName(what.message) : 'the new message',
    back: {
      draw: (close) => (
        <LogMessage what={what} onClose={close} onDone={close} {...(onMade ? { onMade } : {})} />
      ),
    },
    ...(what.kind === 'edit' && {
      read: async () => {
        const message = await orGone(readMessage(what.message.id))
        return message && draftOf({ kind: 'edit', message }, now, zone)
      },
    }),
    write: async ({ values, opened, make }) => {
      const occurredAt = (when: string) => fromDayTimeInput(when, zone)
      if (what.kind === 'edit') {
        const changes = changedFields(values, opened, occurredAt)
        if (Object.keys(changes).length === 0) return what.message
        return patchMessage(what.message.id, changes)
      }
      // Left at now, the server's now is sent: the box holds minutes, and a message logged now
      // must sort after what happened earlier in the same minute.
      const at = values.when === opened.when ? null : occurredAt(values.when)
      const body = { ...toFields(values), ...(at ? { occurredAt: at } : {}) }
      const into = values.thread ? { threadId: values.thread.id } : {}
      const logged = await make(
        'message',
        (made) => {
          const id = idFrom(communicationId, made)
          return what.kind === 'reply'
            ? logReply(what.to.id, { id, ...body })
            : logMessage({ id, ...body, ...into })
        },
        (there) => {
          const { followUpOn, ...rest } = body
          const waits = followUpOn ? { followUpOn } : {}
          return patchMessage(there.id, { ...rest, ...waits, ...into })
        },
      )
      onMade?.(logged.id)
      return logged
    },
    meta: {
      changes: ['communication', 'person', 'organisation', 'project'],
      // Who is due a word is read again with it: whoever it was with leaves Today's list as it closes.
      awaits: [communicationKeys.all, touchKey],
    },
    saved: (saved) => {
      if (what.kind !== 'edit')
        say.tell('Message logged', {
          label: 'Open',
          onPress: () => navigate(`/${COMMUNICATION_ID}/${saved.id}`),
        })
      onDone(saved)
    },
  })
  const guard = useFormGuard(saving)
  /** Esc and the ×: closed without asking, what was typed kept. */
  const close = () => guard.release(onClose)
  /** Cancel: asks first when something was typed, and lets it go. */
  const cancel = () =>
    guard.leave(() => {
      saving.forget()
      onClose()
    })

  // An edit that leaves who it was with alone is not asked for roles: one recorded before there
  // were any has none.
  const problemOf = (d: Draft) =>
    what.kind === 'edit' && !changesRoles(d, saving.opened)
      ? null
      : d.parties.length === 0
        ? d.channel === 'email' && d.direction === 'received'
          ? 'Say who it was from.'
          : d.channel === 'email'
            ? 'Say who it was to.'
            : 'Say who it was with.'
        : (() => {
            const p = partyProblem({ ...d, meAs: sentMeAs(d) })
            return p ? sentence(p.message) : null
          })()
  const { parties: settled, unknown } = settleTyped(d.typed, d.parties, known)
  const problem = unknown
    ? `Pick “${unknown.words}” from the list${
        unknown.row === 'with' ? '' : ', type a whole address'
      }, or clear it.`
    : problemOf({ ...d, parties: settled })
  // Words still in a box when it is sent are read as Enter there would: who and what was meant is
  // on the message, or the form says which words it could not read and sends nothing.
  // The row it is about; the first when it is about them all.
  const badRow =
    unknown?.row ?? (d.channel !== 'email' ? 'with' : d.direction === 'sent' ? 'to' : 'from')
  const formBox = useRef<HTMLFormElement>(null)
  const { said: unsent, refuse } = useWrongFields(formBox, [
    ...(problem
      ? [{ label: badRow === 'with' ? 'With' : ROLE_NAME[badRow], at: `${ids}-parties` }]
      : []),
    ...(withLink(d) ? [] : [{ label: 'Link', at: `${ids}-attached` }]),
  ])
  const send = () => {
    if (saving.busy || !gate.online) return
    const whole = withLink(d)
    setBadLink(!whole)
    setNobody(problem !== null)
    if (refuse() || !whole) return
    const next = { ...whole, parties: settled, typed: {} }
    setDraft(next)
    saving.send(next)
  }

  const title = what.kind === 'edit' ? 'Edit message' : 'Log a message'
  const phone = usePhone()
  const suggestion = useSuggestion(
    what.kind === 'new' && !d.thread && d.notNow !== d.subject.trim() ? d : null,
  )
  const dayOf = (turn: Owed, channel: Channel) => turnDay(turn, channel, at, zone)
  const setWay = (patch: { direction?: Direction; channel?: Channel }) => {
    const direction = patch.direction ?? d.direction
    const channel = patch.channel ?? d.channel
    // A day nobody chose goes with the channel: a call back is later than an answer.
    const { turn } = d
    const given = owes(turn) && d.followUpOn === dayOf(turn, d.channel)
    set({
      ...patch,
      ...(given && { followUpOn: dayOf(turn, channel) }),
      parties: reRole(d.parties, direction, channel),
      typed: reRow(d.typed, direction, channel),
    })
  }
  const turn = sentTurn(d)
  const turns: Owed[] = spoken(d.channel)
    ? ['me', 'them']
    : [d.direction === 'sent' ? 'them' : 'me']
  /** One at a time: to say it is mine takes back that it is theirs. */
  const setTurn = (next: Owed, on: boolean) => {
    const was = saving.opened
    if (on)
      return set({
        turn: next,
        followUpOn: next === was.turn ? was.followUpOn : dayOf(next, d.channel),
      })
    // One received is mine to answer unless it is said that it is not.
    set({ turn: owes(was.turn) && d.direction === 'received' ? 'nobody' : null, followUpOn: null })
  }

  const subject = (look: string) => (
    <input
      id={`${ids}-subject`}
      value={d.subject}
      placeholder={
        d.channel === 'email'
          ? ''
          : untitledMessage(d.channel, otherPartyOf(d.direction, d.parties).party)
      }
      autoFocus={what.kind !== 'new' || d.parties.length > 0}
      onChange={(e) => set({ subject: e.target.value })}
      className={look}
    />
  )
  const offer = suggestion && (
    <div className="mt-1 flex items-center gap-2 rounded-control bg-meeting-bg px-3 py-2 text-ui text-ink">
      <AddToThreadIcon size={14} aria-hidden="true" className="shrink-0 text-meeting" />
      <span className="min-w-0 flex-1">
        Add to «{suggestion.title}»? Same subject, with {suggestion.with}.
      </span>
      <button
        type="button"
        onClick={() => set({ thread: { id: suggestion.id, title: suggestion.title } })}
        className={BUTTON.small}
      >
        Add
      </button>
      <button
        type="button"
        onClick={() => set({ notNow: d.subject.trim() })}
        className={BUTTON.small}
      >
        Not now
      </button>
    </div>
  )
  const project = (
    <span id={`${ids}-project`} className="contents">
      <ProjectPicker
        value={d.projectId}
        onPick={(projectId) => set({ projectId })}
        none="No project"
      />
    </span>
  )
  // In a phone's card the day's own box stands down: the row is the field.
  const when = (look: string) => (
    <div
      id={`${ids}-when`}
      className={`flex min-w-0 flex-1 flex-wrap items-center gap-1.5 ${
        look === BARE
          ? '[&_[data-field]]:border-transparent [&_[data-field]]:bg-transparent [&_[data-field]]:px-0'
          : ''
      }`}
    >
      <DayField
        label="When, day"
        value={d.when.slice(0, 10)}
        today={today}
        clearable={false}
        className="min-w-0 flex-1"
        onChange={(day) => day && set({ when: `${day}T${d.when.slice(11, 16)}` })}
      />
      <TimeField
        label="When, time"
        value={d.when.slice(11, 16)}
        onChange={(time) => time && set({ when: `${d.when.slice(0, 10)}T${time}` })}
        className={
          look === BARE
            ? 'w-24 shrink-0 bg-transparent text-ui text-ink'
            : `${look} w-22 shrink-0 max-lg:w-28`
        }
      />
    </div>
  )
  const said = (look: string) => (
    // A few lines, the editor's formatting and `@`.
    <MarkdownField
      value={d.body}
      onChange={(body) => set({ body })}
      label="What was said"
      lineTasks={{ projectId: d.projectId }}
      boxed={!phone}
      className={look}
      fallback={{ id: `${ids}-body`, rows: 4, className: look }}
    />
  )
  const attached = (
    <div id={`${ids}-attached`} className="flex flex-wrap items-center gap-1.5">
      {d.attachments.map((url) => (
        <span
          key={url}
          className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-control border border-line pr-1 pl-2 text-meta text-ink"
        >
          <WebAddressIcon size={12} aria-hidden="true" />
          <span className="truncate">{url.replace(/^https?:\/\//i, '')}</span>
          <button
            type="button"
            aria-label={`Remove ${url}`}
            onClick={() => set({ attachments: d.attachments.filter((a) => a !== url) })}
            className="inline-grid size-5 place-items-center rounded-small text-muted hover:bg-hover hover:text-ink"
          >
            <CloseIcon size={12} aria-hidden="true" />
          </button>
        </span>
      ))}
      {d.link === null ? (
        <button type="button" onClick={() => set({ link: '' })} className={BUTTON.inline}>
          <span className="inline-flex items-center gap-1.5">
            <NewIcon size={14} aria-hidden="true" />
            Add a link
          </span>
        </button>
      ) : (
        <input
          aria-label="Link"
          autoFocus={d.link === ''}
          value={d.link}
          inputMode="url"
          aria-invalid={badLink || undefined}
          aria-describedby={badLink ? `${ids}-link-why` : undefined}
          placeholder="Paste a link, then Enter"
          onChange={(e) => {
            setBadLink(false)
            set({ link: e.target.value })
          }}
          onKeyDown={(e) => {
            if (composing.composingNow(e)) return
            if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              keepLink()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              dropLink()
            }
          }}
          onBlur={keepLink}
          className={`${boxed} min-w-48 flex-1`}
        />
      )}
      {badLink && (
        <p id={`${ids}-link-why`} role="alert" className="basis-full text-meta text-stop-t">
          {NOT_AN_ADDRESS}
        </p>
      )}
    </div>
  )
  const turnSwitch = (which: Owed) => (
    <input
      id={which === turns[0] ? `${ids}-wait` : undefined}
      type="checkbox"
      role="switch"
      aria-label={turnWords(which, d.channel).name}
      checked={turn === which}
      onChange={(e) => setTurn(which, e.target.checked)}
      className="relative mt-0.5 h-4.5 w-8 shrink-0 cursor-pointer appearance-none rounded-full bg-line-strong transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-3.5 before:rounded-full before:bg-panel before:transition-transform checked:bg-ink checked:before:translate-x-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-communication"
    />
  )
  const turnOn = (which: Owed) => {
    if (turn !== which || !d.followUpOn) return null
    const { day } = turnWords(which, d.channel)
    return (
      <>
        {day} {weekdayDay(d.followUpOn, today)}
        <DayPickButton
          label={day}
          text="Change"
          today={today}
          from={today}
          onPick={(followUpOn) => set({ followUpOn })}
        />
      </>
    )
  }

  return (
    <Frame phone={phone} label={title} onClose={close}>
      <form
        ref={formBox}
        noValidate
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
        onKeyDown={(e) => {
          // With Shift it makes a line of what was said a task.
          if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.shiftKey) return
          if (composing.composingNow(e)) return
          e.preventDefault()
          send()
        }}
        className="flex min-h-full flex-col gap-4"
      >
        <div data-form-head className="flex items-center gap-2">
          <span className="inline-grid size-6 place-items-center rounded-control bg-communication-bg text-communication-t">
            <KIND_ICON.communication size={14} aria-hidden="true" />
          </span>
          <h2 className="flex-1 text-ui font-medium text-ink">{title}</h2>
          <button type="button" onClick={close} aria-label="Close" className={ICON_BUTTON}>
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>
        <FormNotices form={{ elsewhere: saving.elsewhere, error: null }} guard={guard} />

        {phone && (
          <PhoneFormBar
            title={title}
            submit={what.kind === 'edit' ? 'Save' : 'Log'}
            disabled={saving.busy}
            why={gate.online ? undefined : OFFLINE_WHY}
            onCancel={cancel}
          />
        )}
        <WrongFields fields={unsent} not={what.kind === 'edit' ? 'saved' : 'logged'} />
        {what.kind === 'reply' && (
          <span className="inline-flex h-6 items-center gap-1.5 self-start rounded-control bg-communication-bg px-2 text-meta font-medium text-communication-t">
            <ReplyIcon size={12} aria-hidden="true" />
            Reply in {what.threadTitle}
          </span>
        )}
        {d.thread && (
          <span className="inline-flex h-6 items-center gap-1.5 self-start rounded-control bg-communication-bg pr-1 pl-2 text-meta font-medium text-communication-t">
            In {d.thread.title}
            <button
              type="button"
              aria-label={`Not in ${d.thread.title}`}
              onClick={() => set({ thread: null, notNow: d.subject.trim() })}
              className="inline-grid size-4.5 place-items-center rounded-small hover:bg-hover"
            >
              <CloseIcon size={12} aria-hidden="true" />
            </button>
          </span>
        )}

        <div id={`${ids}-with`} className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Direction"
            picks
            current={d.direction}
            onPick={(id) => setWay({ direction: id as Direction })}
            segments={[
              { id: 'sent', label: 'Sent' },
              { id: 'received', label: 'Received' },
            ]}
          />
          <Segmented
            label="Channel"
            picks
            current={d.channel}
            onPick={(id) => setWay({ channel: id as Channel })}
            segments={CHANNELS.filter((c) => c !== 'other' || d.channel === 'other').map((c) => ({
              id: c,
              label: CHANNEL_NAME[c],
            }))}
          />
        </div>

        <div id={`${ids}-parties`}>
          <PartyRows
            caret={what.kind === 'new' && d.parties.length === 0}
            direction={d.direction}
            channel={d.channel}
            parties={d.parties}
            onChange={(parties) => {
              setNobody(false)
              set({ parties })
            }}
            typed={d.typed}
            onType={(row: PartyRow, words) => {
              setNobody(false)
              setDraft((was) => ({ ...was, typed: retyped(was.typed, row, words) }))
            }}
            meAs={d.meAs}
            onMeAs={(meAs) => set({ meAs })}
            problem={nobody ? problem : null}
            problemAt={unknown?.row ?? null}
            grouped={phone}
          />
        </div>

        {phone ? (
          <>
            <div className={GROUPED.box}>
              <div data-field className={GROUPED.row}>
                <label htmlFor={`${ids}-subject`} className={GROUPED.label}>
                  Subject
                </label>
                {subject(`${BARE} min-h-11`)}
              </div>
            </div>
            {offer}
            <div className={GROUPED.box}>
              <div data-field className={`${GROUPED.row} flex-col items-stretch gap-1 py-3`}>
                <label htmlFor={`${ids}-body`} className="text-ui text-muted">
                  What was said
                </label>
                {said(`${BARE} min-h-24 max-h-[calc(12*1.5rem)] overflow-x-hidden overflow-y-auto`)}
              </div>
              <div className={GROUPED.row}>
                <span className={GROUPED.label}>Attached</span>
                {attached}
              </div>
            </div>
            <div className={GROUPED.box}>
              <div className={GROUPED.row}>
                <span className={GROUPED.label}>Project</span>
                {project}
              </div>
              <div className={GROUPED.row}>
                <span className={GROUPED.label}>When</span>
                {when(BARE)}
              </div>
              {turns.map((which, i) => (
                <div key={which} className={`${GROUPED.row} flex-wrap`}>
                  <span className={GROUPED.label}>{i === 0 && 'Next'}</span>
                  <span className="min-w-0 flex-1 text-ui text-ink">
                    {turnWords(which, d.channel).name}
                  </span>
                  {turnSwitch(which)}
                  {turnOn(which) && (
                    <span className="flex basis-full items-center gap-2 pb-1 pl-19 text-meta text-muted">
                      {turnOn(which)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${ids}-subject`} className={label}>
                Subject
              </label>
              {subject(field)}
              {offer}
            </div>
            <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-3">
              <Field label="Project">
                <div className={`${boxed} flex items-center px-2`}>{project}</div>
              </Field>
              <div className="flex min-w-0 flex-col gap-1">
                <span className={label}>When</span>
                {when(boxed)}
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${ids}-body`} className={label}>
                What was said
              </label>
              {/* Four lines to start, `area`'s height; it grows to twelve, then scrolls. */}
              {said(`${area} max-h-[calc(12*1.5rem+0.75rem)] overflow-y-auto`)}
            </div>
            <Field label="Attached">{attached}</Field>
            <div className="flex flex-col rounded-container bg-communication-bg px-3.5">
              {turns.map((which) => (
                <div
                  key={which}
                  className="flex items-start gap-3 border-t border-line py-3 first:border-t-0"
                >
                  {turnSwitch(which)}
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-ui font-medium text-communication-t">
                      {turnWords(which, d.channel).name}
                    </span>
                    <span className="flex items-center gap-2 text-meta text-muted">
                      {turnOn(which) ??
                        (which === 'them'
                          ? 'You see it in Today if nothing comes back'
                          : 'You see it in Today on the day')}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </>
        )}

        {saving.error && (
          <p role="alert" className="text-ui text-stop-t">
            {saving.again
              ? `Couldn’t ${what.kind === 'edit' ? 'save' : 'log'} it. What you typed is still here.`
              : saving.error}
          </p>
        )}

        <div className="mt-auto flex items-center justify-end gap-2 border-t border-line pt-3 max-lg:hidden">
          <button type="button" onClick={cancel} className={BUTTON.secondary}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving.busy}
            {...gate.props}
            className={`${BUTTON.primary} ${GATED}`}
          >
            {what.kind === 'edit' ? (
              <DoneIcon size={16} aria-hidden="true" />
            ) : (
              <SentIcon size={16} aria-hidden="true" />
            )}
            {what.kind === 'edit' ? 'Save' : 'Log message'}
            <kbd className={KEY_ON_INK}>{keyLabel('Ctrl Enter')}</kbd>
          </button>
        </div>
      </form>
    </Frame>
  )
}

/** A row's words, and no row at all once they are gone, so an emptied box is nothing typed. */
const retyped = (typed: Draft['typed'], row: PartyRow, words: string): Draft['typed'] => {
  const { [row]: _, ...rest } = typed
  return words === '' ? rest : { ...rest, [row]: words }
}

/** A field with no frame of its own: its row in a card is the box. */
const BARE = 'min-w-0 flex-1 bg-transparent text-ui text-ink placeholder:text-muted'

/**
 * Beside the page on a desk, but over Today, whose list stays where it was; on a phone, the whole screen under its Cancel and Log bar, the tab bar
 * and the page's own bars standing down.
 */
function Frame({
  phone,
  label: name,
  onClose,
  children,
}: {
  phone: boolean
  label: string
  onClose: () => void
  children: ReactNode
}) {
  if (!phone)
    return (
      <DetailPane label={name} onClose={onClose}>
        {children}
      </DetailPane>
    )
  return (
    <div
      role="dialog"
      aria-label={name}
      className={`fixed inset-0 ${LAYER.pane} overflow-y-auto bg-ground px-4 pt-[calc(4.5rem+env(safe-area-inset-top))] pb-[calc(1.5rem+env(safe-area-inset-bottom))]`}
    >
      {children}
    </div>
  )
}

function Field({ label: name, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className={label}>{name}</span>
      {children}
    </div>
  )
}

/** A message's form field by field. Who it was with, and how, are right or wrong together. */
const messageSpec = (
  ids: string,
  today: string,
  projects: readonly { id: ProjectId; name: string }[],
): FormSpec<Draft> => ({
  same: { link: (a, b) => (a || null) === (b || null) },
  fields: [
    {
      label: 'With',
      keys: ['direction', 'channel', 'parties', 'meAs', 'typed'],
      says: (d) =>
        [
          `${d.direction === 'sent' ? 'Sent' : 'Received'}, ${CHANNEL_NAME[d.channel]}`,
          ...d.parties.map(formPartyName),
        ].join('\n'),
      at: `${ids}-with`,
    },
    { label: 'Subject', keys: ['subject'], says: (d) => d.subject, at: `${ids}-subject` },
    {
      label: 'When',
      keys: ['when'],
      says: ({ when }) => `${shortDay(when.slice(0, 10), today)} ${when.slice(11)}`,
      at: `${ids}-when`,
    },
    { label: 'What was said', keys: ['body'], says: (d) => d.body, at: `${ids}-body` },
    {
      label: 'Attached',
      keys: ['attachments', 'link'],
      says: (d) => d.attachments.join('\n'),
      at: `${ids}-attached`,
    },
    {
      label: 'Project',
      keys: ['projectId'],
      says: (d) => projects.find((p) => p.id === d.projectId)?.name ?? '',
      at: `${ids}-project`,
    },
    {
      label: 'Next',
      keys: ['turn', 'followUpOn'],
      says: (d) =>
        owes(d.turn) && d.followUpOn
          ? `${turnWords(d.turn, d.channel).day} ${weekdayDay(d.followUpOn, today)}`
          : 'Nothing',
      at: `${ids}-wait`,
    },
    { label: 'Thread', keys: ['thread', 'notNow'], says: () => '', at: `${ids}-subject` },
  ],
})

/** Which form it is, for what Esc kept: a new one by where it was opened, else its message's. */
const keptKey = (what: LogWhat) =>
  what.kind === 'new'
    ? `message:new:${what.projectId ?? ''}:${what.parties.map((p) => partyKey(p)).join(',')}${what.subject && `:${what.subject}`}`
    : `message:${what.kind}:${what.kind === 'reply' ? what.to.id : what.message.id}`

/**
 * "Add to «Onsite dates»? Same subject, with Lena Fischer.": the latest thread with one of these
 * parties whose title is this subject, asked once the subject has settled.
 */
function useSuggestion(d: Draft | null) {
  const subject = d?.subject.trim() ?? ''
  const [settled, setSettled] = useState(subject)
  useEffect(() => {
    const t = setTimeout(() => setSettled(subject), 400)
    return () => clearTimeout(t)
  }, [subject])
  const keys = (d?.parties ?? []).filter((p) => p.role !== 'bcc').map((p) => partyKey(p))
  const found = useQuery({
    ...suggestionQuery(settled, keys),
    enabled: d !== null && settled !== '' && settled === subject && keys.length > 0,
  }).data
  if (!d || !found || settled !== subject) return null
  const party = found.otherParty.party
  const name = party ? (party.type === 'address' ? party.address : party.name) : null
  return { id: found.id, title: titleOf(found, party), with: name ?? 'them' }
}
