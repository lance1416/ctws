/** Words on one line: cut with "…" where they do not fit, and whole in the title. */
export function OneLine({ children, className = '' }: { children: string; className?: string }) {
  return (
    <span title={children} className={`truncate ${className}`}>
      {children}
    </span>
  )
}
