import base from './playwright.config'
const wk = !!process.env.WK
export default {
  ...base,
  use: { ...base.use, ...(wk ? {} : { channel: 'chrome' }), video: 'off' as const },
  projects: base.projects!
    .filter((p) => (p.name === 'safari') === wk)
    .map((p) => (wk ? { ...p, testMatch: /\.spec\.ts$/ } : p)),
}
