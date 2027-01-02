import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom'
import { space } from '../platform/http/space'
import { SETTINGS_ICON } from '../platform/ui/icons'
import { ymd } from '../platform/time/dates'
import { serverNow } from '../platform/time/serverClock'
import { Login, meQuery, TokenOutOfAddress } from '../shell/auth'
import {
  Layout,
  More,
  MORE_PATH,
  NotInTeam,
  notInTeam,
  RouteError,
  topPage,
  type PageHandle,
} from '../shell/layout'
import { SECTIONS, SETTINGS_PATH, settingsPath } from '../shell/settings'
import {
  archivedProjectsQuery,
  prefetchProject,
  EditProject,
  ProjectPage,
  projectsQuery,
  useNewProjectCrumbs,
  useProjectCrumbs,
} from '../shell/projects'
import { WORKBENCH_PATH } from '../shell/registry'
import { Workbench } from '../shell/workbench'
import { lazyPage } from '../platform/ui/lazyPage'
import { asLoader, landed, queryClient } from './queryClient'
import { registry } from './registry'

// Pages the first page of a visit seldom is, loaded when drawn.
const Settings = lazyPage(() => import('../shell/settings/Settings').then((m) => m.Settings))
const MigrationReport = lazyPage(() =>
  import('../shell/account/MigrationReport').then((m) => m.MigrationReport),
)
const Join = lazyPage(() => import('../shell/teams/Join').then((m) => m.Join))
const Reset = lazyPage(() => import('../shell/auth/Reset').then((m) => m.Reset))
const Calendar = lazyPage(() => import('../shell/calendar/Calendar').then((m) => m.Calendar))
const Projects = lazyPage(() => import('../shell/projects/Projects').then((m) => m.Projects))
const NewProject = lazyPage(() => import('../shell/projects/ProjectForm').then((m) => m.NewProject))

/**
 * A page that says what it will ask for gets a loader that starts it once the session is known:
 * the frame's project lists, then the page's own. It returns at once, so nothing waits on it but
 * the session, which the frame waits on anyway. Otherwise a page's first request would wait for the
 * whole frame to be drawn.
 */
function prefetched(routes: RouteObject[]): RouteObject[] {
  return routes.map((route) => {
    const prefetch = (route.handle as PageHandle | undefined)?.prefetch
    const children = route.children ? prefetched(route.children) : undefined
    return {
      ...route,
      ...(children ? { children } : {}),
      ...(prefetch
        ? {
            loader: async ({ params }) => {
              // The session, read here when it is not in hand yet, is the loader's too.
              const me = await asLoader(() => queryClient.ensureQueryData(meQuery())).catch(
                () => null,
              )
              if (!me) return null
              asLoader(() => {
                void queryClient.prefetchQuery(projectsQuery())
                void queryClient.prefetchQuery(archivedProjectsQuery())
                prefetch({
                  qc: queryClient,
                  params,
                  today: ymd(serverNow(), me.timezone),
                  registry,
                })
              })
              return null
            },
            // Arriving at a page prefetches; a change of its search (`?task=` as a task opens) is
            // not arriving, and prefetching again then would join a read the write in hand has
            // already made stale.
            shouldRevalidate: ({ currentParams, nextParams, currentUrl, nextUrl }) =>
              currentUrl.pathname !== nextUrl.pathname ||
              JSON.stringify(currentParams) !== JSON.stringify(nextParams),
          }
        : {}),
    } as RouteObject
  })
}

export const router = createBrowserRouter(
  prefetched([
    {
      // A throw while drawing shows a way on instead of a blank page: a page's inside the frame,
      // the frame's or sign-in's on its own.
      errorElement: <RouteError alone />,
      children: [
        // Keyed, so nothing but the email goes from one to the other.
        { path: '/login', element: <Login key="login" how="login" /> },
        { path: '/signup', element: <Login key="signup" how="register" /> },
        {
          path: '/join/:token?',
          element: (
            <TokenOutOfAddress to="/join">
              <Join />
            </TokenOutOfAddress>
          ),
        },
        {
          path: '/reset/:token?',
          element: (
            <TokenOutOfAddress to="/reset">
              <Reset />
            </TokenOutOfAddress>
          ),
        },
        {
          // The catch-all is under Layout, so an unknown path is handled like any signed-out visit.
          element: <Layout />,
          children: [
            {
              errorElement: <RouteError />,
              children: [
                { index: true, element: <Workbench />, handle: topPage('Workbench') },
                { path: '/calendar', element: <Calendar />, handle: topPage('Calendar') },
                {
                  path: SETTINGS_PATH,
                  element: <Settings />,
                  handle: topPage('Settings', SETTINGS_ICON.profile),
                },
                {
                  path: `${SETTINGS_PATH}/:section`,
                  element: <Settings />,
                  handle: {
                    ...topPage('Settings', SETTINGS_ICON.profile),
                    title: ({ section }) => SECTIONS.find((s) => s.id === section)?.label ?? null,
                  } satisfies PageHandle,
                },
                {
                  path: `${settingsPath('teams')}/:team`,
                  element: <Settings />,
                  handle: {
                    ...topPage('Settings', SETTINGS_ICON.profile),
                    title: 'Teams',
                  } satisfies PageHandle,
                },
                { path: MORE_PATH, element: <More />, handle: topPage('More') },
                space.team
                  ? { path: '/migration', element: <NotInTeam />, handle: notInTeam }
                  : {
                      path: '/migration',
                      element: <MigrationReport />,
                      handle: {
                        useCrumbs: () => [
                          { label: 'Settings', to: settingsPath('data') },
                          { label: 'Migration report' },
                        ],
                      } satisfies PageHandle,
                    },
                { path: '/projects', element: <Projects />, handle: topPage('Projects') },
                {
                  path: '/projects/new',
                  element: <NewProject />,
                  handle: { useCrumbs: useNewProjectCrumbs } satisfies PageHandle,
                },
                {
                  path: '/projects/:id/edit',
                  element: <EditProject />,
                },
                {
                  path: '/projects/:id',
                  element: <ProjectPage />,
                  handle: {
                    useCrumbs: useProjectCrumbs,
                    prefetch: prefetchProject,
                  } satisfies PageHandle,
                },
                ...registry.routes,
                ...registry.privatePaths.map((path) => ({
                  path,
                  element: <NotInTeam />,
                  handle: notInTeam,
                })),
                // Retired addresses: each goes where its page went.
                { path: '/account', element: <Navigate to={settingsPath('profile')} replace /> },
                { path: '/things', element: <Navigate to={WORKBENCH_PATH} replace /> },
                { path: '/tasks/today', element: <Navigate to="/today" replace /> },
                { path: '/tasks/review', element: <Navigate to="/review" replace /> },
                { path: '*', element: <Navigate to={WORKBENCH_PATH} replace /> },
              ],
            },
          ],
        },
      ],
    },
  ]),
  { basename: space.base },
)

// Each landing hands the page its loader's reads (`landed`), before the page mounts to use them:
// the first, once the first page's loaders are done, and each navigation after.
let landedAt = router.state.initialized ? router.state.location.key : null
if (landedAt !== null) landed()
router.subscribe((state) => {
  if (!state.initialized || state.navigation.state !== 'idle') return
  if (state.location.key === landedAt) return
  landedAt = state.location.key
  landed()
})
