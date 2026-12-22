import { ApiError } from '../../../platform/http/api'

/** Whether a failed read says the thing is no more. Any other failure says nothing about it. */
export const isGone = (error: unknown) => error instanceof ApiError && error.status === 404
