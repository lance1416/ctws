import {
  fileId,
  personId,
  projectId,
  READING_KINDS,
  READING_STATUSES,
  type ReadingItemResponse,
  type UpdateReadingItemBody,
} from '@ctws/contracts'
import { z } from 'zod'
import { NOT_AN_ADDRESS, typedUrl } from '../../../shell/resources'

/**
 * The edit form's fields as typed. The kind is not editable: a link never
 * becomes a book. A link's title can be cleared, and it goes back to showing its address;
 * a book without a title is not a book.
 */
const fields = z
  .object({
    kind: z.enum(READING_KINDS),
    title: z.string(),
    url: z.string(),
    author: z.string(),
    status: z.enum(READING_STATUSES),
    planOn: z.string().nullable(),
    projectId: projectId.nullable(),
    recommendedBy: z
      .object({ id: personId, name: z.string(), initials: z.string(), avatarId: fileId.nullable() })
      .nullable(),
  })
  .refine((v) => v.kind === 'link' || v.title.trim() !== '', {
    path: ['title'],
    message: 'A book needs a title.',
  })
  .refine((v) => v.kind === 'book' || typedUrl(v.url) !== null, {
    path: ['url'],
    message: NOT_AN_ADDRESS,
  })
export type ReadingForm = z.infer<typeof fields>

/** The patch the form's fields make. */
export function readingBody(v: ReadingForm): UpdateReadingItemBody {
  return {
    title: v.title.trim() || null,
    ...(v.kind === 'link' ? { url: typedUrl(v.url)! } : {}),
    ...(v.kind === 'book' ? { author: v.author.trim() || null } : {}),
    status: v.status,
    planOn: v.planOn,
    projectId: v.projectId,
    recommendedById: v.recommendedBy?.id ?? null,
  }
}

/** The form's rule, and the patch it makes. */
export const readingForm = fields.transform(readingBody)

/** The form opened on `item`. */
export const readingDefaults = (item: ReadingItemResponse): ReadingForm => ({
  kind: item.kind,
  title: item.title ?? '',
  url: item.url ?? '',
  author: item.author ?? '',
  status: item.status,
  planOn: item.planOn,
  projectId: item.projectId,
  recommendedBy: item.recommendedBy,
})
