import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ApiError } from '../../platform/http/api'
import { monthDay } from '../../platform/time/dates'
import { SkeletonRows } from '../../platform/ui/Block'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { DoneIcon, FlagIcon, SETTINGS_ICON } from '../../platform/ui/icons'
import { migrationQuery } from '../account/api'
import { SettingRow, SettingsBlock, SettingsPage } from './parts'

const TAG = 'inline-flex h-6 items-center gap-1 rounded-control px-2 text-meta font-medium'

const day = (at: string) => monthDay(at.slice(0, 10))

/** The report of the move to the new layout: what is left to look at, or when it was looked over. */
export function DataSection() {
  const report = useQuery({ ...migrationQuery(), retry: false })
  const none = report.error instanceof ApiError && report.error.status === 404
  const r = report.data
  return (
    <SettingsPage
      title="Data"
      about="What happened to your data when CTWS moved to the new layout."
    >
      <SettingsBlock icon={SETTINGS_ICON.data} title="Your data in the new layout">
        {none ? (
          <p className="px-4 py-3.5 text-ui text-muted">
            This account began in the new layout, so nothing was moved.
          </p>
        ) : !r ? (
          <SkeletonRows rows={1} />
        ) : (
          <SettingRow
            name={`Moved ${day(r.ranAt)}`}
            hint={
              r.doneAt === null &&
              (r.pending > 0
                ? `${r.pending} ${r.pending === 1 ? 'place where a guess was made still needs' : 'places where a guess was made still need'} a look.`
                : 'Every guess has been looked at.')
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              {r.doneAt === null ? (
                <>
                  <span className={`${TAG} bg-warn-bg text-warn-t tabular-nums`}>
                    <FlagIcon size={12} aria-hidden="true" />
                    {r.pending} left
                  </span>
                  <Link to="/migration" className={BUTTON.secondary}>
                    Review
                  </Link>
                </>
              ) : (
                <>
                  <span className={`${TAG} bg-go-bg text-go-t`}>
                    <DoneIcon size={12} aria-hidden="true" />
                    Reviewed {day(r.doneAt)}
                  </span>
                  <Link to="/migration" className={BUTTON.secondary}>
                    Open the report
                  </Link>
                </>
              )}
            </div>
          </SettingRow>
        )}
      </SettingsBlock>
    </SettingsPage>
  )
}
