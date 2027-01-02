import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, useEffect, type ReactNode } from 'react'
import { NoteDraftsProvider } from '../shell/notes'
import { RegistryProvider } from '../shell/registry'
import { UndoProvider } from '../platform/ui/undo'
import { keepUpWithTeams, queryClient } from './queryClient'
import { registry } from './registry'

export function Providers({ children }: { children: ReactNode }) {
  useEffect(keepUpWithTeams, [])
  return (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RegistryProvider value={registry}>
          <UndoProvider>
            <NoteDraftsProvider>{children}</NoteDraftsProvider>
          </UndoProvider>
        </RegistryProvider>
      </QueryClientProvider>
    </StrictMode>
  )
}
