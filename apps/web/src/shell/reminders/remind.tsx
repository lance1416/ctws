import { createContext, useContext, useState, type ReactNode } from 'react'
import { keyRunning } from '../../platform/keyboard/keyTable'
import type { Subject } from '../layout/subject'
import { RemindDialog } from './RemindDialog'

const RemindContext = createContext<((thing: Subject) => void) | null>(null)

/** Where "Remind me…" opens, from a menu, the inspector or R: one dialog for the whole app. */
export function RemindProvider({ children }: { children: ReactNode }) {
  const [asked, setAsked] = useState<{ thing: Subject; press: string | null } | null>(null)
  const [remind] = useState(() => (thing: Subject) => setAsked({ thing, press: keyRunning() }))
  return (
    <RemindContext.Provider value={remind}>
      {children}
      {asked && (
        <RemindDialog
          thing={{ type: asked.thing.type, id: asked.thing.id }}
          title={asked.thing.title}
          press={asked.press}
          onClose={() => setAsked(null)}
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
