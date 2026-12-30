import type { ObjectType } from '@ctws/contracts'
import type { ComponentProps, ReactNode } from 'react'
import { NewIcon } from '../../platform/ui/icons'
import { wordOf } from './words'

export const newOf = (type: ObjectType) => `New ${wordOf(type)}`

/** What the row that makes one says: “New person “Priya””. An option of a typed box's list holds it as it is. */
export function NewWords({ type, words }: { type: ObjectType; words: string }) {
  return (
    <>
      <span className="flex w-6 shrink-0 justify-center">
        <NewIcon size={16} aria-hidden="true" className="text-muted" />
      </span>
      <span className="min-w-0 flex-1 truncate">
        {newOf(type)}
        {words && ` “${words}”`}
      </span>
    </>
  )
}

/** The row that makes one of a kind, by the name typed. It only says it was pressed. */
export function NewChoice({
  type,
  words,
  ...row
}: { type: ObjectType; words: string } & Omit<ComponentProps<typeof Row>, 'children'>) {
  return (
    <Row {...row}>
      <NewWords type={type} words={words} />
    </Row>
  )
}

/** A row to press, in a list of things to choose from. */
export function Choice({
  mark,
  fact,
  children,
  ...row
}: ComponentProps<typeof Row> & { mark: ReactNode; fact?: ReactNode }) {
  return (
    <Row {...row}>
      <span className="flex w-6 shrink-0 justify-center">{mark}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {fact && <span className="max-w-[45%] min-w-0 truncate text-meta text-muted">{fact}</span>}
    </Row>
  )
}

function Row({
  onPress,
  as: As = 'li',
  edge = 'px-5 max-lg:px-4',
  children,
}: {
  onPress: () => void
  /** Alone over a list, it is no row of one. */
  as?: 'li' | 'div'
  /** How far in from the sides it starts, as the rows by it do. */
  edge?: string
  children: ReactNode
}) {
  return (
    <As>
      <button
        type="button"
        data-choice
        onClick={onPress}
        className={`flex min-h-9 w-full items-center gap-2.5 text-left text-ui text-ink hover:bg-hover focus-visible:bg-hover max-lg:min-h-11 max-lg:text-prose ${edge}`}
      >
        {children}
      </button>
    </As>
  )
}
