import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, SessionSummary } from '@shared/agent-host'
import type { TaskSummary } from '@shared/workflow'
import enSidebar from '@shared/locales/en/sidebar.json'

interface RecordedSessionRow {
  sessionId: string
  projectPath: string
  indent?: boolean
  tabStopId: string | null
  sortGroupKey?: string
  onOpen: () => void
}

interface RecordedTaskRow {
  taskId: string
  projectPath: string
  indent?: boolean
  tabStopId: string | null
  sortGroupKey?: string
  onOpen: () => void
}

const recordedRows: RecordedSessionRow[] = []
const recordedTasks: RecordedTaskRow[] = []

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

vi.mock('./task-row', () => ({
  TaskRow: ({
    task,
    tabStopId,
    indent,
    sortGroupKey,
  }: {
    task: TaskSummary
    tabStopId: string | null
    indent?: boolean
    sortGroupKey?: string
  }) => {
    const onOpen = () => {
      openTask(task.id)
    }
    recordedTasks.push({
      taskId: task.id,
      projectPath: task.projectPath,
      indent,
      tabStopId,
      sortGroupKey,
      onOpen,
    })
    return createElement(
      'li',
      {
        'data-task-row': task.id,
        'data-sort-group': sortGroupKey,
      },
      task.title,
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
import { hostGroup, useSessionsStore } from '@renderer/stores/sessions'
import { useTasksStore } from '@renderer/stores/tasks'
import { NO_PROJECT_GROUP, openSession, openTask, useViewStore } from '@renderer/stores/view'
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

function fakeTask(id: string, overrides: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id,
    projectPath: '/work/kettu',
    title: id,
    workflowId: 'wf-1',
    workflowName: 'Workflow',
    status: 'running',
    end: null,
    steps: [],
    at: 1,
    needsYou: false,
    error: false,
    running: false,
    branch: null,
    worktreePath: null,
    agents: [],
    pinnedAt: null,
    archivedAt: null,
    unread: false,
    createdAt: 1,
    updatedAt: 100,
    ...overrides,
  }
}

beforeEach(() => {
  recordedRows.length = 0
  recordedTasks.length = 0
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
          title: 'Background monitor',
          status: 'running',
          phase: 'waiting_background',
          stillRunning: { commands: 0, subagents: 0, monitors: 1, reportsBack: true },
          updatedAt: 400,
        }),
        bgCommand: fakeSession('bgCommand', {
          title: 'Background shell',
          status: 'ready',
          stillRunning: { commands: 1, subagents: 0, reportsBack: true },
          updatedAt: 280,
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

    // Collapsed projects stay marked collapsed and show running/background rows without sort drag or "Show more".
    expect(html).toContain('data-sidebar-group="/work/kettu"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('data-collapsed-running=""')
    expect(recordedRows.map((row) => [row.sessionId, row.indent, row.sortGroupKey])).toEqual([
      ['waitingBg', true, undefined],
      ['run1', true, undefined],
      ['bgCommand', true, undefined],
      ['wait1', true, undefined],
    ])
    // Idle sessions stay hidden; idle collapsed project renders no list.
    expect(html).not.toContain('Idle chat')
    expect(html).toContain('Background monitor')
    expect(html).toContain('Background shell')
    expect(html).not.toContain('Other idle')
    expect(html.match(/class="ui-as-chat-folder__chats"/g)).toHaveLength(1)
    // Folder header does not duplicate indicators for already visible running rows.
    expect(html).not.toContain('session running')
    expect(html).not.toContain('waiting for you')

    // Clicking a running session opens it directly without expanding the collapsed project.
    recordedRows[1]!.onOpen()
    expect(useViewStore.getState().main).toEqual({ kind: 'session', sessionId: 'run1' })
    expect(useViewStore.getState().collapsedProjects['/work/kettu']).toBe(true)

    // Once wait1 and background tasks finish read they retract, while run1 finishing unread stays visible until read.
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
        waitingBg: fakeSession('waitingBg', {
          agentId: 'antigravity',
          title: 'Background monitor',
          status: 'ready',
          phase: null,
          stillRunning: null,
          attention: 'none',
          updatedAt: 540,
        }),
        bgCommand: fakeSession('bgCommand', {
          title: 'Background shell',
          status: 'ready',
          stillRunning: null,
          attention: 'none',
          updatedAt: 530,
        }),
      },
    })
    const afterUnreadHtml = renderToStaticMarkup(createElement(SidebarList))
    expect(recordedRows.map((row) => row.sessionId)).toEqual(['run1'])
    expect(afterUnreadHtml).toContain('Build feature')
    expect(afterUnreadHtml).not.toContain('Approve command')
    expect(afterUnreadHtml).not.toContain('1 unread session')

    // Once run1 is marked read while still open, it stays visible until the user switches away.
    recordedRows.length = 0
    useSessionsStore.setState({
      byId: {
        ...useSessionsStore.getState().byId,
        run1: fakeSession('run1', {
          title: 'Build feature',
          status: 'ready',
          attention: 'none',
          updatedAt: 600,
        }),
      },
    })
    const whileOpenHtml = renderToStaticMarkup(createElement(SidebarList))
    expect(recordedRows.map((row) => row.sessionId)).toEqual(['run1'])
    expect(whileOpenHtml).toContain('Build feature')

    // Once the user switches away while still collapsed, run1 retracts completely.
    recordedRows.length = 0
    useViewStore.setState({ main: { kind: 'launch' } })
    const afterLeaveHtml = renderToStaticMarkup(createElement(SidebarList))
    expect(recordedRows).toEqual([])
    expect(afterLeaveHtml).not.toContain('ui-as-chat-folder__chats')
  })

  it('keeps completed unread sessions and tasks visible while summarizing hidden failed rows on the folder header', () => {
    useProjectsStore.setState({ projects: [fakeProject('/work/kettu', 'Kettu')], loaded: true })
    useSessionsStore.setState({
      byId: {
        run1: fakeSession('run1', {
          title: 'Running session',
          status: 'running',
          phase: 'writing',
          updatedAt: 300,
        }),
        unreadDone: fakeSession('unreadDone', {
          title: 'Unread finished session',
          status: 'ready',
          attention: 'unread',
          updatedAt: 250,
        }),
        hiddenFailed: fakeSession('hiddenFailed', {
          title: 'Hidden failed',
          status: 'failed',
          attention: 'error',
          updatedAt: 200,
        }),
      },
      loaded: true,
    })
    useTasksStore.setState({
      summaries: {
        taskDoneUnread: fakeTask('taskDoneUnread', {
          title: 'Finished unread task',
          status: 'done',
          unread: true,
          updatedAt: 280,
        }),
        taskDoneRead: fakeTask('taskDoneRead', {
          title: 'Finished read task',
          status: 'done',
          unread: false,
          updatedAt: 270,
        }),
        taskStuck: fakeTask('taskStuck', {
          title: 'Stuck task',
          status: 'running',
          error: true,
          running: false,
          unread: true,
          updatedAt: 260,
        }),
      },
    })
    useViewStore.setState({ collapsedProjects: { '/work/kettu': true } })

    const html = renderToStaticMarkup(createElement(SidebarList))
    expect(recordedRows.map((row) => row.sessionId)).toEqual(['run1', 'unreadDone'])
    expect(recordedTasks.map((row) => row.taskId)).toEqual(['taskDoneUnread'])
    expect(html).toContain('Finished unread task')
    expect(html).not.toContain('Finished read task')
    expect(html).not.toContain('Stuck task')
    expect(html).not.toContain('Hidden failed')
    // Hidden failed session + stuck task summarize on the folder header without duplicating running or unread.
    expect(html).toContain('2 sessions with errors')
    expect(html).not.toContain('1 session running')
    expect(html).not.toContain('unread session')

    // Marking the finished task read retracts it automatically.
    recordedRows.length = 0
    recordedTasks.length = 0
    useTasksStore.setState({
      summaries: {
        ...useTasksStore.getState().summaries,
        taskDoneUnread: fakeTask('taskDoneUnread', {
          title: 'Finished unread task',
          status: 'done',
          unread: false,
          updatedAt: 280,
        }),
      },
    })
    const afterTaskReadHtml = renderToStaticMarkup(createElement(SidebarList))
    expect(recordedTasks).toEqual([])
    expect(afterTaskReadHtml).not.toContain('Finished unread task')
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

  it('keeps active and unread projects and tasks under collapsed online host nodes while hiding idle ones and offline hosts', () => {
    const onlineHostId = 'a'.repeat(32)
    const offlineHostId = 'b'.repeat(32)
    const onlineActivePath = onHost(onlineHostId, '/work/online-active')
    const onlineIdlePath = onHost(onlineHostId, '/work/online-idle')
    const offlineActivePath = onHost(offlineHostId, '/work/offline-active')

    useHostsStore.setState({
      status: {
        signedIn: true,
        self: { id: 'self', name: 'Local', platform: 'linux', model: '' },
        hosts: [
          {
            id: onlineHostId,
            name: 'Studio Linux',
            platform: 'linux',
            model: 'Desktop',
            connection: { state: 'online', address: { host: '192.168.1.20', port: 9123 } },
          },
          {
            id: offlineHostId,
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
      projects: [
        fakeProject('/work/local-active', 'LocalActive'),
        fakeProject('/work/local-idle', 'LocalIdle'),
        fakeProject(onlineActivePath, 'OnlineActive'),
        fakeProject(onlineIdlePath, 'OnlineIdle'),
        fakeProject(offlineActivePath, 'OfflineActive'),
      ],
      loaded: true,
    })
    useSessionsStore.setState({
      byId: {
        localRun: fakeSession('localRun', {
          projectPath: '/work/local-active',
          title: 'Local run',
          status: 'running',
          phase: 'writing',
          updatedAt: 500,
        }),
        localIdleInActive: fakeSession('localIdleInActive', {
          projectPath: '/work/local-active',
          title: 'Local idle inside active',
          status: 'ready',
          updatedAt: 600,
        }),
        localOnlyIdle: fakeSession('localOnlyIdle', {
          projectPath: '/work/local-idle',
          title: 'Local only idle',
          status: 'ready',
          updatedAt: 400,
        }),
        onlineUnread: fakeSession('onlineUnread', {
          projectPath: onlineActivePath,
          title: 'Online unread',
          status: 'ready',
          attention: 'unread',
          updatedAt: 450,
        }),
        onlineIdle: fakeSession('onlineIdle', {
          projectPath: onlineIdlePath,
          title: 'Online idle',
          status: 'ready',
          updatedAt: 420,
        }),
        offlineRun: fakeSession('offlineRun', {
          projectPath: offlineActivePath,
          title: 'Offline run',
          status: 'running',
          updatedAt: 700,
        }),
      },
      loaded: true,
    })
    useTasksStore.setState({
      summaries: {
        onlineTaskDoneUnread: fakeTask('onlineTaskDoneUnread', {
          projectPath: onlineActivePath,
          title: 'Online finished task',
          status: 'done',
          unread: true,
          updatedAt: 480,
        }),
      },
    })
    // Collapse all three host sections while leaving individual projects open in collapsedProjects.
    useViewStore.setState({
      collapsedProjects: {
        [hostGroup(null)]: true,
        [hostGroup(onlineHostId)]: true,
        [hostGroup(offlineHostId)]: true,
      },
    })

    const html = renderToStaticMarkup(createElement(SidebarList))

    // Online collapsed hosts keep only active/unread projects and only their active/unread rows.
    expect(html).toContain('data-collapsed-host=""')
    expect(html).toContain('LocalActive')
    expect(html).toContain('OnlineActive')
    expect(html).not.toContain('LocalIdle')
    expect(html).not.toContain('OnlineIdle')
    expect(html).not.toContain('OfflineActive')
    expect(html).not.toContain('Local idle inside active')
    expect(html).not.toContain('Offline run')
    expect(recordedRows.map((row) => [row.sessionId, row.indent, row.sortGroupKey])).toEqual([
      ['localRun', true, undefined],
      ['onlineUnread', true, undefined],
    ])
    expect(recordedTasks.map((row) => [row.taskId, row.indent, row.sortGroupKey])).toEqual([
      ['onlineTaskDoneUnread', true, undefined],
    ])

    // Clicking a visible row under a collapsed host opens it without unfolding the host.
    recordedTasks[0]!.onOpen()
    expect(useViewStore.getState().main).toEqual({
      kind: 'task',
      taskId: 'onlineTaskDoneUnread',
      flow: true,
    })
    expect(useViewStore.getState().collapsedProjects[hostGroup(onlineHostId)]).toBe(true)

    // While onlineTaskDoneUnread is still open, OnlineActive stays visible even after being marked read.
    recordedRows.length = 0
    recordedTasks.length = 0
    useSessionsStore.setState({
      byId: {
        ...useSessionsStore.getState().byId,
        onlineUnread: fakeSession('onlineUnread', {
          projectPath: onlineActivePath,
          title: 'Online unread',
          status: 'ready',
          attention: 'none',
          updatedAt: 450,
        }),
      },
    })
    useTasksStore.setState({
      summaries: {
        onlineTaskDoneUnread: fakeTask('onlineTaskDoneUnread', {
          projectPath: onlineActivePath,
          title: 'Online finished task',
          status: 'done',
          unread: false,
          updatedAt: 480,
        }),
      },
    })
    const whileTaskOpenHtml = renderToStaticMarkup(createElement(SidebarList))
    expect(whileTaskOpenHtml).toContain('OnlineActive')
    expect(recordedRows.map((row) => row.sessionId)).toEqual(['localRun'])
    expect(recordedTasks.map((row) => row.taskId)).toEqual(['onlineTaskDoneUnread'])

    // Once the user navigates away, OnlineActive retracts from under the collapsed host.
    recordedRows.length = 0
    recordedTasks.length = 0
    useViewStore.setState({ main: { kind: 'launch' } })
    const afterLeaveHtml = renderToStaticMarkup(createElement(SidebarList))
    expect(afterLeaveHtml).toContain('LocalActive')
    expect(afterLeaveHtml).not.toContain('OnlineActive')
    expect(recordedRows.map((row) => row.sessionId)).toEqual(['localRun'])
    expect(recordedTasks).toEqual([])
  })

  it('keeps currently open idle conversations visible in both primary and split panes when project or host is collapsed', () => {
    const onlineHostId = 'c'.repeat(32)
    const remotePath = onHost(onlineHostId, '/work/remote-idle')
    useHostsStore.setState({
      status: {
        signedIn: true,
        self: { id: 'self', name: 'Local', platform: 'linux', model: '' },
        hosts: [
          {
            id: onlineHostId,
            name: 'Remote Box',
            platform: 'linux',
            model: 'Desktop',
            connection: { state: 'online', address: { host: '192.168.1.30', port: 9123 } },
          },
        ],
      } as unknown as ReturnType<typeof useHostsStore.getState>['status'],
      kept: [],
    })
    useProjectsStore.setState({
      projects: [
        fakeProject('/work/local-proj', 'LocalProj'),
        fakeProject(remotePath, 'RemoteProj'),
      ],
      loaded: true,
    })
    useSessionsStore.setState({
      byId: {
        openLocal: fakeSession('openLocal', {
          projectPath: '/work/local-proj',
          title: 'Open local idle',
          status: 'ready',
          updatedAt: 300,
        }),
        otherLocal: fakeSession('otherLocal', {
          projectPath: '/work/local-proj',
          title: 'Other local idle',
          status: 'ready',
          updatedAt: 200,
        }),
        openSplitRemote: fakeSession('openSplitRemote', {
          projectPath: remotePath,
          title: 'Open split remote',
          status: 'ready',
          updatedAt: 250,
        }),
      },
      loaded: true,
    })
    useViewStore.setState({
      main: { kind: 'session', sessionId: 'openLocal' },
      layout: {
        focus: 'p1',
        root: {
          kind: 'split',
          id: 'split-1',
          direction: 'row',
          share: 1,
          children: [
            {
              kind: 'pane',
              id: 'p1',
              share: 0.5,
              view: { kind: 'session', sessionId: 'openLocal', projectPath: '/work/local-proj' },
            },
            {
              kind: 'pane',
              id: 'p2',
              share: 0.5,
              view: { kind: 'session', sessionId: 'openSplitRemote', projectPath: remotePath },
            },
          ],
        },
      },
      visiblePanes: ['p1', 'p2'],
      collapsedProjects: {
        [hostGroup(null)]: true,
        [hostGroup(onlineHostId)]: true,
        '/work/local-proj': true,
      },
    })

    const html = renderToStaticMarkup(createElement(SidebarList))
    expect(html).toContain('LocalProj')
    expect(html).toContain('RemoteProj')
    expect(html).toContain('Open local idle')
    expect(html).toContain('Open split remote')
    expect(html).not.toContain('Other local idle')
    expect(recordedRows.map((row) => row.sessionId)).toEqual(['openLocal', 'openSplitRemote'])
  })
})
