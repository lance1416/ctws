import { space } from '../../platform/http/space'

/** What empty notes say. A team has no people of one's own to mention, and its things are. */
export const writeHint = () =>
  `Write, or type @ to mention ${space.team ? 'a task or a meeting' : 'someone'}`
