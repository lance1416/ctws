import { z } from 'zod'

/** Any text: an address that cannot be fetched is the same 404 as one with no picture. */
export const outsidePictureQuery = z.object({ url: z.string() }).strict()
