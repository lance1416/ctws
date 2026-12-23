import { STATUS_LABEL } from '../../../platform/ui/StatusMark'
import type { DayResponse } from '@ctws/contracts'

/** Where a day is wrapped up: `?day=`, today without it. */
export const WRAP_UP = '/today/wrap-up'
export const wrapUpPath = (day?: string) => (day ? `${WRAP_UP}?day=${day}` : WRAP_UP)

/** What a day did to a task that is still open, each change as "To do → In progress". */
export function movesOf({
  status,
  fromStatus,
  stage,
}: Pick<DayResponse['moved'][number], 'status' | 'fromStatus' | 'stage'>): string[] {
  return [
    ...(fromStatus ? [`${STATUS_LABEL[fromStatus]} → ${STATUS_LABEL[status]}`] : []),
    ...(stage ? [`${stage.from ?? 'No stage'} → ${stage.to ?? 'No stage'}`] : []),
  ]
}
