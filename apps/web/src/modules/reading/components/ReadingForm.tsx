import {
  idFrom,
  personId,
  type ReadingItemResponse,
  type ReadingStatus,
  type UpdateReadingItemBody,
} from '@ctws/contracts'
import { changesOf, type FormSpec } from '../../../platform/forms/kept'
import { orGone } from '../../../platform/forms/saves'
import { type FormSaving, useFormSave, useOpenedForm } from '../../../platform/forms/useKeptForm'
import { problemText } from '../../../platform/http/api'
import { deleteReadingItem, patchReadingItem, readingKeys, readReadingItem } from '../api'
import { READING_STATUS_LABEL, readingLabel } from '../logic/item'
import { ProjectPicker, useEveryProject } from '../../../shell/projects'
import { dayPhrase, ymd } from '../../../platform/time/dates'
import { planChoices, type PlanDay } from '../logic/plans'
import { useTimeZone } from '../../../shell/auth'
import { DangerAction } from '../../../platform/ui/DangerZone'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, type UseFormReturn } from 'react-hook-form'
import { readingBody, readingDefaults, readingForm, type ReadingForm } from '../logic/readingForm'
import { FormBar, saveOnChord, useDestroy } from '../../../shell/detail'
import { goesWords, useGoes } from '../../../shell/links'
import { Field } from '../../../platform/ui/Field'
import { boxed, field, label } from '../../../platform/ui/formStyles'
import { Avatar } from '../../../platform/ui/Avatar'
import { PickOne } from '../../../platform/ui/inline'
import { useNow } from '../../../platform/time/useNow'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { CloseIcon } from '../../../platform/ui/icons'
import { PickThing } from '../../../shell/search'
import { useState, type ReactNode } from 'react'

export const STATUS_CHOICES = (Object.keys(READING_STATUS_LABEL) as ReadingStatus[]).map((s) => ({
  value: s,
  label: READING_STATUS_LABEL[s],
}))

const PLAN_LABELS: Record<PlanDay, string> = {
  today: 'Today',
  tomorrow: 'Tomorrow',
  thisWeek: 'This week',
  nextWeek: 'Next week',
}

const FIELD_ID = {
  title: 'r-title',
  url: 'r-url',
  author: 'r-author',
  status: 'r-status',
  planOn: 'r-plan',
  project: 'r-project',
  recommendedBy: 'r-recommended-by',
}

/** An item's edit: the form, opened on what was typed before or the item, and its save. */
export function useReadingEdit(
  item: ReadingItemResponse,
  onSaved: () => void,
): { form: UseFormReturn<ReadingForm, unknown, UpdateReadingItemBody>; saving: FormSaving } {
  const today = ymd(useNow(), useTimeZone())
  const projects = useEveryProject().data
  const spec: FormSpec<ReadingForm> = {
    fields: [
      { label: 'Title', keys: ['title'], says: (v) => v.title, at: FIELD_ID.title },
      { label: 'Link', keys: ['url'], says: (v) => v.url, at: FIELD_ID.url },
      { label: 'Author', keys: ['author'], says: (v) => v.author, at: FIELD_ID.author },
      {
        label: 'Status',
        keys: ['status'],
        says: (v) => READING_STATUS_LABEL[v.status],
        at: FIELD_ID.status,
      },
      {
        label: 'Finish by',
        keys: ['planOn'],
        says: (v) => (v.planOn ? dayPhrase(v.planOn, today) : 'Not set'),
        at: FIELD_ID.planOn,
      },
      {
        label: 'Projects',
        keys: ['projectId'],
        says: (v) => projects?.find((p) => p.id === v.projectId)?.name ?? 'Not on any project',
        at: FIELD_ID.project,
      },
      {
        label: 'Recommended by',
        keys: ['recommendedBy'],
        says: (v) => v.recommendedBy?.name ?? 'Nobody',
        at: FIELD_ID.recommendedBy,
      },
    ],
    same: { recommendedBy: (a, b) => a?.id === b?.id },
  }
  const opened = useOpenedForm(`reading:edit:${item.id}`, readingDefaults(item), { spec })
  const form = useForm<ReadingForm, unknown, UpdateReadingItemBody>({
    resolver: zodResolver(readingForm),
    defaultValues: opened.values,
  })
  const saving = useFormSave(opened, {
    values: form.watch(),
    set: (part) => form.reset({ ...form.getValues(), ...part }),
    spec,
    name: readingLabel(item),
    read: async () => {
      const now = await orGone(readReadingItem(item.id))
      return now && readingDefaults(now)
    },
    write: async ({ values, opened: was }) => {
      const changes = changesOf(readingBody(values), readingBody(was))
      if (changes) await patchReadingItem(item.id, changes)
    },
    meta: { changes: ['reading'], awaits: [readingKeys.all] },
    saved: onSaved,
  })
  return { form, saving }
}

/** The edit form. The kind is not editable: a link never becomes a book. */
export function ReadingForm({
  item,
  edit: { form, saving },
  onCancel,
}: {
  item: ReadingItemResponse
  edit: ReturnType<typeof useReadingEdit>
  onCancel: () => void
}) {
  const { status, planOn, projectId, recommendedBy } = form.watch()
  const { title: badTitle, url: badUrl } = form.formState.errors
  const dirty = { shouldDirty: true }
  const timeZone = useTimeZone()
  const today = ymd(useNow(), timeZone)

  return (
    <form
      aria-label="Edit reading item"
      onSubmit={form.handleSubmit(() => saving.send())}
      onKeyDown={saveOnChord}
      className="flex flex-col gap-4"
    >
      <div>
        <label htmlFor={FIELD_ID.title} className={label}>
          Title
        </label>
        <input
          id={FIELD_ID.title}
          autoFocus
          {...form.register('title')}
          aria-invalid={badTitle ? true : undefined}
          aria-describedby={badTitle ? 'r-title-why' : undefined}
          placeholder={item.kind === 'link' ? readingLabel({ title: null, url: item.url }) : ''}
          className={`${field} mt-1.5 text-subject`}
        />
        <Why id="r-title-why">{badTitle?.message}</Why>
      </div>

      {item.kind === 'link' ? (
        <div>
          <label htmlFor={FIELD_ID.url} className={label}>
            Link
          </label>
          <input
            id={FIELD_ID.url}
            {...form.register('url')}
            aria-invalid={badUrl ? true : undefined}
            aria-describedby={badUrl ? 'r-url-why' : undefined}
            className={`${field} mt-1.5 text-ui`}
          />
          <Why id="r-url-why">{badUrl?.message}</Why>
        </div>
      ) : (
        <div>
          <label htmlFor={FIELD_ID.author} className={label}>
            Author
          </label>
          <input
            id={FIELD_ID.author}
            {...form.register('author')}
            className={`${field} mt-1.5 text-ui`}
          />
        </div>
      )}

      <div className="@container">
        <div className="grid items-start gap-x-6 gap-y-4 @xl:grid-cols-2 @2xl:grid-cols-3">
          <Field id={FIELD_ID.status} label="Status">
            {/* Framed as a field, so it reads as one to open. */}
            <Boxed>
              <PickOne
                label="Status"
                value={status}
                choices={STATUS_CHOICES}
                onPick={(s) => form.setValue('status', s, dirty)}
              />
            </Boxed>
          </Field>
          <Field id={FIELD_ID.planOn} label="Finish by">
            <Boxed>
              <PickOne
                label="Finish by"
                value={planOn}
                choices={[
                  { value: null, label: 'Not set' },
                  ...planChoices(today, item.planOn, PLAN_LABELS),
                ]}
                onPick={(day) => form.setValue('planOn', day, dirty)}
              />
            </Boxed>
          </Field>
          <Field id={FIELD_ID.project} label="Projects">
            <Boxed>
              <ProjectPicker
                value={projectId}
                onPick={(id) => form.setValue('projectId', id, dirty)}
                none="Not on any project"
              />
            </Boxed>
          </Field>
          <Field id={FIELD_ID.recommendedBy} label="Recommended by">
            <RecommendedBy
              item={item}
              value={recommendedBy}
              onPick={(who) => form.setValue('recommendedBy', who, dirty)}
            />
          </Field>
        </div>
      </div>

      <FormBar busy={saving.busy} failed={saving.error} onCancel={onCancel} title="Edit reading" />
    </form>
  )
}

/** What is wrong with a field, under it. */
const Why = ({ id, children }: { id: string; children: string | undefined }) =>
  children ? (
    <p id={id} role="alert" className="mt-1 text-meta text-stop-t">
      {children}
    </p>
  ) : null

/** A picker drawn as a field. */
const Boxed = ({ children }: { children: ReactNode }) => (
  <div className={`${boxed} flex items-center px-2`}>{children}</div>
)

type Recommender = ReadingForm['recommendedBy']

/**
 * Who recommended it: one person, picked from people only, or nobody. The name is the
 * picker's trigger; the × beside it clears it.
 */
function RecommendedBy({
  item,
  value,
  onPick,
}: {
  item: ReadingItemResponse
  value: Recommender
  onPick: (who: Recommender) => void
}) {
  const [picking, setPicking] = useState(false)
  return (
    <div className="flex min-w-0 items-center gap-1">
      <button
        type="button"
        onClick={() => setPicking(true)}
        aria-label={`Recommended by: ${value?.name ?? 'Nobody'}`}
        className="-mx-1.5 flex h-8 min-w-0 items-center rounded-control px-1.5 text-ui text-ink hover:bg-hover max-lg:min-h-11"
      >
        {/* The person as a tag, their avatar and name, as on the item's page. */}
        {value && <Avatar initials={value.initials} photo={value.avatarId} />}
        <span className={`ml-1.5 truncate ${value ? '' : 'text-muted'}`}>
          {value?.name ?? 'Nobody'}
        </span>
      </button>
      {value && (
        <button
          type="button"
          onClick={() => onPick(null)}
          aria-label="Clear who recommended it"
          title="Clear who recommended it"
          className={ICON_BUTTON}
        >
          <CloseIcon size={14} aria-hidden="true" />
        </button>
      )}
      {picking && (
        <PickThing
          of={{ type: 'reading', id: item.id }}
          title={`Who recommended “${readingLabel(item)}”?`}
          only="person"
          leaveOut={value ? [value.id] : []}
          busy={false}
          error={null}
          onPick={(thing) => {
            if (thing.type !== 'person') return
            onPick({
              id: idFrom(personId, thing.id),
              name: thing.title,
              initials: thing.initials,
              avatarId: thing.avatarId,
            })
            setPicking(false)
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  )
}

export function DeleteReading({
  item,
  onDeleted,
}: {
  item: ReadingItemResponse
  onDeleted: () => void
}) {
  const drop = useDestroy({
    type: 'reading',
    id: item.id,
    remove: () => deleteReadingItem(item.id),
    awaits: [readingKeys.all],
    onDone: onDeleted,
  })
  const taken = useGoes('reading')
  return (
    <>
      <DangerAction
        label={`Delete ${readingLabel(item)}`}
        confirmLabel="Confirm deleting this item"
        // What goes, then what stays.
        message={
          taken.goes === null
            ? null
            : `Delete ${readingLabel(item)}? It goes from your reading.${goesWords(taken.goes)} Notes about it, and the people, tasks and projects it is linked to, stay. This cannot be undone.`
        }
        onAsk={() => taken.ask(item.id)}
        busy={drop.isPending}
        onConfirm={() => drop.mutate()}
      />
      {drop.isError && (
        <p role="alert" className="text-ui text-stop-t">
          {problemText(drop.error)}
        </p>
      )}
    </>
  )
}
