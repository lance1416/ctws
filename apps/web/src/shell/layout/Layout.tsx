import { api, idFrom, projectId as projectIdSchema } from '@ctws/contracts'
import { KeptPlace } from './KeptPlace'
import { PhoneBack } from './PhoneBack'
import { useNoteDrafts } from '../notes'
import { useFollowPlace } from '../deletions'
import { PinLink } from '../webLinks/PinLink'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom'
import { accountIsShown, call } from '../../platform/http/api'
import { goUnasked } from '../../platform/http/leaving'
import {
  forgetLeftTeam,
  isClosed,
  leaveTeamPage,
  leftTeam,
  onOutOfTeam,
  stayOnPage,
  useOutOfTeam,
} from '../../platform/http/outOfTeam'
import { finishValues, finishWrites } from '../../platform/forms/saves'
import { OutOfTeamLine, StaysForText } from '../../platform/ui/OutOfTeam'
import { isLineUnsaved, isTextUnsaved, useTextInBoxes } from '../../platform/ui/unsavedText'
import { useUndo } from '../../platform/ui/undo'
import type { SessionEnded } from '../auth/Login'
import { useForgetAccount } from '../auth/useForgetAccount'
import { useAdoptBrowserTheme, useMe } from '../auth/useMe'
import { ActionsProvider } from '../actions'
import type { Creator } from '../contract'
import { NewContext, rememberKind, type NewHow } from '../creates'
import { FailedForms } from '../../platform/forms/FailedForms'
import { ConnectHere, ConnectProvider, useConnect } from '../connections/ConnectProvider'
import { useJoin } from '../connections/useJoin'
import { DeleteConfirm } from '../../platform/ui/DeleteConfirm'
import { WhyGreyed } from '../../platform/ui/WhyGreyed'
import { lazyPage } from '../../platform/ui/lazyPage'
import { BottomBar } from './BottomBar'
import { KeyboardRow } from './KeyboardRow'
import { StatusBar } from './StatusBar'
import { IconBar } from './IconBar'
import { Inspector } from './Inspector'
import { BackOnline, OfflineLine } from './Online'
import { BackFromNote } from '../webLinks/BackFrom'
import { LeaveGuardContext, type LeaveGuard } from '../../platform/ui/leaveGuard'
import { finishLines } from '../projects/useLineWriter'
import { placeOf } from './places'
import { useRemembered } from './remembered'
import { Shortcuts } from '../shortcuts/Shortcuts'
import { MentionChip } from '../links/MentionChip'
import { MentionContext, type Mention } from '../../platform/notes/mention'
import { OutsidePicturesOffered } from '../../platform/notes/ShowPictures'
import { usePhone } from '../../platform/ui/phone'
import { Waiting } from '../../platform/ui/Waiting'
import { useRegistry } from '../registry'
import { LeaveByContext, SignOutContext, type WayOut } from './signOut'
import { SpaceBar } from './SpaceBar'
import { Sidebar } from './Sidebar'
import { SETTINGS_PATH, SettingsSidebar } from '../settings'
import { RemindProvider, useRemind } from '../reminders/remind'
import { SubjectProvider, useLinkSubject, useSubject } from './subject'
import { FrameTop } from './FrameTop'
import { TopBar } from './TopBar'
import { Unreached } from './Unreached'
import { TrailKeeper } from './useTrail'
import { PageTitle } from './PageTitle'
import { SkipLink } from './SkipLink'
import { useFocusOnArrival } from './useFocusOnArrival'

// Loaded only for a visitor who is not signed in: everyone else never draws it.
const Landing = lazyPage(() => import('../landing').then((m) => m.Landing))

/** The longest signing out waits for the last words written to be saved. */
const LAST_SAVES_MS = 3000
/** How long a question about them still waits for an answer that makes it needless. */
const LATE_SAVES_MS = 600_000

/**
 * The frame, five regions: the top bar; the icon bar; the module's sidebar; the main
 * area; and the inspector, when something is open in it. Below 1280 the sidebar starts hidden
 * and the inspector covers the main area; below 1024 the phone's tab bar stands in for the top
 * bar, the icon bar and the sidebar. The one place that decides what a visitor who is not signed in
 * sees: the front page at `/`, the sign-in page anywhere else.
 */
export function Layout() {
  const forgetAccount = useForgetAccount()
  const me = useMe()
  const { pathname } = useLocation()
  const leaveGuard: LeaveGuard = useRef(null)
  const drafts = useNoteDrafts()
  const [asking, setAsking] = useState<WayOut['unsaved'] | null>(null)
  // The one on the page now: a save that lands late closes no other.
  const asked = useRef<WayOut['unsaved'] | null>(null)
  const ask = (unsaved: WayOut['unsaved'] | null) => {
    asked.current = unsaved
    setAsking(unsaved)
  }
  useTextInBoxes()
  const qc = useQueryClient()
  /** Waits for what is being saved; whether nothing of it is left. */
  const finishAll = useCallback(
    async (most: number, withValues: boolean) => {
      const saved = await Promise.all([
        drafts.finish(most),
        finishLines(most),
        ...(withValues ? [finishValues(most), finishWrites(qc, most)] : []),
      ])
      // A line that was typed and never added has no save to wait for.
      return saved.every(Boolean) && !(withValues && isLineUnsaved())
    },
    [drafts, qc],
  )

  const wasIn = useRef(false)
  if (me.data) wasIn.current = true

  // Once its page is drawn, not as the answer comes: until then a press is still the one before's.
  const account = me.data?.id ?? null
  useLayoutEffect(() => {
    accountIsShown(account)
    return () => accountIsShown(null)
  }, [account])

  const logout = useMutation({
    mutationFn: () => call(api.auth.logout),
    meta: { refresh: false },
    onSuccess: () => {
      forgetAccount()
      // A page that is closed to them would stay so for whoever signs in on it.
      if (isClosed()) goUnasked(() => window.location.replace('/login'))
    },
  })

  // What was typed a moment ago is saved while the session still may be used; what could not be
  // saved asks first, as an open form with unsaved edits does.
  const leaveBy = async ({ go, unsaved, withValues = false }: WayOut) => {
    const withAll = withValues || isClosed()
    // An open form with unsaved edits asks first, and runs this if let go.
    const formAsks = () => leaveGuard.current?.(() => void out(true)) ?? false
    const out = async (isLetGo: boolean) => {
      const isSaved = await finishAll(LAST_SAVES_MS, withAll)
      // One that was on its way then, and was refused, has its words to lose again.
      if (withAll && !isLetGo && formAsks()) return
      if (isSaved) return go()
      ask(unsaved)
      if (!(await finishAll(LATE_SAVES_MS, withAll)) || asked.current !== unsaved) return
      ask(null)
      if (withAll && !isLetGo && formAsks()) return
      go()
    }
    if (!formAsks()) await out(false)
  }
  const signOut = () =>
    void leaveBy({
      go: () => logout.mutate(),
      unsaved: {
        label: 'Sign out',
        message: 'Something you wrote isn’t saved. Signing out discards what isn’t saved.',
        confirm: 'Sign out anyway',
        go: () => logout.mutate(),
      },
    })

  // Out of the page's team: what is on its way is refused first, and a text that is not saved keeps
  // the page.
  useEffect(
    () =>
      onOutOfTeam((team) => {
        void finishAll(LAST_SAVES_MS, true).then(() =>
          // A choice that was refused, such as a colour, is no text: nothing to ask about.
          isTextUnsaved() ? stayOnPage(team) : goUnasked(() => leaveTeamPage(team)),
        )
      }),
    [finishAll],
  )

  if (me.isLoading)
    return (
      <div className="min-h-screen bg-ground p-5">
        <Waiting />
      </div>
    )
  // A server that is down is not a signed-out visitor, so this is not a redirect to /login. Only a
  // first load that failed means there is no app to show; a later failed check keeps the page.
  if (me.isLoadingError) return <Unreached onBack={() => void me.refetch()} />
  // A session that ended under the page comes back to it once signed in again; signing out does not.
  if (!me.data) {
    // Signing out still lands on the sign-in page, wherever it was done.
    if (pathname === '/' && !logout.isSuccess) return <Landing />
    const ended: SessionEnded | undefined = logout.isSuccess
      ? undefined
      : { from: `${pathname}${location.search}`, wasIn: wasIn.current }
    return <Navigate to="/login" replace state={ended} />
  }

  return (
    // Another account, signed in from another tab: every page starts again as its own.
    <SubjectProvider key={me.data.id}>
      <ActionsProvider>
        <RemindProvider>
          <ConnectProvider>
            <OutsidePicturesOffered value={me.data.outsidePictures}>
              <LeaveByContext.Provider value={leaveBy}>
                <Frame leaveGuard={leaveGuard} onLogout={signOut} />
              </LeaveByContext.Provider>
            </OutsidePicturesOffered>
          </ConnectProvider>
          {asking && (
            <DeleteConfirm
              label={asking.label}
              message={asking.message}
              confirm={asking.confirm}
              back="Keep writing"
              busy={false}
              onConfirm={() => {
                ask(null)
                asking.go()
              }}
              onCancel={() => ask(null)}
            />
          )}
        </RemindProvider>
      </ActionsProvider>
    </SubjectProvider>
  )
}

function Frame({ leaveGuard, onLogout }: { leaveGuard: LeaveGuard; onLogout: () => void }) {
  const { pathname } = useLocation()
  useFollowPlace()
  const navigate = useNavigate()
  const [searching, setSearching] = useState(false)
  const [help, setHelp] = useState(false)
  const [pinning, setPinning] = useState(false)
  const [creating, setCreating] = useState<({ creator: Creator } & NewHow) | null>(null)
  // A choice made by hand is kept whatever the width. Else names only where the page beside them
  // keeps its full room: narrower, a note would lose its outline.
  const [barExpanded, setBarExpanded] = useRemembered(
    'ctws:iconbar',
    () => window.matchMedia('(min-width: 1440px)').matches,
  )
  const [sidebarOpen, setSidebarOpen] = useRemembered(
    'ctws:sidebar',
    () => window.matchMedia('(min-width: 1280px)').matches,
  )
  useAdoptBrowserTheme()
  useSayLeftTeam()
  useFocusOnArrival()
  const phone = usePhone()
  const out = useOutOfTeam()
  const place = placeOf(pathname)
  // The settings' sections are their own list, always beside them: the page has nothing else.
  const inSettings = pathname === SETTINGS_PATH || pathname.startsWith(`${SETTINGS_PATH}/`)
  // The pages across kinds have no list beside them unless they bring one: Review's weeks.
  const registry = useRegistry()
  const hasSidebar = place !== null && (place.kind !== null || place.to in registry.pageSidebars)
  const subject = useSubject()
  const linkFrom = useLinkSubject()
  const remind = useRemind()
  const connect = useConnect()
  const join = useJoin()
  // What a New makes on a project page belongs to the project.
  const onProject = useMatch('/projects/:id')
  const projectId = onProject?.params.id ? idFrom(projectIdSchema, onProject.params.id) : null

  const openNew = (creator: Creator, how: NewHow = { opens: false }) => {
    rememberKind(creator.kind)
    // Written about the thing it was asked for from; on a project's page, about the project.
    const about = how.about ?? (subject?.type === 'project' ? subject : null)
    const written = about && creator.on?.(about)
    if (written)
      return navigate(written, {
        state: { on: about.title, ...(how.name ? { name: how.name } : {}) },
      })
    if (creator.Dialog) setCreating({ creator, ...how })
    else if (how.name && creator.startWith) creator.startWith(how.name)
    else if (creator.open?.(how.about ?? subject)) return
    else if (creator.to)
      navigate(typeof creator.to === 'string' ? creator.to : creator.to(subject), {
        state: how.name ? { name: how.name } : null,
      })
  }

  return (
    <SignOutContext.Provider value={onLogout}>
      <TrailKeeper />
      <NewContext.Provider value={openNew}>
        {/* Every note in the app draws its mentions as chips that open the thing. */}
        <MentionContext.Provider value={drawMention}>
          <PageTitle />
          <SkipLink />
          <div className="flex h-dvh flex-col">
            <FrameTop>
              {/* On a phone over the bar: its buttons are what a thumb wants next. */}
              {phone && <OutOfTeamLine />}
              <div className="max-lg:hidden">
                <TopBar
                  onSearch={() => setSearching(true)}
                  onHelp={() => setHelp(true)}
                  onLogout={onLogout}
                />
              </div>
              {phone ? <SpaceBar /> : <OutOfTeamLine />}
            </FrameTop>
            {out && <StaysForText />}
            <OfflineLine />
            <div className="flex min-h-0 flex-1">
              <div className="contents max-lg:hidden">
                <IconBar expanded={barExpanded} setExpanded={setBarExpanded} />
                {inSettings ? (
                  <SettingsSidebar />
                ) : (
                  hasSidebar && sidebarOpen && <Sidebar place={place} />
                )}
              </div>
              <div className="relative flex min-w-0 flex-1">
                {/* The panels (`Inspector`, `DetailPane`) lie over this area's right: it never makes
                room for one. `relative`: what is placed absolutely in here (a screen reader's words)
                scrolls with it, and never stretches the document. */}
                <main
                  id="content"
                  className="relative flex min-w-0 flex-1 flex-col overflow-y-auto bg-ground p-5 has-[[data-thing-bar]]:scroll-pt-16 max-lg:px-4 max-lg:pt-3 max-lg:pb-[calc(5.5rem+env(safe-area-inset-bottom))] max-lg:scroll-pb-[calc(4.5rem+env(safe-area-inset-bottom))] max-lg:in-[:root:has([data-toast])]:pb-[calc(9rem+env(safe-area-inset-bottom))] max-lg:has-[[data-paper]]:bg-panel max-lg:has-[[data-phone-form-bar]]:pt-16 max-lg:has-[[data-phone-form-bar]]:pb-6"
                >
                  <LeaveGuardContext.Provider value={leaveGuard}>
                    <KeptPlace />
                    <PhoneBack />
                    <Outlet />
                    <FailedForms />
                    {creating?.creator.Dialog && (
                      <creating.creator.Dialog
                        // A task made from a thing's page starts in the thing's project.
                        projectId={
                          projectId ??
                          (creating.creator.kind === 'task' ? (subject?.projectId ?? null) : null)
                        }
                        about={creating.about ?? subject}
                        opens={creating.opens}
                        day={creating.day ?? null}
                        name={creating.name ?? null}
                        connects={creating.connects ?? false}
                        onMade={(id) => {
                          const { creator, connects } = creating
                          const about = creating.about ?? subject
                          if (about && (connects || creator.joins?.includes(about.type)))
                            join(about, { type: creator.kind, id })
                        }}
                        onClose={() => setCreating(null)}
                      />
                    )}
                  </LeaveGuardContext.Provider>
                </main>
                <Inspector />
                <BackOnline />
                <BackFromNote />
              </div>
            </div>
            <Shortcuts
              search={searching}
              setSearch={setSearching}
              help={help}
              setHelp={setHelp}
              onSidebar={() => setSidebarOpen(!sidebarOpen)}
              about={linkFrom}
              onLink={() => {
                if (linkFrom) connect(linkFrom)
              }}
              onRemind={remind}
              onNew={openNew}
              onPinLink={() => setPinning(true)}
            />
            <ConnectHere />
            {pinning && <PinLink onClose={() => setPinning(false)} />}
            <StatusBar />
            <BottomBar />
            <KeyboardRow />
            <WhyGreyed />
          </div>
        </MentionContext.Provider>
      </NewContext.Provider>
    </SignOutContext.Provider>
  )
}

/** Says which team was closed to the person, on every page, until they close the line. */
function useSayLeftTeam() {
  const say = useUndo()
  const me = useMe().data
  const account = me?.id
  const teams = me?.teams
  useEffect(() => {
    // Just after a sign-in the teams are not read yet: the person may be in this one again.
    if (!account || !teams) return
    // The next page says it, not the one that is being left.
    if (isClosed()) return
    const team = leftTeam(account)
    if (!team) return
    const forget = () => {
      forgetLeftTeam(account)
      say.stand('team', null)
    }
    // Let in again since.
    if (teams.some((t) => t.id === team.id)) return forget()
    say.stand('team', {
      said:
        team.name === null ? 'You are not in this team.' : `You are not in ${team.name} any more.`,
      action: null,
      close: forget,
    })
  }, [say, account, teams])
  useEffect(() => () => say.stand('team', null), [say])
}

const drawMention = (mention: Mention) => <MentionChip {...mention} />
