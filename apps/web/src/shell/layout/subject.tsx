import type { ObjectType, ProjectId } from '@ctws/contracts'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

/** The thing a page is about: what `L` links from, and what a New in its head belongs to. */
export type Subject = {
  type: ObjectType
  id: string
  title: string
  /** The project it is in: a task made from its page starts there. */
  projectId?: ProjectId | null
}

/** Who says it, and what; null once there is nothing to say. */
type Say = (who: symbol, thing: Subject | null) => void

type Held = {
  subject: Subject | null
  saySubject: Say
  /** What the inspector shows, by name once its page has said it. */
  inspected: Subject | null
  sayInspected: Say
}
const SubjectContext = createContext<Held | null>(null)

/**
 * The last thing said that still is: the inspector opens over a list's pane, and closed, the pane's
 * is the one shown again.
 */
function useLastSaid(): [Subject | null, Say] {
  const [said, setSaid] = useState<ReadonlyMap<symbol, Subject>>(new Map())
  const say = useCallback<Say>((who, thing) => {
    setSaid((all) => {
      if (!thing && !all.has(who)) return all
      const next = new Map(all)
      if (thing) next.set(who, thing)
      else next.delete(who)
      return next
    })
  }, [])
  return [[...said.values()].at(-1) ?? null, say]
}

export function SubjectProvider({ children }: { children: ReactNode }) {
  const [subject, saySubject] = useLastSaid()
  const [inspected, sayInspected] = useLastSaid()
  return (
    <SubjectContext.Provider value={{ subject, saySubject, inspected, sayInspected }}>
      {children}
    </SubjectContext.Provider>
  )
}

/** Says `thing` while it is shown; leaving, or losing the thing, takes it back. */
function useSaid(say: Say | undefined, thing: Subject | null): void {
  const [who] = useState(() => Symbol())
  const key = thing ? `${thing.type}:${thing.id}:${thing.title}:${thing.projectId ?? ''}` : null
  useEffect(() => {
    say?.(who, thing)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the thing's parts.
  }, [say, who, key])
  useEffect(() => () => say?.(who, null), [say, who])
}

/** A page says what it is about while it is shown. */
export function useSubjectOf(subject: Subject | null): void {
  useSaid(useContext(SubjectContext)?.saySubject, subject)
}

/** The current page's subject, for the frame. */
export function useSubject(): Subject | null {
  return useContext(SubjectContext)?.subject ?? null
}

/** The inspector says what it shows while it shows it. */
export function useInspectedOf(thing: Subject | null): void {
  useSaid(useContext(SubjectContext)?.sayInspected, thing)
}

/**
 * What `L` links from: the thing open in the inspector, as N L pins on it; else the page's own.
 */
export function useLinkSubject(): Subject | null {
  const held = useContext(SubjectContext)
  return held?.inspected ?? held?.subject ?? null
}

/** The name of `thing` when it is the page's or the inspector's, for a heading that names it. */
export function useNameOf(thing: { type: ObjectType; id: string }): string | null {
  const held = useContext(SubjectContext)
  const same = (s: Subject | null | undefined) => s && s.type === thing.type && s.id === thing.id
  return (
    (same(held?.inspected) ? held!.inspected!.title : null) ??
    (same(held?.subject) ? held!.subject!.title : null)
  )
}
