import type { Mention } from '../../platform/notes/mention'
import { KIND_ICON } from '../../platform/ui/icons'
import { KIND_ON_TINT, KIND_TINT } from '../../platform/ui/kinds'
import { useInspector } from '../layout/inspectorAddress'
import { useInspectorGo } from '../inspector/narrow'
import { useRegistry } from '../registry'

/**
 * A mention in a note, as the app reads it: its kind's icon and the name on its
 * kind's tint, as in Linked; a click opens the thing in the inspector, the page staying put.
 */
export function MentionChip({ type, id, words, line }: Mention) {
  const { show } = useInspector()
  // Inside the inspector it takes the inspector's place, ‹ back to what mentioned it.
  const go = useInspectorGo()
  const Icon = KIND_ICON[type]
  const { MentionMark, TagName } = useRegistry().relationFor(type)
  const icon = <Icon size={12} aria-hidden="true" className="shrink-0" />
  const name = words.replace(/^@/, '')
  return (
    // Its words stand on the line's: it is placed by the space it starts with, not its icon.
    <button
      type="button"
      data-mention={type}
      onClick={() => (go ? go({ type, id }) : show({ type, id }))}
      className={`mx-0.5 inline-flex h-5.5 max-w-full items-center gap-1.25 rounded-control px-1.5 before:-mr-1.25 before:w-0 before:whitespace-pre before:content-['_'] text-meta font-medium hover:underline ${KIND_TINT[type]} ${KIND_ON_TINT[type]}`}
    >
      {MentionMark ? <MentionMark id={id} fallback={icon} /> : icon}
      {TagName && line !== undefined ? (
        <TagName id={id} name={name} line={line} />
      ) : (
        <span className="truncate">{name}</span>
      )}
    </button>
  )
}
