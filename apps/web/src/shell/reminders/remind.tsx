import { createContext, useContext, useState, type ReactNode } from 'react'
import type { Subject } from '../layout/subject'
import { RemindDialog } from './RemindDialog'

const RemindContext = createContext<((thing: Subject) => void) | null>(null)

/** Where "Remind me…" opens, from a menu, the inspector or R: one dialog for the whole app. */
export function RemindProvider({ children }: { children: ReactNode }) {
  const [thing, setThing] = useState<Subject | null>(null)
  return (
    <RemindContext.Provider value={setThing}>
      {children}
      {thing && (
        <RemindDialog
          thing={{ type: thing.type, id: thing.id }}
          title={thing.title}
          onClose={() => setThing(null)}
        />
      )}
    </RemindContext.Provider>
  )
}

/** Opens "Remind me about …" for a thing. */
export function useRemind(): (thing: Subject) => void {
  const remind = useContext(RemindContext)
  if (!remind) throw new Error('useRemind needs a RemindProvider')
  return remind
}
