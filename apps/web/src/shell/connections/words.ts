import type { ObjectType } from '@ctws/contracts'
import { KIND_WORDS } from '../search/view'

/** A kind inside a sentence: a message is one here, not "communication". */
export const wordOf = (type: ObjectType): string =>
  type === 'communication' ? 'message' : KIND_WORDS[type].one.toLocaleLowerCase()
