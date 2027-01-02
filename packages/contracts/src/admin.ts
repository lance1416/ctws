import { z } from 'zod'
import { userId } from './id'
import { email, newPassword, roleSchema } from './auth'
import { canonicalTimeZone, instant, patchOf } from './common'
import { LIST_PAGE, pageInfo, pageQuery } from './page'

export const adminUser = z.object({
  id: userId,
  email: z.email(),
  role: roleSchema,
  disabledAt: instant.nullable(),
  createdAt: instant,
})

export const userParams = z.object({ id: userId }).strict()

export const adminUserListQuery = z.object(pageQuery(LIST_PAGE)).strict()

export const adminUserListResponse = z.object({ users: z.array(adminUser), page: pageInfo })

export const adminCreateUserBody = z
  .object({
    email,
    password: newPassword,
    timezone: canonicalTimeZone,
    role: roleSchema,
  })
  .strict()

export const adminUpdateUserBody = patchOf({ role: roleSchema, disabled: z.boolean() })

/** The token is in this answer only: the server keeps a hash of it. */
export const resetLinkResponse = z.object({ token: z.string(), expiresAt: instant })

export type AdminUser = z.infer<typeof adminUser>
