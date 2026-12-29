import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import type { ReactElement } from 'react'
import { idFrom, organisationId, type OrganisationResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { DangerZone } from '../../../platform/ui/DangerZone'
import { DeletedNotice } from '../../../shell/detail'
import { useSubjectOf } from '../../../shell/layout'
import { useForgetWhenGone, useRecordRecent } from '../../../shell/search'
import { organisationsQuery } from '../api'
import { DeleteOrganisation } from '../components/DeleteOrganisation'
import { Merged } from '../components/Merged'
import { OrganisationEditor } from '../components/OrganisationEditor'
import { useNarrowed } from '../hooks/useNarrowed'
import { OrganisationPage } from './OrganisationPage'

/** The organisation the address names, or that there is no such organisation. */
function useAddressed(): {
  organisation: OrganisationResponse | undefined
  id: string | undefined
  gone: boolean
  /** It could not be read. */
  unread: ReactElement | null
} {
  const { id } = useParams()
  const organisations = useQuery(organisationsQuery())
  const organisation = id
    ? organisations.data?.find((o) => o.id === idFrom(organisationId, id))
    : undefined
  return {
    organisation,
    id,
    gone: organisations.isSuccess && !organisation,
    unread: isUnread(organisations) ? (
      <BlockFailed what="organisation" onRetry={() => void organisations.refetch()} />
    ) : null,
  }
}

/** Nothing at this address: it leads to the one this was merged into, or says it was deleted. */
function Gone({ id }: { id: string }) {
  const { pathname, search } = useLocation()
  return (
    <Merged id={id} otherwise={<DeletedNotice type="organisation" id={id} />}>
      {(kept) => <Navigate to={{ pathname: pathname.replace(id, kept.id), search }} replace />}
    </Merged>
  )
}

/** `/organisations/:id`: its page, or what happened to it. */
export function Organisation() {
  const { organisation: o, id, gone, unread } = useAddressed()
  useForgetWhenGone('organisation', id ?? null, gone)
  useSubjectOf(o ? { type: 'organisation', id: o.id, title: o.name } : null)
  useRecordRecent(
    o
      ? {
          type: 'organisation',
          id: o.id,
          title: o.name,
          to: `/organisations/${o.id}`,
          kind: 'Organisation',
        }
      : null,
  )
  if (gone && id) return <Gone id={id} />
  if (!o) return unread
  return <OrganisationPage key={o.id} organisation={o} />
}

/**
 * `/organisations/new`: one written down, in the main area. Created, its page opens; or, written
 * down from a project's block, it is linked to the project, whose page is back.
 */
export function OrganisationNew() {
  const navigate = useNavigate()
  const narrowing = useNarrowed()
  const [params] = useSearchParams()
  const project = params.get('project')
  // The name typed in a project's picker, carried in the history entry rather than the address.
  const named = (useLocation().state as { name?: unknown } | null)?.name
  return (
    <OrganisationEditor
      organisation={null}
      typedName={typeof named === 'string' ? named : null}
      projectId={project}
      cancelTo={project ? `/projects/${project}` : '/organisations'}
      onSaved={(id) =>
        navigate(project ? `/projects/${project}` : `/organisations/${id}${narrowing}`)
      }
    />
  )
}

/** `/organisations/:id/edit`: the same form, filled, and delete at its foot. */
export function OrganisationEdit() {
  const { organisation: o, id, gone, unread } = useAddressed()
  const navigate = useNavigate()
  const narrowing = useNarrowed()
  if (gone && id) return <Gone id={id} />
  if (!o) return unread
  const page = `/organisations/${o.id}${narrowing}`
  return (
    <OrganisationEditor key={o.id} organisation={o} cancelTo={page} onSaved={() => navigate(page)}>
      <DangerZone>
        <DeleteOrganisation organisation={o} onDeleted={() => navigate('/organisations')} />
      </DangerZone>
    </OrganisationEditor>
  )
}
