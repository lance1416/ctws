import type { PersonResponse } from '@ctws/contracts'
import { backWords } from '../../../shell/deletions'
import { type Goes, goesWords, namedWords } from '../../../shell/links'

/** What goes with a person, and what stays. */
export function deleteQuestion(p: Pick<PersonResponse, 'name' | 'roles'>, goes: Goes): string {
  const also = goesWords(goes, { whose: 'Their', roles: p.roles.length })
  return `Delete ${p.name}? Their contact details, birthday and profile notes go.${also}${namedWords(goes, 'Their')} Notes about them, messages with them, and the meetings and tasks connected to them stay. ${backWords('person', 'them')}`
}
