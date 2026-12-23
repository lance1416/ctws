import {
  CHANNELS,
  FOLLOW_UP_DAYS,
  partyKey,
  partyProblem,
  replyParties,
  type Channel,
  type CommunicationResponse,
  type Direction,
  type MeAs,
  type ProjectId,
} from '@ctws/contracts'
import { addDays } from '@ctws/core/day'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useMatch } from 'react-router-dom'
import { forgetDraft, keepDraft, keptDraft } from '../../../platform/ui/drafts'
import { ApiError } from '../../../platform/http/api'
import { OFFLINE_WHY, useSaveGate } from '../../../platform/http/online'
import { refusalText } from '../../../platform/http/retry'
import { keyLabel } from '../../../platform/keyboard/keys'
import { useComposing } from '../../../platform/keyboard/composition'
import { fromDayTimeInput, toDayTimeInput, weekdayDay } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { BUTTON, GATED, ICON_BUTTON, KEY_ON_INK } from '../../../platform/ui/buttonStyles'
import { DetailPane } from '../../../platform/ui/DetailPane'
import { area, boxed, field, label } from '../../../platform/ui/formStyles'
import {
  AddToThreadIcon,
  CloseIcon,
  DoneIcon,
  KIND_ICON,
  LinkIcon,
  NewIcon,
  ReplyIcon,
  SentIcon,
} from '../../../platform/ui/icons'
import { PhoneFormBar } from '../../../platform/ui/PhoneFormBar'
import { Segmented } from '../../../platform/ui/Segmented'
import { UnsavedAsk } from '../../../platform/ui/UnsavedAsk'
import { useUnsavedGuard } from '../../../platform/ui/unsavedGuard'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { DayField, DayPickButton } from '../../../shell/dates'
import { ProjectPicker } from '../../../shell/projects'
import { MarkdownField } from '../../../shell/links'
import { touchKey } from '../../people'
import { LAYER } from '../../../platform/ui/layers'
import { usePhone } from '../../../platform/ui/phone'
import { communicationKeys, logMessage, logReply, patchMessage, suggestionQuery } from '../api'
import { changedFields, changesRoles, rebase, sentMeAs, toFields, type Draft } from '../logic/draft'
import { CHANNEL_NAME } from '../logic/filters'
import { formPartyName, fromNamed, reRole, type FormParty } from '../logic/parties'
import { titleOf, untitled } from '../logic/threads'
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
  | { kind: 'new'; parties: FormParty[]; projectId: ProjectId | null }
  | { kind: 'reply'; to: CommunicationResponse; threadTitle: string }
  | { kind: 'edit'; message: CommunicationResponse }

/** Whether the server said no: any other failure leaves open whether it was saved. */
const isRefused = (e: unknown) => e instanceof ApiError && e.status < 500

/** What Esc keeps: what was typed, and what the form held before, so an edit knows its changes. */
type Kept = {
  draft: Draft
  opened: Draft
  /** Sent, with no answer yet: the server may have it. */
  sent?: true
}

const flip = (d: Direction): Direction => (d === 'sent' ? 'received' : 'sent')

function draftOf(what: LogWhat, now: string, zone: string): Draft {
  const meAs: MeAs = 'to'
  const blank = {
    meAs,
    when: now,
    body: '',
    attachments: [],
    awaiting: false,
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
        subject: '',
        projectId: what.projectId,
      }
    case 'reply': {
      const m = what.to
      const direction = flip(m.direction)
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
        awaiting: m.awaitingReply,
        followUpOn: m.followUpOn,
      }
    }
  }
}

/** The contract's words for what is wrong with the parties, as a sentence. */
const sentence = (s: string) => `${s[0]!.toUpperCase()}${s.slice(1)}.`

/** A link typed without its scheme is read as https, as a browser's address bar does. */
const asLink = (v: string) => (/^https?:\/\//i.test(v) ? v : `https://${v}`)

/**
 * Log a message, beside the page it is logged from. Ctrl Enter logs it from any field. The same
 * form logs the reply to a waiting one, with whom fixed, and edits one.
 */
export function LogMessage({
  what,
  onClose,
  onDone,
}: {
  what: LogWhat
  onClose: () => void
  onDone: (saved: CommunicationResponse) => void
}) {
  const ids = useId()
  const zone = useTimeZone()
  const today = useAccountToday()
  const now = toDayTimeInput(useNow().toISOString(), zone)
  const composing = useComposing()
  const [opened] = useState(() => draftOf(what, now, zone))
  // What Esc closed it on, for when the same form opens again.
  const kept = keptKey(what)
  const [was] = useState(() => keptDraft<Kept>(kept))
  // The page was left before the answer to this one came. An edit can be saved twice, a new
  // message would be logged twice.
  const [maybeLogged] = useState(what.kind !== 'edit' && was?.sent === true)
  const [d, setDraft] = useState(() => {
    if (!was?.draft) return opened
    return what.kind === 'edit' ? rebase(was.draft, was.opened, opened) : was.draft
  })
  const set = (patch: Partial<Draft>) => setDraft((was) => ({ ...was, ...patch }))
  const [link, setLink] = useState<string | null>(null)
  const [nobody, setNobody] = useState(false)
  // Offline it can still be written; only its last press is greyed, and says why.
  const gate = useSaveGate()

  const save = useMutation({
    mutationFn: async (draft: Draft) => {
      const occurredAt = (when: string) => fromDayTimeInput(when, zone)
      if (what.kind === 'edit') {
        const changes = changedFields(draft, opened, occurredAt)
        if (Object.keys(changes).length === 0) return what.message
        return patchMessage(what.message.id, changes)
      }
      // Left at now, the server's now is sent: the box holds minutes, and a message logged now
      // must sort after what happened earlier in the same minute.
      const at = draft.when === opened.when ? null : occurredAt(draft.when)
      const body = { ...toFields(draft), ...(at ? { occurredAt: at } : {}) }
      if (what.kind === 'reply') return logReply(what.to.id, body)
      return logMessage(draft.thread ? { ...body, threadId: draft.thread.id } : body)
    },
    meta: {
      changes: ['communication', 'person', 'organisation', 'project'],
      // Who is due a word is read again with it: whoever it was with leaves Today's list as it closes.
      awaits: [communicationKeys.all, touchKey],
      ownsError: true,
    },
    onMutate: (draft) => keepDraft(kept, { draft, opened, sent: true } satisfies Kept),
    onError: (e, draft) => {
      if (isRefused(e)) keepDraft(kept, { draft, opened } satisfies Kept)
    },
    onSuccess: (saved) => {
      forgetDraft(kept)
      onDone(saved)
    },
  })
  const unanswered = maybeLogged || save.isPending || (save.isError && !isRefused(save.error))

  const dirty = JSON.stringify(d) !== JSON.stringify(opened)
  const guard = useUnsavedGuard(dirty && !save.isPending)
  useEffect(() => {
    if (save.isSuccess) return
    const keep: Kept = { draft: d, opened, ...(unanswered ? { sent: true } : {}) }
    keepDraft(kept, dirty || unanswered ? keep : null)
  })
  /** Esc and the ×: closed without asking, what was typed kept. */
  const close = () => guard.release(onClose)
  /** Cancel: asks first when something was typed, and lets it go. */
  const cancel = () =>
    guard.leave(() => {
      forgetDraft(kept)
      onClose()
    })

  // An edit that leaves who it was with alone is not asked for roles: one recorded before there
  // were any has none.
  const problem =
    what.kind === 'edit' && !changesRoles(d, opened)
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
  const send = () => {
    if (save.isPending || !gate.online) return
    if (problem) {
      setNobody(true)
      return
    }
    save.mutate(d)
  }

  const title = what.kind === 'edit' ? 'Edit message' : 'Log a message'
  const phone = usePhone()
  const lead = d.parties.find((p) => p.type === 'person' && p.role !== 'bcc') ?? d.parties[0]
  const firstName = lead ? formPartyName(lead).split(/\s+/)[0]! : null
  const suggestion = useSuggestion(
    what.kind === 'new' && !d.thread && d.notNow !== d.subject.trim() ? d : null,
  )
  const setWay = (patch: { direction?: Direction; channel?: Channel }) => {
    const direction = patch.direction ?? d.direction
    const channel = patch.channel ?? d.channel
    set({ ...patch, parties: reRole(d.parties, direction, channel) })
  }
  const waits = d.direction === 'sent' && d.awaiting

  const subject = (look: string) => (
    <input
      id={`${ids}-subject`}
      value={d.subject}
      placeholder={d.channel === 'email' ? '' : untitled(d.channel, firstName)}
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
    <ProjectPicker
      value={d.projectId}
      onPick={(projectId) => set({ projectId })}
      none="No project"
    />
  )
  // In a phone's card the day's own box stands down: the row is the field.
  const when = (look: string) => (
    <div
      className={`flex min-w-0 flex-1 items-center gap-1.5 ${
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
      <input
        aria-label="When, time"
        type="time"
        value={d.when.slice(11, 16)}
        onChange={(e) =>
          e.target.value && set({ when: `${d.when.slice(0, 10)}T${e.target.value}` })
        }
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
      boxed={!phone}
      className={look}
      fallback={{ id: `${ids}-body`, rows: 4, className: look }}
    />
  )
  const attached = (
    <div className="flex flex-wrap items-center gap-1.5">
      {d.attachments.map((url) => (
        <span
          key={url}
          className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-control border border-line pr-1 pl-2 text-meta text-ink"
        >
          <LinkIcon size={12} aria-hidden="true" />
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
      {link === null ? (
        <button type="button" onClick={() => setLink('')} className={BUTTON.inline}>
          <span className="inline-flex items-center gap-1.5">
            <NewIcon size={14} aria-hidden="true" />
            Add a link
          </span>
        </button>
      ) : (
        <input
          aria-label="Link"
          autoFocus
          value={link}
          inputMode="url"
          placeholder="Paste a link, then Enter"
          onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => {
            if (composing.composingNow(e)) return
            if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              const v = link.trim()
              if (v && !d.attachments.includes(asLink(v)))
                set({ attachments: [...d.attachments, asLink(v)] })
              setLink(null)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              setLink(null)
            }
          }}
          onBlur={() => setLink(null)}
          className={`${boxed} min-w-48 flex-1`}
        />
      )}
    </div>
  )
  const waitSwitch = (
    <input
      type="checkbox"
      role="switch"
      aria-label="Waiting for a reply"
      checked={d.awaiting}
      onChange={(e) =>
        set({
          awaiting: e.target.checked,
          followUpOn: d.followUpOn ?? addDays(today, FOLLOW_UP_DAYS),
        })
      }
      className="relative mt-0.5 h-4.5 w-8 shrink-0 cursor-pointer appearance-none rounded-full bg-line-strong transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-3.5 before:rounded-full before:bg-panel before:transition-transform checked:bg-ink checked:before:translate-x-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-communication"
    />
  )
  const followUp = (
    <>
      Follow up on {weekdayDay(d.followUpOn ?? today, today)}
      <DayPickButton
        label="Follow up on"
        text="Change"
        today={today}
        from={today}
        onPick={(followUpOn) => set({ followUpOn })}
      />
    </>
  )

  return (
    <Frame phone={phone} label={title} onClose={close}>
      <form
        noValidate
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || composing.composingNow(e)) return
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
        <UnsavedAsk guard={guard} />

        {phone && (
          <PhoneFormBar
            title={title}
            submit={what.kind === 'edit' ? 'Save' : 'Log'}
            disabled={save.isPending}
            why={gate.online ? undefined : OFFLINE_WHY}
            onCancel={cancel}
          />
        )}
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

        <div className="flex flex-wrap items-center gap-2">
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

        <PartyRows
          direction={d.direction}
          channel={d.channel}
          parties={d.parties}
          onChange={(parties) => {
            setNobody(false)
            set({ parties })
          }}
          meAs={d.meAs}
          onMeAs={(meAs) => set({ meAs })}
          problem={nobody ? problem : null}
          grouped={phone}
        />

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
              <div data-field className={`${GROUPED.row} items-start py-3`}>
                <label htmlFor={`${ids}-body`} className={`${GROUPED.label} pt-px`}>
                  Said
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
              {d.direction === 'sent' && (
                <div className={`${GROUPED.row} flex-wrap`}>
                  <span className={GROUPED.label}>Wait</span>
                  <span className="min-w-0 flex-1 text-ui text-ink">Waiting for a reply</span>
                  {waitSwitch}
                  {waits && d.followUpOn && (
                    <span className="flex basis-full items-center gap-2 pb-1 pl-19 text-meta text-muted">
                      {followUp}
                    </span>
                  )}
                </div>
              )}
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
            {d.direction === 'sent' && (
              <div className="flex items-start gap-3 rounded-container bg-communication-bg px-3.5 py-3">
                {waitSwitch}
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-ui font-medium text-communication-t">
                    Waiting for a reply
                  </span>
                  {waits && d.followUpOn ? (
                    <span className="flex items-center gap-2 text-meta text-muted">{followUp}</span>
                  ) : (
                    <span className="text-meta text-muted">
                      Shows up in Today on the follow-up day if nothing comes back
                    </span>
                  )}
                </span>
              </div>
            )}
          </>
        )}

        {maybeLogged && !save.isError && (
          <p role="status" className="text-ui text-ink">
            This may be logged already. Check the threads before you log it again.
          </p>
        )}
        {save.isError && (
          <p role="alert" className="text-ui text-stop-t">
            {refusalText(save.error) ??
              `Couldn’t ${what.kind === 'edit' ? 'save' : 'log'} it. What you typed is still here.`}
          </p>
        )}

        <div className="mt-auto flex items-center justify-end gap-2 border-t border-line pt-3 max-lg:hidden">
          <button type="button" onClick={cancel} className={BUTTON.secondary}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={save.isPending}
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
  const today = useMatch('/today')
  if (!phone)
    return (
      <DetailPane label={name} onClose={onClose} over={today !== null}>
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

/** Which form it is, for what Esc kept: a new one by where it was opened, else its message's. */
const keptKey = (what: LogWhat) =>
  what.kind === 'new'
    ? `message:new:${what.projectId ?? ''}:${what.parties.map((p) => partyKey(p)).join(',')}`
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
  return { id: found.id, title: titleOf(found, name), with: name ?? 'them' }
}
