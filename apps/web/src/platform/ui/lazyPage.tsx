import { lazy, Suspense, type ComponentType } from 'react'
import { Waiting } from './Waiting'

/**
 * A part loaded when first drawn, kept out of the bundle every page parses before it can ask for
 * its data. While it arrives the page waits as it does for its data.
 */
export function lazyPage<P extends object>(
  load: () => Promise<ComponentType<P>>,
): ComponentType<P> {
  const Loaded = lazy(async () => ({ default: await load() }))
  return function LazyPage(props: P) {
    return (
      <Suspense fallback={<Waiting />}>
        <Loaded {...props} />
      </Suspense>
    )
  }
}
