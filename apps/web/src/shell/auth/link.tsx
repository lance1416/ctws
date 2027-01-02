import type { ReactNode } from 'react'
import { Navigate, useLocation, useParams } from 'react-router-dom'
import { ApiError, UNREACHABLE } from '../../platform/http/api'

/**
 * The token of a link opens an account or a team to whoever has it. It is moved from the address,
 * which is seen and copied, to the state of the history entry, where a reload still finds it. Drawn
 * with the page's route, before the page's own code is fetched.
 */
export function TokenOutOfAddress({ to, children }: { to: string; children: ReactNode }) {
  const { token } = useParams()
  return token ? <Navigate to={to} replace state={{ token }} /> : children
}

/** The token that the history entry has, or null. */
export function useLinkToken(): string | null {
  const state = useLocation().state as { token?: unknown } | null
  return typeof state?.token === 'string' ? state.token : null
}

/** The link was used, is too old or never was. */
export const isLinkOver = (error: unknown): boolean =>
  error instanceof ApiError && error.type === 'urn:ctws:problem:link-over'

/** The same, as the first look at a link is told it: too long for a token is refused as unreadable. */
export const isNoLink = (error: unknown): boolean =>
  isLinkOver(error) || (error instanceof ApiError && error.status === 400)

/**
 * Whether what was asked may have been done all the same: no answer came, or only the proxy's, or
 * one that this page cannot read.
 */
export const mayBeDone = (error: unknown): boolean =>
  !(error instanceof ApiError) || error.message === UNREACHABLE
