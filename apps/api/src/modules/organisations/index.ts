import { fixedModule } from '../../shell/module'
import { organisationConnections } from './connections'
import { organisationLinkable } from './linkable'
import { organisationRoutes } from './routes'

export const organisationsModule = fixedModule({
  id: 'organisations',
  routes: organisationRoutes,
  linkable: organisationLinkable,
  connections: organisationConnections,
})

// For the people module: a person's roles are written, read and searched through here.
export { hasRole, monthOf, rolesOf, worksAt } from './queries'
export { putRoles, removeRolesOf } from './service'
