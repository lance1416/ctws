import type { OrganisationResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useContext } from 'react'
import { useNavigate } from 'react-router-dom'
import { keyLabel } from '../../../platform/keyboard/keys'
import { shortDay, ymd } from '../../../platform/time/dates'
import { InTouchIcon, KIND_ICON, PlacesIcon, TypeIcon } from '../../../platform/ui/icons'
import { usePhone } from '../../../platform/ui/phone'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { Connections } from '../../../shell/connections'
import { NewContext } from '../../../shell/creates'
import { useNoteDrafts } from '../../../shell/notes'
import { useRegistry } from '../../../shell/registry'
import { ReminderChip } from '../../../shell/reminders'
import { ResourcesBlock } from '../../../shell/resources'
import { NotesInPlace, ThingHead, ThingMenu, Values } from '../../../shell/thing'
import { Timeline } from '../../../shell/timeline'
import { deleteOrganisation, lastContactsQuery } from '../api'
import { OrganisationMark } from '../components/OrganisationMark'
import { useNarrowed } from '../hooks/useNarrowed'
import { forgetNotes, useOrganisationNotes } from '../hooks/useOrganisationNotes'
import { useOrganisationValues } from '../hooks/useOrganisationValues'

const TAG =
  'inline-flex h-5.5 max-w-full min-w-0 items-center gap-1 rounded-control bg-hover px-2 text-meta whitespace-nowrap text-muted'

/** What goes with an organisation, and what stays. */
function deleteQuestion(o: Pick<OrganisationResponse, 'name' | 'roleCount'>): string {
  const roles =
    o.roleCount === 0
      ? ''
      : o.roleCount === 1
        ? ' 1 person loses a role there.'
        : ` ${o.roleCount} people lose a role there.`
  return `Delete ${o.name}? Its notes, resources and connections go, and the reasons written on them.${roles} The people, projects, tasks, meetings and messages themselves stay.`
}

/**
 * An organisation's page: what it is, each value changed where it is read; everything connected to
 * it; and the timeline of what was said and done with it.
 */
export function OrganisationPage({ organisation: o }: { organisation: OrganisationResponse }) {
  const phone = usePhone()
  const thing = { type: 'organisation' as const, id: o.id, title: o.name }
  const { name, fields } = useOrganisationValues(o)
  const notes = useOrganisationNotes(o)
  const values = (
    <Values
      fields={fields}
      section={{
        id: 'notes',
        label: 'Notes',
        isFilled: notes.text.trim() !== '',
        body: (opened) => <NotesInPlace title={o.name} notes={notes} autoFocus={opened} />,
      }}
    />
  )
  const connections = <Connections of={thing} />
  const resources = (
    <ResourcesBlock owner={{ type: 'organisation', id: o.id }} title={o.name} projectId={null} />
  )
  const timeline = <Timeline of={thing} filters />
  return (
    <div className="@container/organisation flex flex-col gap-4">
      <OrganisationHead organisation={o} name={name} />
      {phone ? (
        <>
          {values}
          {connections}
          {resources}
          {timeline}
        </>
      ) : (
        // By the page's own width: a form open beside it leaves room for one column.
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[640px]/organisation:grid-cols-[17.5rem_minmax(0,1fr)] xl:@min-[640px]/organisation:grid-cols-[20rem_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            {values}
            {resources}
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            {connections}
            {timeline}
          </div>
        </div>
      )}
    </div>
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
  const drafts = useNoteDrafts()
  const openNew = useContext(NewContext)
  const log = useRegistry().creates.find((c) => c.kind === 'communication')
  const timeZone = useTimeZone()
  const today = useAccountToday()
  const last = useQuery(lastContactsQuery()).data?.find((c) => c.organisationId === o.id)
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
      mark={<OrganisationMark name={name.shown} size={56} />}
      smallMark={<OrganisationMark name={name.shown} />}
      state={type}
      name={name}
      main={
        log && {
          label: 'Log a message',
          short: 'Log',
          icon: KIND_ICON.communication,
          keys: keyLabel('N X'),
          run: () => openNew(log),
        }
      }
      menu={
        <ThingMenu
          thing={thing}
          remove={{
            question: deleteQuestion(o),
            run: () => deleteOrganisation(o.id),
            onDeleted: () => {
              forgetNotes(drafts, o.id)
              navigate(`/organisations${narrowing}`)
            },
          }}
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
          Last in touch {shortDay(ymd(new Date(last.lastContact.occurredAt), timeZone), today)}
        </span>
      )}
      <ReminderChip thing={thing} />
    </ThingHead>
  )
}
