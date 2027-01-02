import { KIND_ICON, PinIcon } from '../../platform/ui/icons'

/** What a line becomes; reading in the private workspace, a pinned link in a team. */
export type Kind = 'task' | 'reading' | 'link'

export const KINDS = {
  task: { label: 'Task', icon: KIND_ICON.task, place: 'Inbox', becomes: 'a task', saved: '' },
  reading: {
    label: 'Reading',
    icon: KIND_ICON.reading,
    /** Where it lands when no project is picked. */
    place: 'To read',
    becomes: 'reading',
    saved: 'Saved as reading.',
  },
  link: {
    label: 'Pinned link',
    icon: PinIcon,
    place: 'Whole team',
    becomes: 'a pinned link',
    saved: 'Saved as a pinned link.',
  },
} satisfies Record<Kind, object>
