import { Buffer } from 'node:buffer';

import { createExtensionState } from './extensions.mjs';

const now = () => Date.now();

export function getNow() {
  return now();
}

export function resolveProject(state, directory) {
  if (!directory) return state.project;
  const worktree = state.worktrees.find((entry) => entry.directory === directory);
  if (worktree) return state.projects.find((entry) => entry.id === worktree.projectID);
  const existing = state.projects.find((project) => (project.canonical || project.worktree) === directory);
  if (existing) return existing;
  // Nested paths belong to the checkout they live in, like the real server's
  // git/hg root discovery, instead of becoming projects of their own.
  const nestedWorktree = state.worktrees.find((entry) => directory.startsWith(`${entry.directory}/`));
  if (nestedWorktree) return state.projects.find((entry) => entry.id === nestedWorktree.projectID);
  const nested = state.projects.find((project) => directory.startsWith(`${project.canonical || project.worktree}/`));
  if (nested) return nested;
  if (!directory.startsWith(`${state.rootPath}/`)) return undefined;
  const project = {
    id: `project-added-${state.projects.length}`,
    canonical: directory,
    time: { created: now(), updated: now() },
    sandboxes: [],
  };
  state.projects.push(project);
  return project;
}

// The location the server resolves for a directory: a worktree keeps its own
// directory, nested input reports the owning checkout, and a new top-level
// directory becomes its own project.
export function resolveProjectDirectory(state, directory) {
  if (!directory) return undefined;
  const worktree = state.worktrees.find((entry) => entry.directory === directory);
  if (worktree) return worktree.directory;
  const nestedWorktree = state.worktrees.find((entry) => directory.startsWith(`${entry.directory}/`));
  if (nestedWorktree) return nestedWorktree.directory;
  return resolveProject(state, directory)?.canonical;
}

export function createState(scenario) {
  const rootPath = '/workspace';
  const projectPath = '/workspace/demo-project';
  const project = {
    id: 'project-demo',
    canonical: projectPath,
    time: {
      created: now() - 60_000,
      updated: now() - 30_000,
    },
    sandboxes: [],
  };
  const secondaryProject = {
    ...project,
    id: 'project-secondary',
    canonical: '/workspace/secondary-project',
  };
  // Archived because its folder disappeared; resolving the directory restores it.
  const archivedProject = {
    ...project,
    id: 'project-archived',
    canonical: '/workspace/archived-project',
    time: { ...project.time, archived: now() - 20_000 },
  };

  const state = {
    scenario,
    rootPath,
    project,
    projects: [project, secondaryProject, archivedProject],
    nextSessionId: 1,
    nextMessageId: 1,
    nextPendingId: 1,
    nextPtyId: 1,
    nextWorktreeId: 1,
    nextEventId: 1,
    sseClients: new Set(),
    completionTimers: new Set(),
    workspaceTaskCompleted: false,
    sessions: [],
    messagesBySession: {},
    inboxBySession: {},
    activePromptBySession: {},
    sessionInitializations: {},
    sessionStatuses: {},
    instructionsBySession: {},
    todosBySession: {},
    pendingPermissions: [],
    pendingQuestions: [],
    jobs: [],
    automations: [],
    pluginUpdates: false,
    nextJobId: 1,
    nextAutomationId: 1,
    usageLimits: {
      workspace: { id: 'ws-fake', name: 'Fake Studio', usageURL: 'https://console.example/ws-fake/activity/overview' },
      go: {
        rolling: { percent: 12.5, limited: false, resetsAt: now() + 3_600_000 },
        weekly: { percent: 34, limited: false, resetsAt: now() + 86_400_000 },
        monthly: { percent: 61, limited: false, resetsAt: now() + 7 * 86_400_000 },
      },
      budgets: [{
        id: 'budget-fake', limit: 50, spent: 12.5, scope: 'each', per: 'set', coverage: 'all',
        models: [{ providerID: 'openai', modelID: 'gpt-4.1-mini', name: 'GPT-4.1 mini', spent: 4.25 }],
        vendors: ['OpenAI'], picked: false, shared: false, resetsAt: now() + 7 * 86_400_000,
      }],
    },
    ptys: [],
    worktrees: [],
    mcpStatuses: { filesystem: { status: 'connected' } },
    mcpRuntimeConfigs: { filesystem: { type: 'local', command: ['fake-filesystem'], disabled: false } },
    mcpOauth: {},
    configuredProviderIds: new Set(['openai', ...(scenario === 'reasoning-variants' ? ['opencode'] : [])]),
    // V2 stores credentials as labeled accounts; openai starts with two so
    // account switching/removal is exercised.
    credentials: [
      { id: 'credential-openai', integrationID: 'openai', label: 'Work', active: true, value: { type: 'key', key: 'sk-openai-work' } },
      { id: 'credential-openai-2', integrationID: 'openai', label: 'Personal', active: false, value: { type: 'key', key: 'sk-openai-personal' } },
    ],
    config: {
      model: 'openai/gpt-4.1-mini', providers: { openai: {} },
      permissions: [{ action: '*', resource: '*', effect: 'ask' }],
      agents: { build: {}, general: {} },
      mcp: { servers: { filesystem: { type: 'local', command: ['fake-filesystem'], disabled: false } } },
    },
    diffsByTurn: {},
    integrationAttempts: {},
    authByProvider: {},
    filesByDirectory: {
      // A folder that exists on the server but is not a project. Browsing it
      // must not add it to the project catalog.
      '/workspace/browse-only': {
        'README.md': '# Browse only\n',
        'src/demo.ts': 'export const workspace = "/workspace/browse-only";\n',
      },
    },
    files: {
      'app/(tabs)/index.tsx': 'export default function ChatLandingScreen() {\n  return null;\n}\n',
      'assets/binary.dat': '\0binary',
      'assets/archive.zip': Buffer.from('PK\u0003\u0004fake zip fixture'),
      'assets/pixel.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
      'README.md': '# Demo project\n\nDeterministic fake OpenCode workspace.\n',
      'src/demo.ts': 'export const demo = "OpenCode 1.18.3";\n',
      'src/feature.ts': 'export function feature() {\n  return true;\n}\n',
    },
  };
  state.extensions = createExtensionState(state);
  return state;
}

export function createStateStore(initialScenario) {
  let state = createState(initialScenario);

  return {
    getState() {
      return state;
    },
    resetState(nextScenario) {
      for (const client of state.sseClients) {
        client.end();
      }
      for (const timer of state.completionTimers) {
        clearTimeout(timer);
      }
      state = createState(nextScenario);
      return state;
    },
  };
}
