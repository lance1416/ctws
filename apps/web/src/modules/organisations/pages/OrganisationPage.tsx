import type { OrganisationResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useContext } from 'react'
import { useNavigate } from 'react-router-dom'
import { keyLabel } from '../../../platform/keyboard/keys'
import { shortDay, ymd } from '../../../platform/time/dates'
import { InTouchIcon, KIND_ICON, PlacesIcon, TypeIcon } from '../../../platform/ui/icons'
import { isFirstRead } from '../../../platform/http/gone'
import { InOrder, useHoldsBelow } from '../../../platform/ui/InOrder'
import { usePhone } from '../../../platform/ui/phone'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { Connections } from '../../../shell/connections'
import { NewContext } from '../../../shell/creates'
import { useIsInPanel } from '../../../shell/inspector'
import { useRegistry } from '../../../shell/registry'
import { ReminderChip } from '../../../shell/reminders'
import { WebLinksBlock } from '../../../shell/webLinks'
import { NotesInPlace, ThingHead, Values } from '../../../shell/thing'
import { Timeline } from '../../../shell/timeline'
import { lastContactsQuery } from '../api'
import { MentionedWithoutAt } from '../../../shell/unlinked'
import { OrganisationMark } from '../components/OrganisationMark'
import { OrganisationMore } from '../components/OrganisationMore'
import { useNarrowed } from '../hooks/useNarrowed'
import { useOrganisationNotes } from '../hooks/useOrganisationNotes'
import { useOrganisationValues } from '../hooks/useOrganisationValues'

const TAG =
  'inline-flex h-5.5 max-w-full min-w-0 items-center gap-1 rounded-control bg-hover px-2 text-meta whitespace-nowrap text-muted'

/**
 * An organisation's page: what it is, each value changed where it is read; everything connected to
 * it; and the timeline of what was said and done with it.
 */
export function OrganisationPage({ organisation: o }: { organisation: OrganisationResponse }) {
  const phone = usePhone()
  const panel = useIsInPanel()
  const thing = { type: 'organisation' as const, id: o.id, title: o.name }
  const { name, fields } = useOrganisationValues(o)
  const notes = useOrganisationNotes(o)
  const values = (
    <Values
      of={name.shown}
      fields={fields}
      section={{
        id: 'notes',
        label: 'Notes',
        icon: KIND_ICON.note,
        isFilled: notes.text.trim() !== '',
        body: (opened) => <NotesInPlace title={o.name} notes={notes} autoFocus={opened} />,
      }}
    />
  )
  const connections = <Connections of={thing} />
  const webLinks = (
    <WebLinksBlock
      owner={{ type: 'organisation', id: o.id }}
      title={o.name}
      projectId={null}
      flat={panel}
    />
  )
  const timeline = <Timeline of={thing} filters />
  const unlinked = <MentionedWithoutAt of={thing} />
  if (panel)
    return (
      <InOrder className="flex flex-col">
        <OrganisationHead organisation={o} name={name} />
        {values}
        {connections}
        <div className="border-t border-line">{webLinks}</div>
        <div className="border-t border-line p-4">{timeline}</div>
        {unlinked}
      </InOrder>
    )
  return (
    <InOrder className="@container/organisation flex flex-col gap-4">
      <OrganisationHead organisation={o} name={name} />
      {phone ? (
        <InOrder className="flex flex-col gap-4">
          {values}
          {connections}
          {webLinks}
          {timeline}
          {unlinked}
        </InOrder>
      ) : (
        // By the page's own width: a form open beside it leaves room for one column.
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[640px]/organisation:grid-cols-[17.5rem_minmax(0,1fr)] xl:@min-[640px]/organisation:grid-cols-[20rem_minmax(0,1fr)]">
          <InOrder className="flex min-w-0 flex-col gap-4">
            {values}
            {webLinks}
          </InOrder>
          <InOrder className="flex min-w-0 flex-col gap-5">
            {connections}
            {timeline}
            {unlinked}
          </InOrder>
        </div>
      )}
    </InOrder>
  )
}

function OrganisationHead({
  organisation: o,
  name,
}: {
  organisation: OrganisationResponse
  name: ReturnType<typeof useOrganisationValues>['name']
}) {
  const navigate = useNavigate()
  const narrowing = useNarrowed()
  const panel = useIsInPanel()
  const openNew = useContext(NewContext)
  const log = useRegistry().creates.find((c) => c.kind === 'communication')
  const timeZone = useTimeZone()
  const today = useAccountToday()
  const contacts = useQuery(lastContactsQuery())
  useHoldsBelow(isFirstRead(contacts))
  const last = contacts.data?.find((c) => c.organisationId === o.id)?.lastContact
  const thing = { type: 'organisation' as const, id: o.id, title: o.name }
  const type = o.type && (
    <span className={TAG}>
      <TypeIcon size={12} aria-hidden="true" className="shrink-0" />
      <span title={o.type} className="truncate">
        {o.type}
      </span>
    </span>
  )
  return (
    <ThingHead
      mark={<OrganisationMark name={name.shown} size={panel ? 40 : 56} />}
      smallMark={<OrganisationMark name={name.shown} />}
      state={type}
      name={name}
      needsName="An organisation needs a name."
      main={
        log && {
          label: 'Log a message',
          short: 'Log',
          icon: KIND_ICON.communication,
          keys: keyLabel('N X'),
          run: () => openNew(log, { opens: false, about: thing }),
        }
      }
      menu={
        <OrganisationMore
          organisation={o}
          onDeleted={() => navigate(`/organisations${narrowing}`)}
        />
      }
    >
      {type}
      {o.city && (
        <span className={TAG}>
          <PlacesIcon size={12} aria-hidden="true" className="shrink-0" />
          <span title={o.city} className="truncate">
            {o.city}
          </span>
        </span>
      )}
      {last && (
        <span className={TAG}>
          <InTouchIcon size={12} aria-hidden="true" className="shrink-0" />
          Last in touch {shortDay(ymd(new Date(last.occurredAt), timeZone), today)}
        </span>
      )}
      <ReminderChip thing={thing} />
    </ThingHead>
  )
}
