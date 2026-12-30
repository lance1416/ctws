import {
  type ProjectId,
  readingIsFinished,
  type ReadingItemResponse,
  type ReadingStatus,
  type UpdateReadingItemBody,
} from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import type { ComponentProps } from 'react'
import type { ValueInPlace } from '../../../platform/forms/useValueInPlace'
import { ValueBox } from '../../../platform/forms/ValueBox'
import { ApiError } from '../../../platform/http/api'
import { dayPhrase, shortDay, ymd } from '../../../platform/time/dates'
import { dueTone } from '../../../platform/time/dueTone'
import { Avatar } from '../../../platform/ui/Avatar'
import { FlagIcon, KIND_ICON, WebAddressIcon, PLACE_ICON } from '../../../platform/ui/icons'
import { linkLabel } from '../../../platform/ui/url'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { DayMenu } from '../../../shell/dates'
import { ThingName } from '../../../shell/inspector'
import { ProjectPicker, ProjectSquare, useEveryProject } from '../../../shell/projects'
import { NOT_AN_ADDRESS, typedUrl } from '../../../shell/webLinks'
import { inWords, saidOf, textOrNone, useThingValue, type Values } from '../../../shell/thing'
import { patchReadingItem, readingKeys } from '../api'
import { RecommenderBox } from '../components/RecommenderBox'
import { READING_STATUS_LABEL, readingLabel, safeLink, SINCE_WORDS } from '../logic/item'

type Field = ComponentProps<typeof Values>['fields'][number]
type Recommender = ReadingItemResponse['recommendedBy']

/** Its title: the one typed, or else its page's own. Null gives it the page's own back. */
export function useReadingTitle(item: ReadingItemResponse): {
  name: ValueInPlace<string>
  save: (title: string | null) => void
} {
  const title = useOne(
    item,
    'title',
    item.title,
    (title) => ({ title }),
    () => 'Renamed',
  )
  const label = (title: string | null) => readingLabel({ ...item, title })
  return {
    save: title.save,
    name: {
      shown: label(title.shown),
      start: label(title.start),
      from: label(title.from),
      saving: title.saving,
      save: (typed, going) => {
        // Left as it was, a page's own title is not one that was typed.
        if (typed === label(title.shown)) title.notSaved?.onClose()
        else title.save(typed, going)
      },
      notSaved: inWords(title, label),
    },
  }
}

export const useReadingStatus = (item: ReadingItemResponse): ValueInPlace<ReadingStatus> =>
  useOne(
    item,
    'status',
    item.status,
    (status) => ({ status }),
    (_, next) => `Status changed to ${READING_STATUS_LABEL[next]}`,
  )

/** What a reading item's page says of it, each value changed there and saved at once, with Undo. */
export function useReadingValues(item: ReadingItemResponse): Field[] {
  const today = useAccountToday()
  const zone = useTimeZone()
  const projects = useEveryProject().data
  const author = useOne(item, 'author', item.author, (author) => ({ author }), saidOf('Author'))
  const url = useOne(
    item,
    'url',
    item.url ?? '',
    (url) => {
      // Said in the form's words: the server's are not for reading.
      if (typedUrl(url) === null) throw new ApiError(400, NOT_AN_ADDRESS)
      return { url }
    },
    saidOf('Link'),
  )
  const recommendedBy = useOne<Recommender>(
    item,
    'recommended-by',
    item.recommendedBy,
    (who) => ({ recommendedById: who?.id ?? null }),
    (was, next) => saidOf('Recommended by')(was && was.name, next && next.name),
  )
  const planOn = useOne(item, 'plan-on', item.planOn, (planOn) => ({ planOn }), saidOf('Finish by'))
  const project = useOne<ProjectId | null>(
    item,
    'project',
    item.projectId,
    (projectId) => ({ projectId }),
    saidOf('Project'),
  )
  const who = recommendedBy.shown
  const of = projects?.find((p) => p.id === project.shown)
  const nameOfProject = (id: string | null) =>
    id === null ? 'no project' : (projects?.find((p) => p.id === id)?.name ?? 'another project')
  // Set as it is added or its status changes, not by hand.
  const since = (id: string, label: string, iso: string): Field => ({
    id,
    label,
    icon: PLACE_ICON.calendar,
    says: shortDay(ymd(new Date(iso), zone), today),
    saving: false,
    notSaved: null,
  })

  return [
    item.kind === 'book'
      ? {
          id: 'author',
          label: 'Author',
          icon: KIND_ICON.person,
          says: author.shown,
          saving: author.saving,
          notSaved: inWords(author, (v) => v ?? 'no author'),
          box: (box) => (
            <ValueBox
              {...box}
              start={author.start ?? ''}
              onSave={(typed, going) => author.save(textOrNone(typed), going)}
            />
          ),
        }
      : {
          id: 'url',
          label: 'Link',
          icon: WebAddressIcon,
          says: url.shown && linkLabel(url.shown),
          href: safeLink(url.shown),
          saving: url.saving,
          notSaved: inWords(url, (v) => v),
          box: (box) => (
            <ValueBox
              {...box}
              start={url.start}
              inputMode="url"
              placeholder="example.com/page"
              // Emptied, it keeps the address it had.
              onSave={(typed, going) => {
                if (typed.trim() !== '') url.save(typedUrl(typed) ?? typed.trim(), going)
              }}
            />
          ),
        },
    {
      id: 'recommended-by',
      label: 'Recommended by',
      icon: KIND_ICON.person,
      says: who && who.name,
      shows: who && (
        <span className="flex min-w-0 items-center gap-2" data-recommended-by={who.id}>
          <Avatar initials={who.initials} photo={who.avatarId} />
          {who.deleted ? (
            <span title="Deleted" className="truncate text-muted">
              {who.name}
            </span>
          ) : (
            <ThingName type="person" id={who.id}>
              {who.name}
            </ThingName>
          )}
        </span>
      ),
      saving: recommendedBy.saving,
      notSaved: inWords(recommendedBy, (v) => v?.name ?? 'nobody'),
      box: (box) => (
        <RecommenderBox
          {...box}
          item={{ id: item.id, title: readingLabel(item) }}
          value={who}
          onSave={recommendedBy.save}
        />
      ),
    },
    {
      id: 'plan-on',
      label: 'Finish by',
      icon: FlagIcon,
      says: planOn.shown && dayPhrase(planOn.shown, today),
      due: planOn.shown ? dueTone(planOn.shown, today, readingIsFinished(item.status)) : null,
      saving: planOn.saving,
      notSaved: inWords(planOn, (v) => (v ? dayPhrase(v, today) : 'no day')),
      box: (box) => (
        <DayMenu
          name="Finish by"
          value={planOn.shown}
          today={today}
          startOpen
          onClose={() => box.done(true)}
          onChange={(next) => planOn.save(next && next.day)}
        >
          {planOn.shown ? dayPhrase(planOn.shown, today) : 'Finish by'}
        </DayMenu>
      ),
    },
    {
      id: 'project',
      label: 'Project',
      icon: KIND_ICON.project,
      says: project.shown && nameOfProject(project.shown),
      shows: of && (
        <span className="flex min-w-0 items-start gap-2">
          <ProjectSquare project={of} />
          <ThingName type="project" id={of.id}>
            {of.name}
          </ThingName>
        </span>
      ),
      saving: project.saving,
      notSaved: inWords(project, nameOfProject),
      box: (box) => (
        <ProjectPicker
          value={project.shown}
          none="No project"
          startOpen
          onClose={() => box.done(true)}
          onPick={(next) => project.save(next)}
        />
      ),
    },
    since('added', 'Added', item.createdAt),
    ...(item.status === 'todo' ? [] : [since('since', SINCE_WORDS[item.status], item.statusSince)]),
  ]
}

function useOne<V>(
  item: ReadingItemResponse,
  id: string,
  is: V,
  patch: (value: V) => UpdateReadingItemBody,
  says: (was: V, next: V) => string,
): ValueInPlace<V> {
  const qc = useQueryClient()
  return useThingValue<V>({
    thing: { type: 'reading', id: item.id, title: readingLabel(item) },
    id,
    is,
    says,
    send: async (next, init) => {
      const saved = await patchReadingItem(item.id, patch(next), init)
      qc.setQueryData<ReadingItemResponse[]>(readingKeys.list(false), (all) =>
        all?.map((x) => (x.id === saved.id ? saved : x)),
      )
    },
    awaits: [readingKeys.all],
  })
}
