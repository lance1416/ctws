type Seen = { method: string; path: string; mark: string | undefined }

export type Edge = {
  /** Where the page is opened. */
  url: string
  /** The sign-in, on another host. */
  signInUrl: string
  /** What a request with the mark gets without a session; one without it is always sent on. */
  answers: 401 | 302
  /** Whether its answers, and those it passes on, say that they went through Cloudflare. */
  isCloudflare: boolean
  /** Pages and their parts come through without a session, as from the browser's own store. */
  letsPagesPass: boolean
  /** A file is turned away by closing the line, before it was read. */
  cutsUploads: boolean
  /** What reached the server, and what did not. */
  passed: Seen[]
  stopped: Seen[]
  /** Ends every session. */
  end: () => void
  close: () => void
}

export function startEdge(target: string, options?: { port?: number }): Promise<Edge>
