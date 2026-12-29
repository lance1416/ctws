import { safeHref, siteWords } from '../logic/website'

/** The website as a link, its host and path; a link only to an http(s) address. */
export function Website({ url }: { url: string }) {
  const href = safeHref(url)
  if (!href) return <span className="block truncate">{url}</span>
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={url}
      className="block truncate text-ink hover:underline"
    >
      {siteWords(url)}
    </a>
  )
}
