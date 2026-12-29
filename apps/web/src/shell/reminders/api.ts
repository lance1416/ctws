import { api, type ObjectType, type reminderResponse } from '@ctws/contracts'
import { queryOptions } from '@tanstack/react-query'
import type { z } from 'zod'
import { call } from '../../platform/http/api'

export type Reminder = z.infer<typeof reminderResponse>
/** What a thing's own reminder says: its day and its line. */
export type Set = { onDay: string; why: string | null }
/** The thing a reminder is of. */
export type Reminded = { type: ObjectType; id: string }

export const reminderKeys = {
  all: ['reminders'] as const,
  /** Asked for by the day, so that a page open past midnight asks again. */
  due: (today: string) => ['reminders', 'due', today] as const,
  of: (thing: Reminded) => ['reminders', 'of', thing.type, thing.id] as const,
  calendar: (range: { from: string; to: string }) =>
    ['reminders', 'calendar', range.from, range.to] as const,
}

/** Every reminder whose day has come, oldest day first. */
export const dueRemindersQuery = (today: string) =>
  queryOptions({
    queryKey: reminderKeys.due(today),
    queryFn: async ({ signal }) =>
      (await call(api.reminders.due, { query: { view: 'due' } }, { signal })).reminders,
  })

/** A thing's own reminder, or null. */
export const reminderOfQuery = (thing: Reminded) =>
  queryOptions({
    queryKey: reminderKeys.of(thing),
    queryFn: async ({ signal }): Promise<Set | null> => {
      const { reminder } = await call(api.reminders.of, { params: thing }, { signal })
      return reminder && { onDay: reminder.onDay, why: reminder.why }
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

/** Takes a thing's reminder away. */
export const dismissReminder = (thing: Reminded) => call(api.reminders.dismiss, { params: thing })
