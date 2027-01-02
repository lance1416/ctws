import { resourceLook } from '@ctws/core'
import {
  api,
  idFrom,
  projectId as projectIdSchema,
  taskId as taskIdSchema,
  type ProjectId,
  type WorkspaceId,
} from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { useMatch } from 'react-router-dom'
import { call } from '../../platform/http/api'
import { FormSpace } from '../../platform/http/formSpace'
import { isElsewhere, space } from '../../platform/http/space'
import { refusalText } from '../../platform/http/retry'
import { DialogFooter } from '../../platform/ui/DialogFooter'
import { forgetDraft, keepDraft, keptDraft } from '../../platform/ui/drafts'
import { KIND_ICON } from '../../platform/ui/icons'
import { Modal } from '../../platform/ui/Modal'
import { useInspector } from '../layout/inspectorAddress'
import { inboxOf, ProjectPicker, ProjectSquare, useEveryProject } from '../projects'
import { SavedIn, useGoesTo, useSayInTeam, useWriteIn, workspaceOf } from '../teams/SavedIn'
import { addWebLink, pinOnProject, webLinkKeys } from './api'
import { LinkFields } from './LinkFields'
import { WebLinkIcon } from './WebLinkIcon'

const DRAFT = 'link:new'
type Draft = { url: string; name: string; project: ProjectId | null; team?: WorkspaceId }

/**
 * N L, pin a link, hung where you are. A task open in the inspector takes it in its Web links
 * (Add); a project's page, with nothing in the inspector, pins it in its head at the first free
 * digit (Pin); anywhere else it asks which project to pin it on. In a team a link is for everybody
 * in it, and hangs on the Inbox, unless a project is picked or open. Esc closes and keeps what was
 * typed.
 */
export function PinLink({
  onClose,
  pick = false,
}: {
  onClose: () => void
  /** Always asks for the project: the workbench's pinned links, which pin on one whatever is open. */
  pick?: boolean
}) {
  const inspected = useInspector().open
  const onProject = useMatch('/projects/:id')?.params.id
  const [kept] = useState(() => keptDraft<Draft>(DRAFT))
  /** The team chosen on the private page. */
  const [chosen, setChosen] = useState(kept?.team ?? null)
  const [url, setUrl] = useState(kept?.url ?? '')
  const [name, setName] = useState(kept?.name ?? '')
  const on = !pick && onProject ? idFrom(projectIdSchema, onProject) : null
  // A team always has somewhere to put it, so beside what is open the project is picked already.
  const beside = space.team && inspected && inspected.type !== 'task' ? on : null
  const [picked, setPicked] = useState<ProjectId | null>(kept?.project ?? beside)

  const task = !pick && inspected?.type === 'task' ? idFrom(taskIdSchema, inspected.id) : null
  // What is open settles where it goes.
  const isAsked = !task && (!on || inspected !== null)
  const team = isAsked ? chosen : null
  const goesTo = team ?? space.team
  const { isOut } = useGoesTo(team)
  const sayInTeam = useSayInTeam()
  const writeIn = useWriteIn()
  const projects = useEveryProject(goesTo).data ?? []
  const inbox = goesTo ? inboxOf(projects)?.id : undefined
  const here = team || inspected || on === inbox ? null : on
  const project = here ?? picked ?? inbox ?? null
  const forTeam = !task && project !== null && project === inbox
  const taskTitle = useQuery({
    queryKey: ['task', 'title', task],
    queryFn: ({ signal }) => call(api.tasks.get, { params: { id: task! } }, { signal }),
    enabled: task !== null,
    select: (t) => t.title,
  }).data

  const typed = url.trim()
  const recognised = /^https?:\/\/\S+$/i.test(typed) ? resourceLook(typed) : null
  useEffect(() =>
    keepDraft(
      DRAFT,
      typed !== '' || name.trim() !== ''
        ? { url, name, project: picked, ...(chosen && { team: chosen }) }
        : null,
    ),
  )

  const owner = task
    ? ({ type: 'task', id: task } as const)
    : // Not before it is known whether it is the team's Inbox, which takes a link without a digit.
      project && (!goesTo || inbox) && !isOut
      ? ({ type: 'project', id: project } as const)
      : null
  const save = useMutation({
    mutationFn: async () => {
      const webLink = { url: typed, name: name.trim() || null }
      const how = workspaceOf(team)
      if (task) return (await addWebLink({ type: 'task', id: task }, webLink)).existing
      if (forTeam)
        return (await writeIn(() => addWebLink({ type: 'project', id: project }, webLink, how)))
          .existing
      const made = await writeIn(() => pinOnProject(project!, webLink, how))
      if (!made) throw new Error('Nine are pinned on that project, one for each digit')
      return false
    },
    meta: {
      changes: [owner?.type ?? 'project'],
      awaits: owner ? [webLinkKeys.of(owner), webLinkKeys.pinned] : [],
      ownsError: true,
    },
    onSuccess: (existing) => {
      if (existing) return
      forgetDraft(DRAFT)
      if (isElsewhere(team)) sayInTeam(team, forTeam ? '/' : `/projects/${project}`)
      onClose()
    },
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (recognised && owner && !save.isPending) save.mutate()
  }
  const verb = task ? 'Add' : 'Pin'
  const there = project ? projects.find((p) => p.id === project) : undefined

  return (
    <FormSpace.Provider value={team}>
      <Modal
        title="Pin a link"
        onClose={onClose}
        picker
        unsaved={typed !== '' || name.trim() !== ''}
      >
        <form
          onSubmit={submit}
          noValidate
          aria-label="Pin a link"
          className="flex flex-col gap-2.5 p-3 [--foot:--spacing(3)]"
        >
          <LinkFields
            title="Pin a link"
            about={
              <>
                {isAsked && (
                  <SavedIn
                    value={team}
                    onChange={(next) => {
                      setChosen(next)
                      setPicked(null)
                      save.reset()
                    }}
                  />
                )}
                {/* Where it lands: the task in the inspector, this project, or a choice. */}
                <p
                  data-pin-where
                  className="flex min-w-0 items-center gap-1.5 text-meta text-muted"
                >
                  {task ? (
                    <>
                      <span className="shrink-0">Adds to</span>{' '}
                      <KIND_ICON.task size={14} aria-hidden="true" className="shrink-0 text-task" />
                      <span className="truncate font-medium text-ink">
                        {taskTitle ?? 'this task'}
                      </span>
                    </>
                  ) : here ? (
                    <>
                      <span className="shrink-0">Pins on</span>{' '}
                      {there && <ProjectSquare project={there} />}
                      <span className="truncate font-medium text-ink">
                        {there?.name ?? 'this project'}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="shrink-0">{goesTo ? 'Pins for' : 'Pins on'}</span>{' '}
                      {goesTo ? (
                        <ProjectPicker
                          value={forTeam ? null : picked}
                          onPick={setPicked}
                          none="Whole team"
                          inbox={false}
                        />
                      ) : (
                        <ProjectPicker value={picked} onPick={setPicked} none="Choose a project" />
                      )}
                    </>
                  )}
                </p>
              </>
            }
            url={url}
            setUrl={(next) => {
              setUrl(next)
              save.reset()
            }}
            name={name}
            setName={setName}
            called={recognised?.label ?? ''}
            mark={
              recognised && (
                <span
                  data-recognised
                  title={recognised.source || recognised.label}
                  className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center"
                >
                  <WebLinkIcon url={typed} size={16} />
                </span>
              )
            }
          />
          {save.isError && (
            <p role="alert" className="text-meta text-stop-t">
              {save.error.message.startsWith('Nine')
                ? save.error.message
                : (refusalText(save.error) ??
                  `Couldn’t ${verb.toLocaleLowerCase()} it. What you typed is still here.`)}
            </p>
          )}
          {save.data === true && (
            <p role="status" className="text-meta text-warn-t">
              {forTeam ? 'Already in Pinned links.' : 'Already in Web links.'}
            </p>
          )}
          <DialogFooter
            title="Pin a link"
            submit={verb}
            busy={save.isPending}
            disabled={!recognised || !owner}
            onCancel={() => {
              forgetDraft(DRAFT)
              onClose()
            }}
          />
        </form>
      </Modal>
    </FormSpace.Provider>
  )
}
