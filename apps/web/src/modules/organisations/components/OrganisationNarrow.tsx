import { useQuery } from '@tanstack/react-query'
import { BlockFailed } from '../../../platform/ui/Block'
import { isUnread } from '../../../platform/http/gone'
import { organisationsQuery } from '../api'
import { OrganisationPage } from '../pages/OrganisationPage'
import { Merged } from './Merged'

/** An organisation in the inspector: its page, in one column. */
export function OrganisationNarrow({ id }: { id: string }) {
  const organisations = useQuery(organisationsQuery())
  const o = organisations.data?.find((x) => x.id === id)
  if (isUnread(organisations))
    return <BlockFailed what="organisation" onRetry={() => void organisations.refetch()} />
  if (organisations.isSuccess && !o)
    return (
      <Merged
        id={id}
        otherwise={
          <p className="p-4 text-ui text-muted">This organisation is not here any more.</p>
        }
      >
        {(kept) => <OrganisationPage organisation={kept} />}
      </Merged>
    )
  return o ? <OrganisationPage organisation={o} /> : null
}
