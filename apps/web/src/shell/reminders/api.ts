import { api, type ObjectType, type reminderResponse } from '@ctws/contracts'
import { queryOptions } from '@tanstack/react-query'
import type { z } from 'zod'
import { call } from '../../platform/http/api'

export type Reminder = z.infer<typeof reminderResponse>
/** What a thing's own reminder says: its day and its line. */
export type Set = { onDay: string; why: string | null }
/** The thing a reminder is of. */
export type Reminded = { type: ObjectType; id: string }
/** A reminder as it was, to put back. */
export type Kept = Set & { createdAt: string }
export type Own = Kept & { on: Reminded }

export const reminderKeys = {
  all: ['reminders'] as const,
  list: ['reminders', 'list'] as const,
  ofAny: ['reminders', 'of'] as const,
  of: (thing: Reminded) => ['reminders', 'of', thing.type, thing.id] as const,
  calendar: (range: { from: string; to: string }) =>
    ['reminders', 'calendar', range.from, range.to] as const,
}

/** Every reminder, oldest day first: those whose day has come, and those still to come. */
export const remindersQuery = queryOptions({
  queryKey: reminderKeys.list,
  queryFn: async ({ signal }) =>
    (await call(api.reminders.list, { query: { view: 'list' } }, { signal })).reminders,
})

/**
 * A thing's own reminder, or null, with what it was set on, by which it is changed: a thread's may
 * be on any of its messages.
 */
export const reminderOfQuery = (thing: Reminded) =>
  queryOptions({
    queryKey: reminderKeys.of(thing),
    queryFn: async ({ signal }): Promise<Own | null> => {
      const { reminder } = await call(api.reminders.of, { params: thing }, { signal })
      if (!reminder) return null
      const { object, onDay, why, createdAt } = reminder
      return { on: { type: object.type, id: object.id }, onDay, why, createdAt }
    },
  })

/** Reminders on the days they come up on. */
export const reminderEntriesQuery = (range: { from: string; to: string }) =>
  queryOptions({
    queryKey: reminderKeys.calendar(range),
    queryFn: async ({ signal }) =>
      (await call(api.reminders.calendar, { query: { view: 'calendar', ...range } }, { signal }))
        .entries,
  })

/** Brings a thing to Today on `onDay`, replacing the reminder it had. */
export const setReminder = (thing: Reminded, body: Set) =>
  call(api.reminders.set, { params: thing, body })

/** Puts a dismissed reminder back as it was. */
export const restoreReminder = (thing: Reminded, { onDay, why, createdAt }: Kept) =>
  call(api.reminders.restore, {
    params: { type: thing.type, id: thing.id },
    body: { onDay, why, createdAt },
  })

/** Takes a thing's reminder away. */
export const dismissReminder = (thing: Reminded) => call(api.reminders.dismiss, { params: thing })
