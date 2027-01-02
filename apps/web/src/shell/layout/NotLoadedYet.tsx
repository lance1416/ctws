import type { ReactNode } from 'react'

/** In place of a page that had not been loaded as the sign-in in front of the server ended. */
export function NotLoadedYet({ children }: { children?: ReactNode }) {
  return (
    <MessageCard
      title="This page has not been loaded yet"
      says="It opens by itself after you sign in."
    >
      {children}
    </MessageCard>
  )
}

/** What is said in place of a page, at the top of where it would be. */
export function MessageCard({
  title,
  says,
  children,
}: {
  title: string
  says: string
  children?: ReactNode
}) {
  return (
    <div className="flex flex-1 items-start justify-center p-6 sm:pt-16">
      <div
        role="alert"
        className="flex max-w-xl flex-col gap-2 rounded-container border border-line bg-panel p-5"
      >
        <h1 className="text-subject text-ink">{title}</h1>
        <p className="text-ui text-muted">{says}</p>
        {children && <div className="mt-1.5 flex gap-2">{children}</div>}
      </div>
    </div>
  )
}
