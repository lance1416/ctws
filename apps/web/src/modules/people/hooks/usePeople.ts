import { useQuery } from '@tanstack/react-query'
import { space } from '../../../platform/http/space'
import { peopleQuery } from '../api'

/**
 * Everyone, by name: the list other modules pick people from (a meeting's attendees). A team has
 * none of them, and is not asked.
 */
export const usePeople = () => useQuery({ ...peopleQuery(), enabled: !space.team })
