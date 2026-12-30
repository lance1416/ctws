import type { ObjectType } from '@ctws/contracts'
import { KIND_WORDS } from '../search/view'

/** A kind inside a sentence: a message is one here, not "communication". */
export const wordOf = (type: ObjectType): string =>
  type === 'communication' ? 'message' : KIND_WORDS[type].one.toLocaleLowerCase()

/** What is said once two things are connected, wherever they were. */
export const connectedTo = (title: string) => `Connected to “${title}”`
export const alreadyConnectedTo = (title: string) => `Already connected to “${title}”`
