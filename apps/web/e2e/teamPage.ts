import { expect, type Page } from '@playwright/test'
import { joinTeam, makeTeam, nameAccount, registerFreshUser, serverSaysNow, WEB } from './helpers'

// The page of a team in Settings, and a team to open it on.

export const NOW = '2027-01-12T14:20:10Z'
export const NAME = '死亡无效'

export const title = (page: Page) => page.getByRole('heading', { level: 1 })
export const block = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
export const member = (page: Page, name: string) => page.locator('[data-member]', { hasText: name })
export const moreFor = (page: Page, name: string) =>
  page.getByRole('button', { name: `More for ${name}`, exact: true })
export const question = (page: Page) => page.getByRole('alertdialog')
export const foot = (page: Page) => page.locator('[data-toast]')

export type People = { robin: Page; owen: Page; team: string }

/**
 * Robin's team, with Maya in London, Owen in Toronto and 苏晴 in Vancouver; it is a day in January,
 * or what the server says where `now` is null.
 */
export async function aTeam(
  page: Page,
  newPage: () => Promise<Page>,
  now: string | null = NOW,
): Promise<People> {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  const others: Page[] = []
  for (const [name, timezone, joinedAt] of [
    ['Maya Lindqvist', 'Europe/London', '2026-12-04T10:00:00Z'],
    ['Owen Park', 'America/Toronto', '2026-12-06T10:00:00Z'],
    ['苏晴', 'America/Vancouver', '2027-01-08T20:00:00Z'],
  ] as const) {
    const other = await newPage()
    await registerFreshUser(other, '/')
    await nameAccount(other, name)
    const res = await other.request.patch('/api/v1/auth/me', { headers: WEB, data: { timezone } })
    expect(res.status()).toBe(200)
    await joinTeam(other, team, joinedAt)
    others.push(other)
  }
  for (const at of [page, others[1]!]) if (now) await serverSaysNow(at, now)
  return { robin: page, owen: others[1]!, team }
}
