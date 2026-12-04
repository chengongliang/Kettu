import { beforeEach, describe, expect, it } from 'vitest'
import type { Project, SessionSummary } from '@shared/agent-host'
import type { BotRequest } from '@shared/bots'
import type { TaskSummary } from '@shared/workflow'
import { onHost } from '@renderer/lib/host-paths'
import { NO_PROJECT_GROUP, PINNED_GROUP } from './view'
import { countBotHistoricalSessions } from './bots'
import {
  archivedBotMainSessions,
  archivedSessions,
  groupSessionTree,
  hasNoProjectSessions,
  hostGroup,
  isCollapsedVisibleRow,
  localHarnessCounts,
  needsYouSummaries,
  needsYouTree,
  pinnedSummaries,
  pinnedTree,
  projectGroupSummaries,
  projectSessionTree,
  projectSummaries,
  reorderRowIds,
  sessionTree,
  sidebarTabStop,
  sortedSidebarRows,
  useSessionsStore,
  visibleOrder,
} from './sessions'

function makeSummary(id: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id,
    agentId: 'claude-code',
    projectPath: '/proj/a',
    acpSessionId: null,
    status: 'ready',
    title: id,
    createdAt: 1,
    updatedAt: 1,
    parentId: null,
    origin: 'user',
    description: null,
    routine: null,
    scratch: false,
    pinnedAt: null,
    archivedAt: null,
    attention: 'none',
    permissionCount: 0,
    missing: false,
    branch: null,
    pr: null,
    cache: null,
    model: null,
    ...overrides,
  }
}

describe('sessions store indexing and deduplication', () => {
  beforeEach(() => {
    useSessionsStore.setState({ byId: {}, loaded: false, error: null })
  })

  it('skips state updates when upsert receives an identical summary', () => {
    const s1 = makeSummary('s1', { updatedAt: 100 })
    useSessionsStore.getState().upsert(s1)
    const before = useSessionsStore.getState().byId

    useSessionsStore.getState().upsert({ ...s1 })
    expect(useSessionsStore.getState().byId).toBe(before)

    useSessionsStore.getState().upsert({ ...s1, updatedAt: 101 })
    expect(useSessionsStore.getState().byId).not.toBe(before)
  })

  it('deduplicates summaries with structurally identical nested fields and detects nested changes', () => {
    const rich = makeSummary('s-rich', {
      status: 'running',
      folders: ['/proj/a', '/proj/b'],
      cache: { lastRequestAt: 1000, ttl: 300_000 },
      activity: {
        entryId: 't1',
        toolKind: 'execute',
        title: 'Run tests',
        detail: 'pnpm test',
        startedAt: 900,
      },
      plan: {
        done: 1,
        total: 3,
        current: { index: 1, text: 'Optimize renderer' },
        lastCompleted: { index: 0, text: 'Profile traces' },
      },
      task: { taskId: 'task-1', stepId: 'step-1', roundId: 'round-1' },
      bot: { botId: 'bot-1', role: 'work', botName: 'Builder', botHandle: 'builder' },
      pr: { number: 42, state: 'open', url: 'https://github.com/a/b/pull/42' },
      prs: [
        {
          url: 'https://github.com/a/b/pull/42',
          owner: 'a',
          repo: 'b',
          number: 42,
          state: 'open',
          failing: false,
        },
      ],
      worktree: {
        path: '/wt/a',
        branch: 'feat/x',
        base: 'main',
        baseOid: 'a'.repeat(40),
        state: 'ready',
      },
      agentWorktree: { path: '/wt/sub', branch: 'sub' },
      lastTurn: { reason: 'end_turn', endedAt: 500 },
      stillRunning: { commands: 1, subagents: 0, reportsBack: true },
    })

    useSessionsStore.getState().upsert(rich)
    const before = useSessionsStore.getState().byId

    // Deep-cloned summary (as arrives over JSON RPC) must keep `byId` stable.
    useSessionsStore.getState().upsert(structuredClone(rich))
    expect(useSessionsStore.getState().byId).toBe(before)

    // Changing a single nested field must update the store.
    const nextPlan = structuredClone(rich)
    nextPlan.plan!.done = 2
    useSessionsStore.getState().upsert(nextPlan)
    const afterPlan = useSessionsStore.getState().byId
    expect(afterPlan).not.toBe(before)
    expect(afterPlan['s-rich']?.plan?.done).toBe(2)

    const nextCache = structuredClone(nextPlan)
    nextCache.cache!.lastRequestAt = 2000
    useSessionsStore.getState().upsert(nextCache)
    expect(useSessionsStore.getState().byId).not.toBe(afterPlan)
  })

  it('indexes projects, scratch hosts, pinned trees, needs-you trees, and harness counts', () => {
    const byId: Record<string, SessionSummary> = {
      p1: makeSummary('p1', { projectPath: '/proj/a', updatedAt: 10 }),
      p2: makeSummary('p2', { projectPath: '/proj/b', updatedAt: 20, status: 'running' }),
      pin: makeSummary('pin', { projectPath: '/proj/a', pinnedAt: 5, updatedAt: 30 }),
      pinChild: makeSummary('pinChild', {
        projectPath: '/proj/a',
        parentId: 'pin',
        updatedAt: 35,
      }),
      errParent: makeSummary('errParent', { projectPath: '/proj/b', updatedAt: 40 }),
      errChild: makeSummary('errChild', {
        projectPath: '/proj/b',
        parentId: 'errParent',
        permissionCount: 2,
        updatedAt: 45,
      }),
      scratch: makeSummary('scratch', {
        projectPath: '/tmp/scratch-1',
        scratch: true,
        agentId: 'codex',
        status: 'awaiting_permission',
        updatedAt: 50,
      }),
    }

    expect(projectSummaries(byId, '/proj/a').map((s) => s.id)).toEqual(['p1', 'pin', 'pinChild'])
    expect(sessionTree(byId, '/proj/a')).toBe(sessionTree(byId, '/proj/a'))
    expect(sessionTree(byId, '/proj/a').map((n) => n.summary.id)).toEqual(['p1'])

    expect(pinnedSummaries(byId).map((s) => s.id)).toEqual(['pin', 'pinChild'])
    expect(pinnedTree(byId)).toBe(pinnedTree(byId))
    expect(pinnedTree(byId).map((n) => n.summary.id)).toEqual(['pin'])

    expect(
      needsYouSummaries(byId)
        .map((s) => s.id)
        .sort(),
    ).toEqual(['errChild', 'errParent'])
    expect(needsYouTree(byId)).toBe(needsYouTree(byId))
    expect(needsYouTree(byId).map((n) => n.summary.id)).toEqual(['errParent'])

    expect(hasNoProjectSessions(byId, null)).toBe(true)
    expect(hasNoProjectSessions(byId, 'remote-host')).toBe(false)

    expect(localHarnessCounts(byId)).toEqual([
      { harnessId: 'claude-code', total: 6, running: 1 },
      { harnessId: 'codex', total: 1, running: 1 },
    ])
  })

  it('incrementally updates SessionIndex on single-session upsert without churning unrelated projects', () => {
    const a1 = makeSummary('a1', { projectPath: '/proj/a', updatedAt: 10, status: 'ready' })
    const b1 = makeSummary('b1', { projectPath: '/proj/b', updatedAt: 20, status: 'ready' })
    useSessionsStore.getState().setAll([a1, b1])

    const before = useSessionsStore.getState().byId
    const bSummariesBefore = projectSummaries(before, '/proj/b')
    const bTreeBefore = sessionTree(before, '/proj/b')
    const countsBefore = localHarnessCounts(before)

    // Updating a1's phase/updatedAt should keep /proj/b references and harness counts identical.
    useSessionsStore.getState().upsert({ ...a1, updatedAt: 50, title: 'Updated A1' })
    const afterTitle = useSessionsStore.getState().byId
    expect(projectSummaries(afterTitle, '/proj/b')).toBe(bSummariesBefore)
    expect(sessionTree(afterTitle, '/proj/b')).toBe(bTreeBefore)
    expect(localHarnessCounts(afterTitle)).toBe(countsBefore)
    expect(projectSummaries(afterTitle, '/proj/a')[0]?.title).toBe('Updated A1')

    // Flipping a1 to running updates harness running count while still preserving /proj/b refs.
    useSessionsStore.getState().upsert({ ...a1, updatedAt: 60, status: 'running' })
    const afterRun = useSessionsStore.getState().byId
    expect(projectSummaries(afterRun, '/proj/b')).toBe(bSummariesBefore)
    expect(sessionTree(afterRun, '/proj/b')).toBe(bTreeBefore)
    expect(localHarnessCounts(afterRun)).toEqual([
      { harnessId: 'claude-code', total: 2, running: 1 },
    ])
  })

  it('fast-paths sidebarTabStop for visible active top-level sessions and respects collapsed groups', () => {
    const a1 = makeSummary('a1', { projectPath: '/proj/a', updatedAt: 10 })
    const pinned1 = makeSummary('pinned1', { projectPath: '/proj/a', pinnedAt: 5, updatedAt: 20 })
    const byId = { a1, pinned1 }
    const projects = [{ path: '/proj/a', name: 'A', addedAt: 1, missing: false, lastOpenedAt: 1 }]
    expect(
      sidebarTabStop(
        {
          main: { kind: 'session', sessionId: 'a1' },
          collapsedProjects: {},
          expandedParents: {},
        },
        byId,
        projects,
      ),
    ).toEqual({ kind: 'session', id: 'a1' })

    // A currently open session stays visible under its collapsed project folder.
    expect(
      sidebarTabStop(
        {
          main: { kind: 'session', sessionId: 'a1' },
          collapsedProjects: { '/proj/a': true },
          expandedParents: {},
        },
        byId,
        projects,
      ),
    ).toEqual({ kind: 'session', id: 'a1' })

    // Collapsing the Pinned section hides pinned rows even while open, falling back to the header.
    expect(
      sidebarTabStop(
        {
          main: { kind: 'session', sessionId: 'pinned1' },
          collapsedProjects: { [PINNED_GROUP]: true },
          expandedParents: {},
        },
        byId,
        projects,
      ),
    ).toEqual({ kind: 'group', key: PINNED_GROUP })
  })

  it('treats waiting_background sessions as not actively running in sidebar trees while preserving process running counts', () => {
    const waiting = makeSummary('agy-1', {
      agentId: 'antigravity',
      projectPath: '/proj/a',
      status: 'running',
      phase: 'waiting_background',
      stillRunning: { commands: 0, subagents: 1, reportsBack: true },
    })
    const byId = { 'agy-1': waiting }
    const [node] = sessionTree(byId, '/proj/a')
    expect(node?.own.running).toBe(false)
    expect(node?.running).toBe(false)
    // Underlying agy prompt is still alive for harness-update guards.
    expect(localHarnessCounts(byId)).toEqual([{ harnessId: 'antigravity', total: 1, running: 1 }])

    // Waking back up into writing restores active running immediately.
    const woken = { ...waiting, phase: 'writing' as const, stillRunning: null }
    const [activeNode] = sessionTree({ 'agy-1': woken }, '/proj/a')
    expect(activeNode?.own.running).toBe(true)
    expect(activeNode?.running).toBe(true)
  })

  it('includes non-empty archived bot_main in archivedSessions and archivedBotMainSessions while hiding empty shells (#3116)', () => {
    const archivedMainOlder = makeSummary('m-old', {
      origin: 'bot_main',
      projectPath: '/userData/bots/bot-1/workspace',
      archivedAt: 100,
      bot: { botId: 'bot-1', role: 'main', botName: 'Lead', botHandle: 'lead' },
    })
    const archivedMainNewer = makeSummary('m-new', {
      origin: 'bot_main',
      projectPath: '/userData/bots/bot-1/workspace',
      archivedAt: 200,
      bot: { botId: 'bot-1', role: 'main', botName: 'Lead', botHandle: 'lead' },
    })
    const archivedMainEmpty = makeSummary('m-empty', {
      origin: 'bot_main',
      projectPath: '/userData/bots/bot-1/workspace',
      archivedAt: 300,
      empty: true,
      bot: { botId: 'bot-1', role: 'main', botName: 'Lead', botHandle: 'lead' },
    })
    const activeMain = makeSummary('m-live', {
      origin: 'bot_main',
      projectPath: '/userData/bots/bot-1/workspace',
      archivedAt: null,
      bot: { botId: 'bot-1', role: 'main', botName: 'Lead', botHandle: 'lead' },
    })
    const otherBotMain = makeSummary('m-other', {
      origin: 'bot_main',
      projectPath: '/userData/bots/bot-2/workspace',
      archivedAt: 250,
      bot: { botId: 'bot-2', role: 'main', botName: 'Other', botHandle: 'other' },
    })
    const archivedWork = makeSummary('w-1', {
      origin: 'bot_work',
      projectPath: '/proj/a',
      archivedAt: 150,
      bot: { botId: 'bot-1', role: 'work', botName: 'Lead', botHandle: 'lead' },
    })

    const byId = {
      [archivedMainOlder.id]: archivedMainOlder,
      [archivedMainNewer.id]: archivedMainNewer,
      [archivedMainEmpty.id]: archivedMainEmpty,
      [activeMain.id]: activeMain,
      [otherBotMain.id]: otherBotMain,
      [archivedWork.id]: archivedWork,
    }

    expect(archivedSessions(byId).map((s) => s.id)).toEqual(['m-other', 'm-new', 'w-1', 'm-old'])
    expect(archivedBotMainSessions(byId, 'bot-1').map((s) => s.id)).toEqual(['m-new', 'm-old'])
  })

  it('drops deleted local bot sessions on setAll refresh while keeping routine/task sessions', () => {
    const routine = makeSummary('r-1', { origin: 'routine' })
    const botMain = makeSummary('bm-1', {
      origin: 'bot_main',
      projectPath: '/userData/bots/bot-1/workspace',
      bot: { botId: 'bot-1', role: 'main' },
    })
    useSessionsStore.setState({ byId: { 'r-1': routine, 'bm-1': botMain }, loaded: true })

    useSessionsStore.getState().setAll([])
    expect(Object.keys(useSessionsStore.getState().byId)).toEqual(['r-1'])
  })

  it('counts Bot historical sessions including work, remote requests, and non-empty main threads', () => {
    const byId: Record<string, SessionSummary> = {
      'm-empty': makeSummary('m-empty', {
        origin: 'bot_main',
        empty: true,
        bot: { botId: 'bot-1', role: 'main' },
      }),
      'm-current': makeSummary('m-current', {
        origin: 'bot_main',
        bot: { botId: 'bot-1', role: 'main' },
      }),
      'm-archived': makeSummary('m-archived', {
        origin: 'bot_main',
        archivedAt: 500,
        bot: { botId: 'bot-1', role: 'main' },
      }),
      'w-local': makeSummary('w-local', {
        origin: 'bot_work',
        bot: { botId: 'bot-1', role: 'work' },
      }),
    }
    const baseReq: BotRequest = {
      id: 'req-1',
      botId: 'bot-1',
      title: 'Task',
      prompt: 'Run',
      source: { kind: 'main' },
      targetHostId: null,
      targetHostName: 'Mac',
      targetPlatform: 'darwin',
      projectPath: '/proj/a',
      projectName: 'a',
      agentId: 'claude-code',
      model: null,
      scope: { level: 'edit', web: true },
      worktree: false,
      branch: null,
      sessionId: 'w-local',
      status: 'delivered',
      summary: null,
      error: null,
      dedupKey: null,
      createdAt: 1,
      updatedAt: 1,
      startedAt: 1,
      endedAt: 2,
      archivedAt: null,
    }
    const requestsById: Record<string, BotRequest> = {
      'req-local-dup': baseReq,
      'req-remote': { ...baseReq, id: 'req-remote', targetHostId: 'host-b', sessionId: 'w-remote' },
      'req-no-session': { ...baseReq, id: 'req-no-session', sessionId: null },
    }
    // 1 local work (deduplicated with req-local-dup) + 1 remote work + 2 non-empty main = 4 (empty main excluded).
    expect(countBotHistoricalSessions('bot-1', byId, requestsById)).toBe(4)
  })

  it('optimistically removes a session tree via deleteNow, suppresses in-flight re-insertion, and restores on failure', () => {
    const parent = makeSummary('p1', { projectPath: '/proj/a', title: 'Parent' })
    const child = makeSummary('c1', { projectPath: '/proj/a', parentId: 'p1', title: 'Child' })
    const sibling = makeSummary('s2', { projectPath: '/proj/a', title: 'Sibling' })
    useSessionsStore.getState().setAll([parent, child, sibling])

    const settle = useSessionsStore.getState().deleteNow('p1')
    // Parent and child leave immediately so sidebar rows collapse without waiting on the host.
    expect(Object.keys(useSessionsStore.getState().byId)).toEqual(['s2'])

    // In-flight summary updates or list refreshes must not flash deleted rows back into the sidebar.
    useSessionsStore.getState().upsert({ ...parent, title: 'Parent updated' })
    useSessionsStore
      .getState()
      .setAll([{ ...parent, title: 'Parent latest' }, { ...child, title: 'Child latest' }, sibling])
    expect(Object.keys(useSessionsStore.getState().byId)).toEqual(['s2'])

    // On failure, rollback restores the latest snapshots for the entire removed tree.
    settle(false)
    expect(Object.keys(useSessionsStore.getState().byId).sort()).toEqual(['c1', 'p1', 's2'])
    expect(useSessionsStore.getState().byId.p1?.title).toBe('Parent latest')
    expect(useSessionsStore.getState().byId.c1?.title).toBe('Child latest')
  })

  it('keeps deleted sessions removed after settle(true) or an earlier session.removed event', () => {
    const s1 = makeSummary('s1', { projectPath: '/proj/a' })
    const s2 = makeSummary('s2', { projectPath: '/proj/a' })
    useSessionsStore.getState().setAll([s1, s2])

    const settleConfirmed = useSessionsStore.getState().deleteNow('s1')
    expect(Object.keys(useSessionsStore.getState().byId)).toEqual(['s2'])
    settleConfirmed(true)
    expect(Object.keys(useSessionsStore.getState().byId)).toEqual(['s2'])

    // If a host session.removed event already confirmed removal, rollback must not resurrect it.
    const settleAfterEvent = useSessionsStore.getState().deleteNow('s2')
    useSessionsStore.getState().remove('s2')
    settleAfterEvent(false)
    expect(useSessionsStore.getState().byId).toEqual({})
  })
})

describe('groupSessionTree', () => {
  const project = (path: string, folders?: string[]): Project => ({
    path,
    name: path,
    missing: false,
    lastOpenedAt: 0,
    ...(folders ? { folders } : {}),
  })
  const sessions = [
    makeSummary('root', { updatedAt: 5 }),
    makeSummary('child-b', { parentId: 'root', createdAt: 3 }),
    makeSummary('child-a', { parentId: 'root', createdAt: 2 }),
    makeSummary('agent', { parentId: 'root', origin: 'subagent', permissionCount: 2 }),
    makeSummary('agent-child', { parentId: 'agent', createdAt: 4, status: 'running' }),
    makeSummary('tie-1', { updatedAt: 3 }),
    makeSummary('tie-2', { updatedAt: 3 }),
    makeSummary('pinned', { pinnedAt: 1 }),
    makeSummary('archived', { archivedAt: 1 }),
    makeSummary('orphan', { parentId: 'elsewhere', updatedAt: 2 }),
    makeSummary('elsewhere', { projectPath: '/proj/b' }),
    makeSummary('extra', { projectPath: '/proj/a-extra', updatedAt: 9 }),
    makeSummary('owned', { projectPath: '/proj/gone', projectOwner: '/proj/a', updatedAt: 7 }),
    makeSummary('scratch-1', { projectPath: '/tmp/s1', scratch: true, updatedAt: 4 }),
    makeSummary('scratch-2', { projectPath: '/tmp/s2', scratch: true, parentId: 'scratch-1' }),
  ]
  const byId = Object.fromEntries(sessions.map((s) => [s.id, s]))
  const asRecord = (list: SessionSummary[]) => Object.fromEntries(list.map((s) => [s.id, s]))

  it('gives the tree of a record of just the group sessions', () => {
    const withoutOwned = asRecord(sessions.filter((s) => s.id !== 'owned'))
    const multi = project('/proj/a', ['/proj/a', '/proj/a-extra'])
    const cases: [Record<string, SessionSummary>, Project | null, Project[]][] = [
      [withoutOwned, project('/proj/a'), [project('/proj/a'), project('/proj/b')]],
      [byId, project('/proj/a'), [project('/proj/a'), project('/proj/b')]],
      [byId, multi, [multi]],
      [byId, null, []],
    ]
    for (const [record, group, all] of cases) {
      const list = projectGroupSummaries(record, group, null, all)
      const expected = group
        ? projectSessionTree(asRecord(list), group, all)
        : sessionTree(asRecord(list), null, null)
      expect(expected.length).toBeGreaterThan(0)
      expect(groupSessionTree(list, group, null, all)).toEqual(expected)
    }
  })

  it('keeps the sessions of another project group out', () => {
    const list = projectGroupSummaries(byId, project('/proj/b'), null, [])
    const tree = groupSessionTree(list, project('/proj/b'), null, [])
    expect(tree.map((node) => node.summary.id)).toEqual(['elsewhere'])
  })
})

describe('session sorting and reordering', () => {
  const sA = makeSummary('s-a', { title: 'Beta', createdAt: 100, updatedAt: 500 })
  const sB = makeSummary('s-b', { title: 'Alpha', createdAt: 300, updatedAt: 200 })
  const sC = makeSummary('s-c', { title: 'Gamma', createdAt: 200, updatedAt: 400 })
  const sNew = makeSummary('s-new', { title: 'Delta', createdAt: 900, updatedAt: 900 })
  const byId = Object.fromEntries([sA, sB, sC].map((s) => [s.id, s]))
  const nodes = sessionTree(byId, '/proj/a')

  it('sorts rows by activity, created date, and natural name', () => {
    expect(sortedSidebarRows(nodes, [], 'activity').map((r) => r.id)).toEqual(['s-a', 's-c', 's-b'])
    expect(sortedSidebarRows(nodes, [], 'created').map((r) => r.id)).toEqual(['s-b', 's-c', 's-a'])
    expect(sortedSidebarRows(nodes, [], 'name', undefined, 'top', 'en').map((r) => r.id)).toEqual([
      's-b',
      's-a',
      's-c',
    ])
  })

  it('keeps custom order stable on activity updates and places new sessions at the top for projects', () => {
    const customOrder = ['s-c', 's-b', 's-a']
    const updatedById = {
      ...byId,
      's-a': { ...sA, updatedAt: 9999 },
      's-new': sNew,
    }
    const updatedNodes = sessionTree(updatedById, '/proj/a')
    expect(
      sortedSidebarRows(updatedNodes, [], 'custom', customOrder, 'top').map((r) => r.id),
    ).toEqual(['s-new', 's-c', 's-b', 's-a'])
  })

  it('appends newly pinned rows at the bottom when the Pinned group uses custom sort', () => {
    const p1 = makeSummary('p1', { pinnedAt: 10, updatedAt: 50 })
    const p2 = makeSummary('p2', { pinnedAt: 20, updatedAt: 90 })
    const p3 = makeSummary('p3', { pinnedAt: 30, updatedAt: 10 })
    const pinNodes = pinnedTree({ p1, p2, p3 })
    expect(
      sortedSidebarRows(pinNodes, [], 'custom', ['p2', 'p1'], 'bottom').map((r) => r.id),
    ).toEqual(['p2', 'p1', 'p3'])
  })

  it('computes reordered IDs and rejects invalid or no-op moves', () => {
    expect(reorderRowIds(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b'])
    expect(reorderRowIds(['a', 'b', 'c'], 'a', 'b', 'after')).toEqual(['b', 'a', 'c'])
    expect(reorderRowIds(['a', 'b', 'c'], 'a', 'b', 'before')).toBeNull()
    expect(reorderRowIds(['a', 'b', 'c'], 'b', 'a', 'after')).toBeNull()
    expect(reorderRowIds(['a', 'b', 'c'], 'a', 'a', 'before')).toBeNull()
    expect(reorderRowIds(['a', 'b', 'c'], 'missing', 'a', 'before')).toBeNull()
  })

  it('reflects project, No project, and Pinned sort modes in visibleOrder', () => {
    const p1 = makeSummary('p1', { pinnedAt: 10, updatedAt: 100 })
    const p2 = makeSummary('p2', { pinnedAt: 20, updatedAt: 300 })
    const np1 = makeSummary('np1', {
      scratch: true,
      projectPath: '/tmp/1',
      createdAt: 10,
      updatedAt: 500,
    })
    const np2 = makeSummary('np2', {
      scratch: true,
      projectPath: '/tmp/2',
      createdAt: 99,
      updatedAt: 100,
    })
    const allById = { ...byId, p1, p2, np1, np2 }
    const proj: Project = {
      path: '/proj/a',
      name: 'a',
      missing: false,
      lastOpenedAt: 0,
      sessionSort: 'custom',
      sessionOrder: ['s-c', 's-a', 's-b'],
    }
    const order = visibleOrder(
      { main: { kind: 'launch' }, collapsedProjects: {}, expandedParents: {} },
      allById,
      [proj],
      {},
      {
        '': {
          pinnedAt: null,
          sessionSort: 'created',
          pinnedSessionSort: 'custom',
          pinnedSessionOrder: ['p2', 'p1'],
        },
      },
    )
    expect(order).toEqual(['p2', 'p1', 'np2', 'np1', 's-c', 's-a', 's-b'])
  })

  it('orders pinned projects and their sessions according to pinnedProjectOrder', () => {
    const sA = makeSummary('sa', { projectPath: '/proj/a', updatedAt: 100 })
    const sB = makeSummary('sb', { projectPath: '/proj/b', updatedAt: 200 })
    const sC = makeSummary('sc', { projectPath: '/proj/c', updatedAt: 300 })
    const projA: Project = {
      path: '/proj/a',
      name: 'a',
      missing: false,
      lastOpenedAt: 0,
      pinnedAt: 10,
    }
    const projB: Project = {
      path: '/proj/b',
      name: 'b',
      missing: false,
      lastOpenedAt: 0,
      pinnedAt: 20,
    }
    const projC: Project = {
      path: '/proj/c',
      name: 'c',
      missing: false,
      lastOpenedAt: 0,
      pinnedAt: 30,
    }
    const order = visibleOrder(
      { main: { kind: 'launch' }, collapsedProjects: {}, expandedParents: {} },
      { sa: sA, sb: sB, sc: sC },
      [projA, projB, projC],
      {},
      {
        '': {
          pinnedAt: null,
          pinnedProjectOrder: ['/proj/b', '/proj/a'],
        },
      },
    )
    expect(order).toEqual(['sb', 'sa', 'sc'])
  })

  it('tracks regeneratingTitles per session and clears entries on remove (#3827)', () => {
    useSessionsStore.setState({ byId: { s1: makeSummary('s1') }, regeneratingTitles: {} })
    const store = useSessionsStore.getState()
    store.setRegeneratingTitle('s1', true)
    expect(useSessionsStore.getState().regeneratingTitles).toEqual({ s1: true })

    // No-op when setting the same state keeps reference stability.
    const refBefore = useSessionsStore.getState().regeneratingTitles
    store.setRegeneratingTitle('s1', true)
    expect(useSessionsStore.getState().regeneratingTitles).toBe(refBefore)

    store.remove('s1')
    expect(useSessionsStore.getState().regeneratingTitles).toEqual({})

    store.setRegeneratingTitle('s2', true)
    store.setRegeneratingTitle('s2', false)
    expect(useSessionsStore.getState().regeneratingTitles).toEqual({})
  })
})

describe('collapsed project running sessions (#4018)', () => {
  const makeTask = (id: string, overrides: Partial<TaskSummary> = {}): TaskSummary => ({
    id,
    projectPath: '/proj/a',
    title: id,
    workflowId: 'wf-1',
    workflowName: 'Workflow',
    status: 'done',
    end: 'done',
    steps: [],
    at: null,
    needsYou: false,
    error: false,
    running: false,
    branch: null,
    worktreePath: null,
    agents: ['claude-code'],
    pinnedAt: null,
    archivedAt: null,
    unread: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  })

  it('keeps running, starting, waiting, background, and completed-unread rows when collapsed', () => {
    const byId: Record<string, SessionSummary> = {
      running: makeSummary('running', { status: 'running', phase: 'writing', updatedAt: 10 }),
      starting: makeSummary('starting', { status: 'starting', updatedAt: 9 }),
      waiting: makeSummary('waiting', {
        status: 'awaiting_permission',
        permissionCount: 1,
        updatedAt: 8,
      }),
      parentWithRunningChild: makeSummary('parentWithRunningChild', {
        status: 'ready',
        updatedAt: 7,
      }),
      runningChild: makeSummary('runningChild', {
        parentId: 'parentWithRunningChild',
        status: 'running',
        phase: null,
        updatedAt: 7,
      }),
      parentWithWaitingSubagent: makeSummary('parentWithWaitingSubagent', {
        status: 'ready',
        updatedAt: 6,
      }),
      waitingSubagent: makeSummary('waitingSubagent', {
        parentId: 'parentWithWaitingSubagent',
        origin: 'subagent',
        status: 'awaiting_permission',
        permissionCount: 1,
        updatedAt: 6,
      }),
      parentWithRunningSubagent: makeSummary('parentWithRunningSubagent', {
        status: 'ready',
        updatedAt: 5.8,
      }),
      runningSubagent: makeSummary('runningSubagent', {
        parentId: 'parentWithRunningSubagent',
        origin: 'subagent',
        status: 'running',
        phase: 'working',
        updatedAt: 5.8,
      }),
      parentWithUnreadChild: makeSummary('parentWithUnreadChild', {
        status: 'ready',
        updatedAt: 5.5,
      }),
      unreadChild: makeSummary('unreadChild', {
        parentId: 'parentWithUnreadChild',
        status: 'ready',
        attention: 'unread',
        updatedAt: 5.5,
      }),
      idle: makeSummary('idle', { status: 'ready', updatedAt: 5 }),
      emptyStillRunning: makeSummary('emptyStillRunning', {
        status: 'ready',
        stillRunning: { commands: 0, subagents: 0, reportsBack: false },
        updatedAt: 4.5,
      }),
      unread: makeSummary('unread', { status: 'ready', attention: 'unread', updatedAt: 4 }),
      unreadOrigin: makeSummary('unreadOrigin', {
        status: 'ready',
        attention: 'unread',
        updatedAt: 3.5,
      }),
      failed: makeSummary('failed', { status: 'failed', attention: 'error', updatedAt: 3 }),
      interrupted: makeSummary('interrupted', {
        status: 'closed',
        interrupted: { at: 100, reason: 'restart' },
        updatedAt: 2,
      }),
      waitingMonitor: makeSummary('waitingMonitor', {
        agentId: 'antigravity',
        status: 'running',
        phase: 'waiting_background',
        stillRunning: { commands: 0, subagents: 0, monitors: 1, reportsBack: true },
        updatedAt: 1.8,
      }),
      bgCommandIdle: makeSummary('bgCommandIdle', {
        status: 'ready',
        stillRunning: { commands: 1, subagents: 0, reportsBack: true },
        updatedAt: 1.5,
      }),
      bgScheduledIdle: makeSummary('bgScheduledIdle', {
        status: 'ready',
        stillRunning: { commands: 0, subagents: 0, scheduled: 1, reportsBack: true },
        updatedAt: 1.2,
      }),
      bgUnnamedIdle: makeSummary('bgUnnamedIdle', {
        status: 'ready',
        stillRunning: { commands: 0, subagents: 0, reportsBack: true, unnamed: true },
        updatedAt: 1.1,
      }),
      waitingBgNoStill: makeSummary('waitingBgNoStill', {
        agentId: 'antigravity',
        status: 'running',
        phase: 'waiting_background',
        stillRunning: null,
        updatedAt: 1,
      }),
    }
    const tasks: TaskSummary[] = [
      makeTask('taskRunning', { status: 'running', running: true, updatedAt: 11 }),
      makeTask('taskWaiting', { status: 'running', needsYou: true, error: false, updatedAt: 10 }),
      makeTask('taskStuck', {
        status: 'running',
        error: true,
        running: false,
        unread: true,
        updatedAt: 9,
      }),
      makeTask('taskDoneUnread', { status: 'done', unread: true, updatedAt: 8.5 }),
      makeTask('taskDroppedUnread', { status: 'dropped', unread: true, updatedAt: 8.2 }),
      makeTask('taskDoneRead', { status: 'done', unread: false, updatedAt: 8.1 }),
      makeTask('taskOriginRunning', {
        status: 'done',
        unread: false,
        from: { sessionId: 'running' },
        updatedAt: 12,
      }),
      makeTask('taskOriginUnread', {
        status: 'done',
        unread: false,
        from: { sessionId: 'unreadOrigin' },
        updatedAt: 3.8,
      }),
    ]
    const rows = sortedSidebarRows(sessionTree(byId, '/proj/a'), tasks, 'activity')
    const kept = rows.filter((row) => isCollapsedVisibleRow(row)).map((r) => r.id)
    expect(kept).toEqual([
      'taskOriginRunning',
      'taskRunning',
      'taskWaiting',
      'starting',
      'taskDoneUnread',
      'taskDroppedUnread',
      'waiting',
      'parentWithRunningChild',
      'parentWithWaitingSubagent',
      'parentWithRunningSubagent',
      'parentWithUnreadChild',
      'unread',
      'taskOriginUnread',
      'waitingMonitor',
      'bgCommandIdle',
      'bgScheduledIdle',
      'bgUnnamedIdle',
      'waitingBgNoStill',
    ])
  })

  it('includes collapsed project running and unread sessions in visibleOrder and sidebarTabStop, then retracts them when read', () => {
    const project: Project = {
      path: '/proj/a',
      name: 'A',
      missing: false,
      lastOpenedAt: 1,
    }
    const pinnedProject: Project = {
      path: '/proj/pinned',
      name: 'Pinned',
      missing: false,
      lastOpenedAt: 1,
      pinnedAt: 10,
    }
    const remoteHostId = 'a'.repeat(32)
    const remotePath = onHost(remoteHostId, '/proj/r')
    const remoteProject: Project = {
      path: remotePath,
      name: 'Remote',
      missing: false,
      lastOpenedAt: 1,
    }
    const byId: Record<string, SessionSummary> = {
      runA: makeSummary('runA', {
        projectPath: '/proj/a',
        status: 'running',
        phase: 'writing',
        updatedAt: 300,
      }),
      idleA: makeSummary('idleA', { projectPath: '/proj/a', status: 'ready', updatedAt: 400 }),
      parentA: makeSummary('parentA', { projectPath: '/proj/a', status: 'ready', updatedAt: 200 }),
      childRunA: makeSummary('childRunA', {
        projectPath: '/proj/a',
        parentId: 'parentA',
        status: 'running',
        updatedAt: 250,
      }),
      scratchRun: makeSummary('scratchRun', {
        projectPath: '/tmp/s1',
        scratch: true,
        status: 'starting',
        updatedAt: 150,
      }),
      scratchIdle: makeSummary('scratchIdle', {
        projectPath: '/tmp/s2',
        scratch: true,
        status: 'ready',
        updatedAt: 160,
      }),
      pinnedProjRun: makeSummary('pinnedProjRun', {
        projectPath: '/proj/pinned',
        status: 'running',
        updatedAt: 500,
      }),
      remoteRun: makeSummary('remoteRun', {
        projectPath: remotePath,
        status: 'running',
        updatedAt: 600,
      }),
    }
    const projects = [project, pinnedProject, remoteProject]
    const collapsedView = {
      main: { kind: 'session' as const, sessionId: 'runA' },
      collapsedProjects: {
        '/proj/a': true as const,
        '/proj/pinned': true as const,
        [NO_PROJECT_GROUP]: true as const,
        [remotePath]: true as const,
      },
      expandedParents: { parentA: true },
      hosts: [null, remoteHostId] as const,
      away: [remoteHostId],
    }

    expect(visibleOrder(collapsedView, byId, projects)).toEqual([
      'pinnedProjRun',
      'scratchRun',
      'runA',
      'parentA',
      'childRunA',
    ])
    // O(1) fast path matches running top-level session under collapsed project.
    expect(sidebarTabStop(collapsedView, byId, projects)).toEqual({
      kind: 'session',
      id: 'runA',
    })
    // Fallback path matches idle parent kept visible by a running sub-session.
    expect(
      sidebarTabStop(
        { ...collapsedView, main: { kind: 'session', sessionId: 'parentA' } },
        byId,
        projects,
      ),
    ).toEqual({ kind: 'session', id: 'parentA' })
    // Offline remote host hides collapsed running sessions.
    expect(
      sidebarTabStop(
        { ...collapsedView, main: { kind: 'session', sessionId: 'remoteRun' } },
        byId,
        projects,
      ),
    ).toEqual({ kind: 'group', key: PINNED_GROUP })

    // Collapsing the Pinned section hides rows of collapsed pinned projects inside it.
    expect(
      visibleOrder(
        {
          ...collapsedView,
          collapsedProjects: { ...collapsedView.collapsedProjects, [PINNED_GROUP]: true },
        },
        byId,
        projects,
      ),
    ).toEqual(['scratchRun', 'runA', 'parentA', 'childRunA'])

    // Once runA finishes as unread while /proj/a stays collapsed, it remains visible until read.
    const unreadProjectById = {
      runA: { ...byId.runA!, status: 'ready' as const, phase: null, attention: 'unread' as const },
      idleA: byId.idleA!,
      parentA: byId.parentA!,
      childRunA: byId.childRunA!,
    }
    expect(
      visibleOrder(
        {
          main: { kind: 'session', sessionId: 'runA' },
          collapsedProjects: { '/proj/a': true },
          expandedParents: {},
        },
        unreadProjectById,
        [project],
      ),
    ).toEqual(['runA', 'parentA'])
    expect(
      sidebarTabStop(
        {
          main: { kind: 'session', sessionId: 'runA' },
          collapsedProjects: { '/proj/a': true },
          expandedParents: {},
        },
        unreadProjectById,
        [project],
      ),
    ).toEqual({ kind: 'session', id: 'runA' })

    // Once runA is marked read while still open, it remains visible under the collapsed project.
    const readProjectById = {
      ...unreadProjectById,
      runA: { ...unreadProjectById.runA, attention: 'none' as const },
    }
    expect(
      visibleOrder(
        {
          main: { kind: 'session', sessionId: 'runA' },
          collapsedProjects: { '/proj/a': true },
          expandedParents: {},
        },
        readProjectById,
        [project],
      ),
    ).toEqual(['runA', 'parentA'])
    expect(
      sidebarTabStop(
        {
          main: { kind: 'session', sessionId: 'runA' },
          collapsedProjects: { '/proj/a': true },
          expandedParents: {},
        },
        readProjectById,
        [project],
      ),
    ).toEqual({ kind: 'session', id: 'runA' })

    // Once the user navigates away from runA while /proj/a stays collapsed, it leaves visibleOrder and Tab stop moves back.
    expect(
      visibleOrder(
        {
          main: { kind: 'launch' },
          collapsedProjects: { '/proj/a': true },
          expandedParents: {},
        },
        readProjectById,
        [project],
      ),
    ).toEqual(['parentA'])
    expect(
      sidebarTabStop(
        {
          main: { kind: 'launch' },
          collapsedProjects: { '/proj/a': true },
          expandedParents: {},
        },
        readProjectById,
        [project],
      ),
    ).toEqual({ kind: 'group', key: '/proj/a' })
  })

  it('keeps active and unread project rows under collapsed online host nodes in visibleOrder and sidebarTabStop', () => {
    const onlineRemote = 'a'.repeat(32)
    const offlineRemote = 'b'.repeat(32)
    const onlineProjPath = onHost(onlineRemote, '/work/online')
    const onlineIdleProjPath = onHost(onlineRemote, '/work/online-idle')
    const offlineProjPath = onHost(offlineRemote, '/work/offline')
    const projects: Project[] = [
      { path: '/proj/local', name: 'Local', missing: false, lastOpenedAt: 1 },
      { path: '/proj/local-idle', name: 'LocalIdle', missing: false, lastOpenedAt: 1 },
      { path: onlineProjPath, name: 'Online', missing: false, lastOpenedAt: 1 },
      { path: onlineIdleProjPath, name: 'OnlineIdle', missing: false, lastOpenedAt: 1 },
      { path: offlineProjPath, name: 'Offline', missing: false, lastOpenedAt: 1 },
    ]
    const byId: Record<string, SessionSummary> = {
      localScratchUnread: makeSummary('localScratchUnread', {
        projectPath: '/tmp/s-unread',
        scratch: true,
        status: 'ready',
        attention: 'unread',
        updatedAt: 500,
      }),
      localScratchIdle: makeSummary('localScratchIdle', {
        projectPath: '/tmp/s-idle',
        scratch: true,
        status: 'ready',
        updatedAt: 600,
      }),
      localRun: makeSummary('localRun', {
        projectPath: '/proj/local',
        status: 'running',
        phase: 'writing',
        updatedAt: 400,
      }),
      localIdleInActiveProject: makeSummary('localIdleInActiveProject', {
        projectPath: '/proj/local',
        status: 'ready',
        updatedAt: 700,
      }),
      localOnlyIdle: makeSummary('localOnlyIdle', {
        projectPath: '/proj/local-idle',
        status: 'ready',
        updatedAt: 300,
      }),
      onlineUnread: makeSummary('onlineUnread', {
        projectPath: onlineProjPath,
        status: 'ready',
        attention: 'unread',
        updatedAt: 450,
      }),
      onlineIdle: makeSummary('onlineIdle', {
        projectPath: onlineIdleProjPath,
        status: 'ready',
        updatedAt: 800,
      }),
      offlineRun: makeSummary('offlineRun', {
        projectPath: offlineProjPath,
        status: 'running',
        updatedAt: 900,
      }),
    }
    const tasks: Record<string, TaskSummary> = {
      onlineTaskDoneUnread: makeTask('onlineTaskDoneUnread', {
        projectPath: onlineProjPath,
        status: 'done',
        unread: true,
        updatedAt: 480,
      }),
      onlineTaskDoneRead: makeTask('onlineTaskDoneRead', {
        projectPath: onlineProjPath,
        status: 'done',
        unread: false,
        updatedAt: 490,
      }),
    }
    const view = {
      main: { kind: 'session' as const, sessionId: 'onlineUnread' },
      collapsedProjects: {
        [hostGroup(null)]: true as const,
        [hostGroup(onlineRemote)]: true as const,
        [hostGroup(offlineRemote)]: true as const,
      },
      expandedParents: {},
      hosts: [null, onlineRemote, offlineRemote] as const,
      away: [offlineRemote],
    }

    expect(visibleOrder(view, byId, projects, tasks)).toEqual([
      'localScratchUnread',
      'localRun',
      'onlineTaskDoneUnread',
      'onlineUnread',
    ])
    // Fast path keeps active/unread session under a collapsed online host.
    expect(sidebarTabStop(view, byId, projects, tasks)).toEqual({
      kind: 'session',
      id: 'onlineUnread',
    })
    // Unread ended task under a collapsed online host stays focusable too.
    expect(
      sidebarTabStop(
        { ...view, main: { kind: 'task', taskId: 'onlineTaskDoneUnread' } },
        byId,
        projects,
        tasks,
      ),
    ).toEqual({ kind: 'session', id: 'onlineTaskDoneUnread' })
    // Currently open idle session under a collapsed online host stays visible and focusable, including split panes.
    expect(
      visibleOrder(
        {
          ...view,
          main: { kind: 'session', sessionId: 'localIdleInActiveProject' },
          openSessionIds: ['onlineIdle'],
        },
        byId,
        projects,
        tasks,
      ),
    ).toEqual([
      'localScratchUnread',
      'localIdleInActiveProject',
      'localRun',
      'onlineTaskDoneUnread',
      'onlineUnread',
      'onlineIdle',
    ])
    expect(
      sidebarTabStop(
        { ...view, main: { kind: 'session', sessionId: 'localIdleInActiveProject' } },
        byId,
        projects,
        tasks,
      ),
    ).toEqual({ kind: 'session', id: 'localIdleInActiveProject' })
    // When not open on screen, idle rows stay hidden and Tab stop falls back to host heading.
    expect(sidebarTabStop({ ...view, main: { kind: 'launch' } }, byId, projects, tasks)).toEqual({
      kind: 'group',
      key: hostGroup(null),
    })
    // Offline collapsed host hides its running sessions even if main points at one.
    expect(
      sidebarTabStop(
        { ...view, main: { kind: 'session', sessionId: 'offlineRun' } },
        byId,
        projects,
        tasks,
      ),
    ).toEqual({ kind: 'group', key: hostGroup(null) })
  })
})
