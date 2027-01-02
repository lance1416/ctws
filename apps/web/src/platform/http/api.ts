import {
  api,
  API_BASE,
  type Endpoint,
  href,
  type PageInfo,
  type RequestOf,
  type ResponseOf,
  TEAM_REFUSALS,
  WORKSPACE_HEADER,
  type WorkspaceId,
} from '@ctws/contracts'
import { z } from 'zod'
import {
  AccessEndedError,
  accessEndedWhy,
  AS_ITSELF,
  findAccessEnded,
  frontAnswered,
  isFronts,
  serverAnswered,
  turnNow,
} from './access'
import { isOffline, NoAnswerError, OFFLINE_WHY } from './online'
import { isClosed, outOfTeam } from './outOfTeam'
import { space } from './space'
import { validatorWords } from './validatorWords'

/** A failed request. `status` says which refusal it was; `message` is the server's title. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** problem+json's `detail`: the sentence meant for the person. */
    readonly detail?: string,
    /** problem+json's `type`, for a refusal the server names: `urn:ctws:problem:…`. */
    readonly type?: string,
    /** Who changed what an Undo would take back (`CHANGED_SINCE`). */
    readonly by?: string | null,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/**
 * A success this page cannot read: the server has been updated since the page was loaded. For a
 * write, the change went through, so the person is told that rather than to try again.
 */
export class OutdatedPageError extends Error {
  constructor(wrote: boolean) {
    super(
      wrote
        ? 'Saved, but CTWS has been updated since this page was opened. Reload the page.'
        : 'CTWS has been updated since this page was opened. Reload the page.',
    )
    this.name = 'OutdatedPageError'
  }
}

/** The write was for the account this page shows, and the browser has signed in as another since. */
export const isOtherAccount = (error: unknown): boolean =>
  error instanceof ApiError && error.type === 'urn:ctws:problem:other-account'

/** Refused because nobody is signed in to CTWS: what stands in front of it has a 401 of its own. */
export const isSignedOut = (error: unknown): boolean =>
  error instanceof ApiError && error.type === 'urn:ctws:problem:session-required'

/** Said when a request got no answer while there is a connection, or only the proxy's. */
export const UNREACHABLE = 'Can’t reach the server. Try again.'

/** A proxy's own answer for a server that is down or does not answer it. */
const GATEWAY = [502, 503, 504]

/** A refusal that came with no words of its own, from a proxy in front of the server. */
function wordless(status: number): string {
  if (GATEWAY.includes(status)) return UNREACHABLE
  if (status === 413) return 'Too long to send.'
  return status >= 500
    ? 'Something went wrong on the server. Try again.'
    : 'The server refused that.'
}

/**
 * What to tell a person about a failure: that there is no connection or no server, the server's
 * sentence for them, else its title, else the error's own message. Null for no error, or for
 * something thrown that is not an Error.
 */
export function problemText(error: unknown): string | null {
  if (!(error instanceof Error)) return null
  if (error instanceof NoAnswerError)
    return isOffline() ? OFFLINE_WHY : (accessEndedWhy() ?? UNREACHABLE)
  return error instanceof ApiError ? (error.detail ?? error.message) : error.message
}

/** How a call is made, apart from what it sends. */
export type CallOptions = {
  /** Aborts the request: a query passes its own, so a cancelled read stops on the wire too. */
  signal?: AbortSignal | undefined
  /** A file sent as the body, as it is: a photo. */
  file?: Blob
  /**
   * Outlives the page, closed or reloaded before it is answered. A body too large for that goes
   * as any other: it is lost if the page goes first.
   */
  keepalive?: boolean | undefined
  /** The account it is for, when it is not the one the page shows now. */
  account?: string | undefined
  /** Which editor's save of a text this is, `<editor>:<n>`: a late one is not written. */
  save?: string | undefined
  /** The workspace it is for, when it is not the one the page shows. */
  workspace?: WorkspaceId | undefined
}

/** The account whose page is on screen; null when nobody's is, or it is not known yet. */
let shown: string | null = null
export const accountShown = () => shown ?? undefined
export function accountIsShown(account: string | null): void {
  shown = account
}

/** These say who is signed in, whoever was, or are for whoever has a link. */
const OF_NO_ACCOUNT: readonly Endpoint[] = [
  api.auth.register,
  api.auth.login,
  api.auth.logout,
  api.auth.resetLook,
  api.auth.reset,
  api.invitations.look,
]

/** The reads that are only for the account the page shows, by the signal each passes on. */
const ofThisAccount = new WeakSet<AbortSignal>()
/**
 * Marks a read that the page makes by itself: answered for another account, it would put that one's
 * things on this page with nobody having done anything.
 */
export function forThisAccount(signal: AbortSignal): AbortSignal {
  ofThisAccount.add(signal)
  return signal
}

/**
 * Whose a request is: refused if the browser has signed in as another since. A read that somebody
 * asked for is anyone's.
 */
function accountOf(endpoint: Endpoint, options: CallOptions | undefined): string | undefined {
  if (options?.account) return options.account
  if (OF_NO_ACCOUNT.includes(endpoint)) return undefined
  const isAnyones =
    endpoint.method === 'GET' && !(options?.signal && ofThisAccount.has(options.signal))
  return isAnyones ? undefined : accountShown()
}

/** These answer without a session, so for no workspace. */
const OF_NO_WORKSPACE: readonly Endpoint[] = [...OF_NO_ACCOUNT, api.auth.registration]

/**
 * The workspace that a request names; none for the person's own. An endpoint that does not answer
 * for a team is not asked at all: unnamed, the request would be answered from the private
 * workspace, and the team's page would show that.
 */
function workspaceFor(endpoint: Endpoint, options: CallOptions | undefined): WorkspaceId | null {
  if (endpoint.space === 'account' || OF_NO_WORKSPACE.includes(endpoint)) return null
  const workspace = options?.workspace ?? space.team
  if (workspace && !endpoint.space) {
    // The page should not have asked: whoever wrote it reads which request it was.
    console.error(`Not sent: ${endpoint.method} ${endpoint.path} does not answer for a team`)
    throw new ApiError(403, 'A team does not have this.', undefined, TEAM_REFUSALS.privateOnly)
  }
  return workspace
}

/** A browser refuses keepalive bodies over 64 KiB, all those on their way together. */
const KEEPALIVE_MOST = 60 * 1024
let onTheirWay = 0

const bytes = (sent: string) => new Blob([sent]).size

/** Whether these bodies, sent now with `keepalive`, would all outlive the page. */
export const outlives = (bodies: unknown[]): boolean =>
  bodies.reduce<number>((n, body) => n + bytes(JSON.stringify(body)), onTheirWay) <= KEEPALIVE_MOST

/**
 * Calls one endpoint of the table: the path is built from its params and query, the body is sent
 * as JSON, and the answer is parsed by the endpoint's own response schema, so what a caller gets
 * is what the contract says rather than what it is assumed to be.
 */
export async function call<E extends Endpoint>(
  endpoint: E,
  ...[input, options]: object extends RequestOf<E>
    ? [RequestOf<E>?, CallOptions?]
    : [RequestOf<E>, CallOptions?]
): Promise<ResponseOf<E>> {
  return (await send(endpoint, input, options)).data
}

/**
 * A create that may find the thing already there: what it answered, and whether that was the one
 * already there (a 200) rather than one made now (a 201).
 */
export async function create<E extends Endpoint & { existing: true }>(
  endpoint: E,
  input: RequestOf<E>,
): Promise<{ data: ResponseOf<E>; existing: boolean }> {
  const { data, status } = await send(endpoint, input)
  return { data, existing: status === 200 }
}

/** Calls an endpoint that answers with a file: a picture to be shown from the page itself. */
export async function callForFile<E extends Endpoint>(
  endpoint: E,
  input: RequestOf<E>,
  signal: AbortSignal,
): Promise<Blob> {
  return (await ask(endpoint, input, { signal }, (res) => res.blob())).answer
}

async function send<E extends Endpoint>(
  endpoint: E,
  input: RequestOf<E> | undefined,
  options?: CallOptions,
): Promise<{ data: ResponseOf<E>; status: number }> {
  const { status, answer: text } = await ask(endpoint, input, options, async (res) =>
    res.status === 204 ? '' : res.text(),
  )
  if (!endpoint.response) return { data: undefined as ResponseOf<E>, status }
  // A response schema drops fields it does not know: a page left open across a deploy meets fields
  // added since it was built, and they are not a reason to fail. Any other mismatch is.
  const answer = endpoint.response.safeParse(JSON.parse(text))
  if (!answer.success) throw new OutdatedPageError(endpoint.method !== 'GET')
  return { data: answer.data as ResponseOf<E>, status }
}

/** Sends the request and reads the whole answer with `read`; a refusal is thrown. */
async function ask<E extends Endpoint, T>(
  endpoint: E,
  input: RequestOf<E> | undefined,
  options: CallOptions | undefined,
  read: (res: Response) => Promise<T>,
): Promise<{ status: number; answer: T }> {
  const { params, query, body } = (input ?? {}) as {
    params?: object
    query?: object
    body?: unknown
  }
  const headers = new Headers(AS_ITSELF.headers)
  // The client half of the CSRF check: the API refuses unsafe methods without it.
  headers.set('x-ctws-client', 'web')
  if (body !== undefined) headers.set('content-type', 'application/json')
  const account = accountOf(endpoint, options)
  if (account) headers.set('x-ctws-account', account)
  const workspace = workspaceFor(endpoint, options)
  if (workspace) headers.set(WORKSPACE_HEADER, workspace)
  const isThisPages = workspace !== null && workspace === space.team
  // Out of its team, the page is as it was until it is left: no answer may take the place of a text
  // on it, not even that somebody else is signed in.
  if (space.team && isClosed() && (isThisPages || endpoint.method === 'GET'))
    throw new ApiError(403, 'You are not in this team.', undefined, TEAM_REFUSALS.notAMember)
  if (options?.save) headers.set('x-ctws-save', options.save)
  const file = options?.file
  if (file) headers.set('content-type', file.type || 'application/octet-stream')

  const sent = body === undefined ? undefined : JSON.stringify(body)
  const size = options?.keepalive ? bytes(sent ?? '') : 0
  const keepalive = options?.keepalive === true && onTheirWay + size <= KEEPALIVE_MOST

  let res: Response
  let refused: string
  const turn = turnNow()
  if (keepalive) onTheirWay += size
  try {
    res = await fetch(`${API_BASE}${href(endpoint, params, query)}`, {
      method: endpoint.method,
      headers,
      redirect: AS_ITSELF.redirect,
      // The browser knows an answer by its address, which is the same in every workspace: going
      // back to a page, it would take the other workspace's for this one's.
      ...(endpoint.space && endpoint.space !== 'account' ? { cache: 'no-store' } : {}),
      ...(sent !== undefined ? { body: sent } : file ? { body: file } : {}),
      ...(keepalive ? { keepalive } : {}),
      ...(options?.signal ? { signal: options.signal } : {}),
    })
    if (res.ok) {
      const answer = await read(res)
      serverAnswered(res, turn)
      return { status: res.status, answer }
    }
    refused = await res.text()
  } catch (error) {
    // What the browser throws for it. One called back (AbortError) is as it was.
    if (!(error instanceof TypeError)) throw error
    // A file can be turned away while it is still being sent, which looks just so.
    await findAccessEnded()
    throw new NoAnswerError(error)
  } finally {
    if (keepalive) onTheirWay -= size
  }
  const refusal = parseProblem(refused)
  if (isFronts(res, refusal?.type)) {
    frontAnswered(res, refusal?.type, turn)
    throw new AccessEndedError()
  }
  // Without a problem of the server it may be a proxy's.
  if (refusal) serverAnswered(res, turn)
  // Taken out of the team, or never in it: this page has nothing to show.
  if (isThisPages && refusal?.type === TEAM_REFUSALS.notAMember) outOfTeam()
  throw new ApiError(
    res.status,
    refusal?.title ?? wordless(res.status),
    refusal?.detail && validatorWords(refusal.detail),
    refusal?.type,
    refusal?.by,
  )
}

/**
 * Every page of a list, read in turn from the first: what a screen showing the whole list asks
 * for, so a list longer than one page is never cut short without anyone saying so. Once `signal`
 * aborts, no further page is asked for.
 */
export async function everyPage<P extends { page: PageInfo }>(
  read: (cursor: string | undefined) => Promise<P>,
  signal?: AbortSignal,
): Promise<P[]> {
  const pages: P[] = []
  let cursor: string | undefined
  do {
    signal?.throwIfAborted()
    const one = await read(cursor)
    pages.push(one)
    cursor = one.page.nextCursor ?? undefined
  } while (cursor !== undefined)
  return pages
}

/**
 * What a refusal says: the type, title and detail of problem+json, read loosely, since a proxy in front
 * of the API may answer with less. Null when the body is not JSON at all.
 */
const refusalText = z.object({
  type: z.string().optional(),
  title: z.string().optional(),
  detail: z.string().optional(),
  by: z.string().nullable().optional(),
})

function parseProblem(text: string): z.infer<typeof refusalText> | null {
  try {
    return refusalText.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}
