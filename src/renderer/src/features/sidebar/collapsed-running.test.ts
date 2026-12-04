import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, SessionSummary } from '@shared/agent-host'
import enSidebar from '@shared/locales/en/sidebar.json'

interface RecordedSessionRow {
  sessionId: string
  projectPath: string
  indent?: boolean
  tabStopId: string | null
  sortGroupKey?: string
  onOpen: () => void
}

const recordedRows: RecordedSessionRow[] = []

function lookup(
  catalog: Record<string, unknown>,
  key: string,
  params?: Record<string, unknown>,
): string {
  const count = typeof params?.count === 'number' ? params.count : undefined
  const candidates =
    count !== undefined ? [count === 1 ? `${key}_one` : `${key}_other`, `${key}_other`, key] : [key]
  for (const candidate of candidates) {
    const value = candidate.split('.').reduce<unknown>((cur, part) => {
      if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
        return (cur as Record<string, unknown>)[part]
      }
      return undefined
    }, catalog)
    if (typeof value === 'string') {
      return value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ''))
    }
  }
  return key
}

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>()
  return {
    ...actual,
    create: ((...args: unknown[]) => {
      const result = (actual.create as (...a: unknown[]) => unknown)(...args)
      if (typeof result === 'function') {
        const hook = result as ((...a: unknown[]) => unknown) & {
          getState?: () => unknown
          getInitialState?: () => unknown
        }
        if (hook.getState) {
          return (selector?: (s: unknown) => unknown) =>
            selector ? selector(hook.getState!()) : hook.getState!()
        }
        return (...innerArgs: unknown[]) => {
          const store = (result as (...a: unknown[]) => unknown)(...innerArgs) as ((
            selector?: (s: unknown) => unknown,
          ) => unknown) & {
            getState: () => unknown
            setState: (...a: unknown[]) => unknown
            subscribe: (...a: unknown[]) => unknown
            getInitialState: () => unknown
          }
          const bound = (selector?: (s: unknown) => unknown) =>
            selector ? selector(store.getState()) : store.getState()
          return Object.assign(bound, store)
        }
      }
      return result
    }) as typeof actual.create,
  }
})

vi.mock('@hugeicons/react', () => ({
  HugeiconsIcon: () => createElement('svg'),
}))

vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}))

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => undefined },
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      lookup(enSidebar as unknown as Record<string, unknown>, key, params),
  }),
}))

vi.mock('@renderer/lib/platform', () => ({
  isMac: true,
  isWeb: false,
  hasBand: false,
  menuCollisionPadding: 8,
  formatShortcut: (shortcut: string) => shortcut.replace('Mod+', '⌘'),
}))

vi.mock('@renderer/lib/storage', () => ({
  readJson: <T>(_key: string, fallback: T): T => fallback,
  writeJson: () => undefined,
}))

vi.mock('@renderer/lib/host', () => ({
  errorMessage: (error: unknown) => String(error),
  host: vi.fn().mockResolvedValue(undefined),
  hostAt: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@renderer/app/actions', () => ({
  newSession: vi.fn(),
}))

vi.mock('@renderer/app/bootstrap', () => ({
  retryHostState: vi.fn(),
}))

vi.mock('@renderer/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  TooltipTrigger: ({
    render,
    children,
  }: {
    render: ReactElement<Record<string, unknown>>
    children?: ReactNode
  }) => {
    if (isValidElement<Record<string, unknown>>(render)) {
      return createElement(render.type, render.props, children)
    }
    return createElement('div', null, children)
  },
  TooltipContent: ({ children }: { children?: ReactNode }) =>
    createElement('div', { 'data-tooltip-content': '' }, children),
}))

vi.mock('@renderer/components/ui/context-menu', () => ({
  ContextMenu: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  ContextMenuTrigger: ({
    render,
    children,
  }: {
    render: ReactElement<Record<string, unknown>>
    children?: ReactNode
  }) => {
    if (isValidElement<Record<string, unknown>>(render)) {
      return createElement(render.type, render.props, children)
    }
    return createElement('div', null, children)
  },
  ContextMenuContent: ({ children }: { children?: ReactNode }) =>
    createElement('div', null, children),
}))

vi.mock('@renderer/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  DropdownMenuTrigger: ({
    render,
    children,
  }: {
    render: ReactElement<Record<string, unknown>>
    children?: ReactNode
  }) => {
    if (isValidElement<Record<string, unknown>>(render)) {
      return createElement(render.type, render.props, children)
    }
    return createElement('div', null, children)
  },
  DropdownMenuContent: ({ children }: { children?: ReactNode }) =>
    createElement('div', null, children),
}))

vi.mock('@renderer/features/shell/glyph', () => ({
  Glyph: ({ icon }: { icon: string }) => createElement('span', { 'data-glyph': icon }),
}))

vi.mock('@renderer/features/account/host-switch', () => ({
  HostSwitchBar: () => null,
}))

vi.mock('./sortable-list', () => ({
  SortableList: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  SortableGroup: ({
    children,
  }: {
    children: (handleRef: (element: Element | null) => void) => ReactNode
  }) =>
    createElement(
      'div',
      null,
      children(() => undefined),
    ),
}))

vi.mock('./session-row', () => ({
  SessionRow: ({
    node,
    tabStopId,
    indent,
    sortGroupKey,
    onOpen: onRowOpen,
  }: {
    node: { summary: SessionSummary }
    tabStopId: string | null
    indent?: boolean
    sortGroupKey?: string
    onOpen?: (summary: SessionSummary) => void
  }) => {
    const onOpen = () => {
      openSession(node.summary.id, node.summary.projectPath)
      onRowOpen?.(node.summary)
    }
    recordedRows.push({
      sessionId: node.summary.id,
      projectPath: node.summary.projectPath,
      indent,
      tabStopId,
      sortGroupKey,
      onOpen,
    })
    return createElement(
      'li',
      {
        'data-session-row': node.summary.id,
        'data-sort-group': sortGroupKey,
      },
      node.summary.title ?? node.summary.id,
    )
  },
}))

vi.mock('./rename-hints', () => ({
  GroupRenameHints: () => null,
}))

vi.mock('./rename-scope', () => ({
  RenameScope: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}))

vi.mock('./host-label', () => ({
  useHostLabel: (hostId: string | null) => (hostId === null ? 'This computer' : hostId),
}))

import { createLayout } from '@renderer/features/split/layout'
import { onHost } from '@renderer/lib/host-paths'
import { useHostsStore } from '@renderer/stores/hosts'
import { useProjectsStore } from '@renderer/stores/projects'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useTasksStore } from '@renderer/stores/tasks'
import { NO_PROJECT_GROUP, openSession, useViewStore } from '@renderer/stores/view'
import { SidebarList } from './app-sidebar'

function fakeProject(path: string, name: string, overrides: Partial<Project> = {}): Project {
  return {
    path,
    name,
    missing: false,
    lastOpenedAt: 1,
    pinnedAt: null,
    archivedAt: null,
    sessionSort: 'activity',
    ...overrides,
  }
}

function fakeSession(id: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id,
    agentId: 'claude-code',
    projectPath: '/work/kettu',
    scratch: false,
    title: id,
    status: 'ready',
    attention: 'none',
    permissionCount: 0,
    createdAt: 1,
    updatedAt: 100,
    parentId: null,
    origin: 'user',
    routine: null,
    description: null,
    missing: false,
    branch: null,
    pr: null,
    cache: null,
    model: null,
    pinnedAt: null,
    archivedAt: null,
    acpSessionId: null,
    ...overrides,
  }
}

beforeEach(() => {
  recordedRows.length = 0
  useSessionsStore.setState({ byId: {}, loaded: true, error: null })
  useProjectsStore.setState({ projects: [], noProjects: {}, loaded: true, error: null })
  useTasksStore.setState({ summaries: {} })
  useHostsStore.setState({ status: null, kept: [] })
  useViewStore.setState({
    main: { kind: 'launch' },
    layout: createLayout(),
    visiblePanes: [],
    searchOpen: false,
    searchInit: null,
    sidebarView: 'projects',
    collapsedProjects: {},
    expandedParents: {},
    allRowsShown: {},
    hostFilter: null,
    hostOrder: [],
    settings: { open: false, section: null, item: null },
  })
})

describe('collapsed project running sessions in SidebarList (#4018)', () => {
  it('keeps running sessions directly under a collapsed project while hiding idle ones, opens on click, and retracts when finished', () => {
    useProjectsStore.setState({
      projects: [fakeProject('/work/kettu', 'Kettu'), fakeProject('/work/idle', 'IdleProj')],
      loaded: true,
    })
    useSessionsStore.setState({
      byId: {
        run1: fakeSession('run1', {
          title: 'Build feature',
          status: 'running',
          phase: 'writing',
          updatedAt: 300,
        }),
        wait1: fakeSession('wait1', {
          title: 'Approve command',
          status: 'awaiting_permission',
          permissionCount: 1,
          updatedAt: 250,
        }),
        idle1: fakeSession('idle1', {
          title: 'Idle chat',
          status: 'ready',
          updatedAt: 500,
        }),
        waitingBg: fakeSession('waitingBg', {
          agentId: 'antigravity',
          title: 'Background timer',
          status: 'running',
          phase: 'waiting_background',
          stillRunning: { commands: 1, subagents: 0, reportsBack: true },
          updatedAt: 400,
        }),
        otherIdle: fakeSession('otherIdle', {
          projectPath: '/work/idle',
          title: 'Other idle',
          status: 'ready',
          updatedAt: 200,
        }),
      },
      loaded: true,
    })
    useViewStore.setState({
      collapsedProjects: { '/work/kettu': true, '/work/idle': true },
    })

    const html = renderToStaticMarkup(createElement(SidebarList))

    // Collapsed projects stay marked collapsed and show running rows without sort drag or "Show more".
    expect(html).toContain('data-sidebar-group="/work/kettu"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('data-collapsed-running=""')
    expect(recordedRows.map((row) => [row.sessionId, row.indent, row.sortGroupKey])).toEqual([
      ['run1', true, undefined],
      ['wait1', true, undefined],
    ])
    // Idle and waiting_background sessions stay hidden; idle collapsed project renders no list.
    expect(html).not.toContain('Idle chat')
    expect(html).not.toContain('Background timer')
    expect(html).not.toContain('Other idle')
    expect(html.match(/class="ui-as-chat-folder__chats"/g)).toHaveLength(1)
    // Folder header does not duplicate indicators for already visible running rows.
    expect(html).not.toContain('session running')
    expect(html).not.toContain('waiting for you')

    // Clicking a running session opens it directly without expanding the collapsed project.
    recordedRows[0]!.onOpen()
    expect(useViewStore.getState().main).toEqual({ kind: 'session', sessionId: 'run1' })
    expect(useViewStore.getState().collapsedProjects['/work/kettu']).toBe(true)

    // Once running sessions finish while still collapsed, they retract and unread shows on the folder header.
    recordedRows.length = 0
    useSessionsStore.setState({
      byId: {
        ...useSessionsStore.getState().byId,
        run1: fakeSession('run1', {
          title: 'Build feature',
          status: 'ready',
          attention: 'unread',
          updatedAt: 600,
        }),
        wait1: fakeSession('wait1', {
          title: 'Approve command',
          status: 'ready',
          attention: 'none',
          updatedAt: 550,
        }),
      },
    })
    const afterDoneHtml = renderToStaticMarkup(createElement(SidebarList))
    expect(recordedRows).toEqual([])
    expect(afterDoneHtml).not.toContain('ui-as-chat-folder__chats')
    expect(afterDoneHtml).toContain('1 unread session')
  })

  it('still summarizes hidden unread sessions on the folder header while showing a running session below', () => {
    useProjectsStore.setState({ projects: [fakeProject('/work/kettu', 'Kettu')], loaded: true })
    useSessionsStore.setState({
      byId: {
        run1: fakeSession('run1', {
          title: 'Running task',
          status: 'running',
          phase: 'writing',
          updatedAt: 300,
        }),
        hiddenUnread: fakeSession('hiddenUnread', {
          title: 'Hidden unread',
          status: 'ready',
          attention: 'unread',
          updatedAt: 200,
        }),
      },
      loaded: true,
    })
    useViewStore.setState({ collapsedProjects: { '/work/kettu': true } })

    const html = renderToStaticMarkup(createElement(SidebarList))
    expect(recordedRows.map((row) => row.sessionId)).toEqual(['run1'])
    expect(html).not.toContain('Hidden unread')
    expect(html).toContain('1 unread session')
    expect(html).not.toContain('1 session running')
  })

  it('shows all running sessions without a Show more button while collapsed, and applies it when expanded', () => {
    useProjectsStore.setState({ projects: [fakeProject('/work/kettu', 'Kettu')], loaded: true })
    const byId: Record<string, SessionSummary> = {}
    for (let i = 1; i <= 7; i++) {
      byId[`r${i}`] = fakeSession(`r${i}`, {
        title: `Run ${i}`,
        status: i <= 6 ? 'running' : 'ready',
        phase: i <= 6 ? 'writing' : null,
        updatedAt: 1000 - i,
      })
    }
    useSessionsStore.setState({ byId, loaded: true })
    useViewStore.setState({ collapsedProjects: { '/work/kettu': true } })

    const collapsedHtml = renderToStaticMarkup(createElement(SidebarList))
    expect(recordedRows.map((row) => row.sessionId)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5', 'r6'])
    expect(collapsedHtml).not.toContain('Show 1 more')

    recordedRows.length = 0
    useViewStore.setState({ collapsedProjects: {} })
    const expandedHtml = renderToStaticMarkup(createElement(SidebarList))
    expect(recordedRows.map((row) => row.sessionId)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5', 'r6'])
    expect(recordedRows[0]!.sortGroupKey).toBe('/work/kettu')
    expect(expandedHtml).toContain('Show 1 more')
  })

  it('works for collapsed No project and collapsed pinned project nodes', () => {
    useProjectsStore.setState({
      projects: [fakeProject('/work/pin', 'PinnedProj', { pinnedAt: 10 })],
      loaded: true,
    })
    useSessionsStore.setState({
      byId: {
        scratchRun: fakeSession('scratchRun', {
          projectPath: '/tmp/s1',
          scratch: true,
          title: 'Scratch run',
          status: 'starting',
          updatedAt: 300,
        }),
        scratchIdle: fakeSession('scratchIdle', {
          projectPath: '/tmp/s2',
          scratch: true,
          title: 'Scratch idle',
          status: 'ready',
          updatedAt: 200,
        }),
        pinnedRun: fakeSession('pinnedRun', {
          projectPath: '/work/pin',
          title: 'Pinned run',
          status: 'running',
          updatedAt: 400,
        }),
        pinnedIdle: fakeSession('pinnedIdle', {
          projectPath: '/work/pin',
          title: 'Pinned idle',
          status: 'ready',
          updatedAt: 100,
        }),
      },
      loaded: true,
    })
    useViewStore.setState({
      collapsedProjects: { '/work/pin': true, [NO_PROJECT_GROUP]: true },
    })

    const html = renderToStaticMarkup(createElement(SidebarList))
    expect(recordedRows.map((row) => row.sessionId)).toEqual(['pinnedRun', 'scratchRun'])
    expect(html).not.toContain('Scratch idle')
    expect(html).not.toContain('Pinned idle')
  })

  it('hides collapsed running sessions for an offline remote host', () => {
    const remoteHostId = 'b'.repeat(32)
    const remotePath = onHost(remoteHostId, '/work/remote')
    useHostsStore.setState({
      status: {
        signedIn: true,
        self: { id: 'self', name: 'Local', platform: 'linux', model: '' },
        hosts: [
          {
            id: remoteHostId,
            name: 'Office Mac',
            platform: 'darwin',
            model: 'MacBookPro',
            connection: { state: 'offline', since: 100 },
          },
        ],
      } as unknown as ReturnType<typeof useHostsStore.getState>['status'],
      kept: [],
    })
    useProjectsStore.setState({
      projects: [fakeProject(remotePath, 'RemoteProj')],
      loaded: true,
    })
    useSessionsStore.setState({
      byId: {
        remoteRun: fakeSession('remoteRun', {
          projectPath: remotePath,
          title: 'Remote run',
          status: 'running',
          updatedAt: 400,
        }),
      },
      loaded: true,
    })
    useViewStore.setState({
      collapsedProjects: { [remotePath]: true },
    })

    const html = renderToStaticMarkup(createElement(SidebarList))
    expect(recordedRows).toEqual([])
    expect(html).not.toContain('Remote run')
    expect(html).not.toContain('ui-as-chat-folder__chats')
  })
})
