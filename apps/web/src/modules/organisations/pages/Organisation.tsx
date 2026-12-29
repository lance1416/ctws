import {
  api,
  idFrom,
  OBJECT_TYPES,
  organisationId,
  type CreateOrganisationBody,
  type OrganisationResponse,
  type UpdateOrganisationBody,
} from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useState } from 'react'
import { call } from '../../../platform/http/api'
import { makeOnce } from '../../../platform/http/makeOnce'
import { problemText } from '../../../platform/http/api'
import { DangerZone } from '../../../platform/ui/DangerZone'
import { DeletedNotice } from '../../../shell/detail'
import { useSubjectOf } from '../../../shell/layout'
import { useForgetWhenGone, useRecordRecent } from '../../../shell/search'
import { createOrganisation, organisationKeys, organisationsQuery, patchOrganisation } from '../api'
import { DeleteOrganisation } from '../components/DeleteOrganisation'
import { OrganisationEditor } from '../components/OrganisationEditor'
import { useNarrowed } from '../hooks/useNarrowed'
import { OrganisationPage } from './OrganisationPage'

/** The organisation the address names, or that there is no such organisation. */
function useAddressed(): {
  organisation: OrganisationResponse | undefined
  id: string | undefined
  gone: boolean
} {
  const { id } = useParams()
  const organisations = useQuery(organisationsQuery())
  const organisation = id
    ? organisations.data?.find((o) => o.id === idFrom(organisationId, id))
    : undefined
  return { organisation, id, gone: organisations.isSuccess && !organisation }
}

/** `/organisations/:id`: its page, or what happened to it. */
export function Organisation() {
  const { organisation: o, id, gone } = useAddressed()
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
  if (gone && id) return <DeletedNotice type="organisation" id={id} />
  if (!o) return null
  return <OrganisationPage key={o.id} organisation={o} />
}

/**
 * Writes an organisation, then opens its page; or, written down from a project's block, links it
 * to the project and goes back there.
 */
function useWriteOrganisation(
  organisation: OrganisationResponse | null,
  project: string | null = null,
) {
  const navigate = useNavigate()
  const narrowing = useNarrowed()
  const [make] = useState(() =>
    makeOnce(createOrganisation, (made, body) => patchOrganisation(made.id, body)),
  )
  return useMutation({
    mutationFn: async (body: CreateOrganisationBody & UpdateOrganisationBody) => {
      if (organisation) return patchOrganisation(organisation.id, body)
      return make(body, async (made) => {
        if (project)
          await call(api.relations.create, {
            body: {
              from: { type: 'project', id: project },
              to: { type: 'organisation', id: made.id },
            },
          })
      })
    },
    meta: { changes: OBJECT_TYPES, awaits: [organisationKeys.all], ownsError: true },
    onSuccess: (saved) =>
      navigate(project ? `/projects/${project}` : `/organisations/${saved.id}${narrowing}`),
  })
}

/** `/organisations/new`: one written down, in the main area. */
export function OrganisationNew() {
  const [params] = useSearchParams()
  const project = params.get('project')
  // The name typed in a project's picker, carried in the history entry rather than the address.
  const named = (useLocation().state as { name?: unknown } | null)?.name
  const write = useWriteOrganisation(null, project)
  return (
    <OrganisationEditor
      organisation={null}
      typedName={typeof named === 'string' ? named : null}
      busy={write.isPending}
      error={write.isError ? problemText(write.error) : null}
      cancelTo={project ? `/projects/${project}` : '/organisations'}
      onSubmit={(body) => write.mutate(body)}
    />
  )
}

/** `/organisations/:id/edit`: the same form, filled, and delete at its foot. */
export function OrganisationEdit() {
  const { organisation: o, id, gone } = useAddressed()
  const navigate = useNavigate()
  const narrowing = useNarrowed()
  const write = useWriteOrganisation(o ?? null)
  if (gone && id) return <DeletedNotice type="organisation" id={id} />
  if (!o) return null
  return (
    <OrganisationEditor
      key={o.id}
      organisation={o}
      busy={write.isPending}
      error={write.isError ? problemText(write.error) : null}
      cancelTo={`/organisations/${o.id}${narrowing}`}
      onSubmit={(body) => write.mutate(body)}
    >
      <DangerZone>
        <DeleteOrganisation organisation={o} onDeleted={() => navigate('/organisations')} />
      </DangerZone>
    </OrganisationEditor>
  )
}
