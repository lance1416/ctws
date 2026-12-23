import { OneLine } from '../../platform/ui/OneLine'
import { NameAndFact } from '../../platform/ui/NameAndFact'
import { OpensBeside } from '../inspector/narrow'
import { useRegistry } from '../registry'
import { whyOf } from './Links'
import type { Item } from './useLinked'

/** One linked thing: its title, where it belongs, and the line of why at the end. */
export function LinkedRow({ item }: { item: Item }) {
  const where = useRegistry().relationFor(item.type)
  const Fact = where.Fact
  const why = whyOf(item)
  return (
    <OpensBeside
      thing={{ type: item.type, id: item.id }}
      to={where.to(item.id)}
      data-linked={item.id}
      className="grid min-h-9 max-lg:min-h-11 min-w-0 flex-1 items-center px-3 text-ui text-ink"
    >
      <NameAndFact
        name={
          <>
            <OneLine>{item.title}</OneLine>
            {why && <OneLine className="text-meta text-muted">{why}</OneLine>}
          </>
        }
        fact={Fact && <Fact thing={item} />}
      />
    </OpensBeside>
  )
}
