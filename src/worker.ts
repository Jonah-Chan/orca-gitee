import type { OrcaWorkerApi } from 'orca/worker'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import * as gitee from './core/index.mjs'
import {
  ensureMcpLauncher, getDefaultBinDir, getDefaultStateDir, shouldPrepareLaunchers, startBridge, type BridgeHandle
} from './bridge'
import type { BridgeStatus, ConnectorSettings } from './protocol'
import { findCurrentBranchPull } from './core/bridge-client.mjs'
import { buildContext, DEFAULT_SETTINGS, dispatchConnectorAction, isLocalWorkspace, MCP_TOOL_COUNT, type ServiceDeps } from './service'
import { workspaceGitContext } from './workspace'

const TOKEN_KEY = 'gitee.token'
let activeBridge: BridgeHandle | null = null
let bridgeSync = Promise.resolve()
let cachedSettings: ConnectorSettings = { ...DEFAULT_SETTINGS }

function normalizeSettings(raw: Record<string, unknown> | undefined): ConnectorSettings {
  const s = raw ?? {}
  const merge = s.defaultMergeMethod
  return {
    defaultMergeMethod: merge === 'squash' || merge === 'rebase' ? merge : 'merge',
    pruneSourceBranch: Boolean(s.pruneSourceBranch),
    closeRelatedIssue: Boolean(s.closeRelatedIssue),
    defaultAgent: typeof s.defaultAgent === 'string' ? s.defaultAgent.trim() : '',
    enableBridge: typeof s.enableBridge === 'boolean' ? s.enableBridge : true,
    injectCliPath: typeof s.injectCliPath === 'boolean' ? s.injectCliPath : true,
    perPage: typeof s.perPage === 'number' && s.perPage >= 10 && s.perPage <= 50 ? Math.floor(s.perPage) : 20
  }
}

async function closeBridge(): Promise<void> {
  if (activeBridge) {
    const handle = activeBridge
    activeBridge = null
    await handle.close()
  }
}

export async function deactivate(): Promise<void> {
  await bridgeSync
  await closeBridge()
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const getToken = async (): Promise<string | null> => {
    try {
      return await orca.secrets.get(TOKEN_KEY)
    } catch {
      throw new Error('无法读取访问令牌，请检查 Orca 插件授权和系统钥匙串。')
    }
  }

  const getSettings = async (): Promise<ConnectorSettings> => {
    if (!orca.grantedCapabilities.includes('settings:own') && !orca.host.has('settings.get')) {
      return cachedSettings
    }
    try {
      const raw = await orca.settings.get()
      cachedSettings = normalizeSettings(raw as Record<string, unknown>)
    } catch {}
    return cachedSettings
  }

  const getBridgeStatus = (): BridgeStatus => {
    if (activeBridge) return activeBridge.status()
    const stateDir = getDefaultStateDir()
    const binDir = getDefaultBinDir(stateDir)
    const isWin = process.platform === 'win32'
    return {
      active: false,
      stateDir,
      socketPath: '',
      cliPath: join(binDir, isWin ? 'orca-gitee.cmd' : 'orca-gitee'),
      mcpLauncherPath: join(stateDir, 'mcp-launcher.mjs'),
      toolCount: MCP_TOOL_COUNT
    }
  }

  const refreshStatusBar = async () => {
    if (!orca.host.has('statusBar.update')) return
    try {
      const ws = await workspaceGitContext(orca.host)
      if (!ws.repository) {
        await orca.host.call('statusBar.update', {
          id: 'gitee-status', text: 'Gitee', icon: 'branch', tone: 'neutral',
          tooltip: 'Gitee 连接器：当前工作区未绑定 Gitee 仓库', visible: true
        })
        return
      }
      const shortRepo = ws.repository.split('/')[1] || ws.repository
      const token = await orca.secrets.get(TOKEN_KEY).catch(() => null)
      let prLabel = ''
      let tone: 'neutral' | 'accent' | 'success' = 'neutral'
      if (ws.currentBranch) {
        const pull = await findCurrentBranchPull(ws.repository, ws.currentBranch, token).catch(() => null)
        if (pull) {
          prLabel = ` PR #${pull.number}`
          tone = 'accent'
        }
      }
      await orca.host.call('statusBar.update', {
        id: 'gitee-status',
        text: `Gitee: ${shortRepo}${prLabel}`,
        icon: 'branch',
        tone,
        tooltip: `${ws.repository}${ws.currentBranch ? ` (${ws.currentBranch})` : ''}${prLabel}`,
        visible: true
      })
    } catch {}
  }

  const deps: ServiceDeps = {
    orca,
    getToken,
    getSettings,
    getBridgeStatus,
    onMutation: (info) => {
      orca.panels.post('gitee.changed', info)
      void refreshStatusBar()
    }
  }

  // Backward-compatible minimal context handler
  orca.panels.handle('gitee.context', async () => {
    try {
      const ws = await workspaceGitContext(orca.host)
      return { repository: ws.repository, hasToken: Boolean(await orca.secrets.get(TOKEN_KEY)) }
    } catch {
      throw new Error('无法读取工作区或访问令牌，请检查 Orca 插件授权、Git 和系统钥匙串。')
    }
  })

  orca.panels.handle('gitee.workspace.context', async (input) => {
    try {
      return await buildContext(deps, Boolean(input?.includeRemote))
    } catch {
      throw new Error('无法读取工作区或访问令牌，请检查 Orca 插件授权、Git 和系统钥匙串。')
    }
  })

  orca.panels.handle('gitee.list', async (input) => {
    const token = await getToken()
    return gitee.listItems(input, token)
  })

  orca.panels.handle('gitee.token', async (input) => {
    if (!input || typeof input.token !== 'string') throw new Error('请输入有效的个人访问令牌。')
    const token = input.token.trim()
    if (token && !/^[\x21-\x7e]+$/.test(token)) throw new Error('个人访问令牌只能包含无空格的 ASCII 可打印字符。')
    let verifiedUser = undefined
    if (token && input.verify === true) {
      try {
        verifiedUser = await gitee.getCurrentUser(token)
      } catch (err) {
        throw new Error(err instanceof Error ? `令牌校验失败，原令牌保持不变：${err.message}` : '令牌无效或已过期，原令牌保持不变。')
      }
    }
    try {
      if (token) {
        const { status } = await orca.host.call('secrets.protection')
        if (status !== 'os-keyring') throw new Error('unavailable')
        await orca.secrets.set(TOKEN_KEY, token)
      } else {
        await orca.secrets.delete(TOKEN_KEY)
      }
    } catch {
      // Host errors can contain supplied values; never forward a secret-store error.
      throw new Error('无法更新访问令牌，请检查 Orca 插件授权并启用系统钥匙串。')
    }
    return input.verify === true ? { hasToken: Boolean(token), user: verifiedUser ?? null } : { hasToken: Boolean(token) }
  })

  const bind = (panelMethod: string, action: string) => {
    orca.panels.handle(panelMethod as never, (input) =>
      dispatchConnectorAction(action, input as Record<string, unknown> | undefined, deps) as never
    )
  }

  bind('gitee.auth.status', 'auth.status')
  bind('gitee.bridge.info', 'bridge.info')
  bind('gitee.repos.list', 'repo.list')
  bind('gitee.repo.info', 'repo.info')
  bind('gitee.repo.branch.create', 'branches.create')
  bind('gitee.repo.release.create', 'releases.create')
  bind('gitee.issues.list', 'issues.list')
  bind('gitee.issues.detail', 'issues.detail')
  bind('gitee.issues.create', 'issues.create')
  bind('gitee.issues.update', 'issues.update')
  bind('gitee.issues.comment.create', 'issues.comments.create')
  bind('gitee.issues.comment.update', 'issues.comments.update')
  bind('gitee.issues.comment.delete', 'issues.comments.delete')
  bind('gitee.issues.labels.set', 'issues.labels.set')
  bind('gitee.pulls.list', 'pulls.list')
  bind('gitee.pulls.detail', 'pulls.detail')
  bind('gitee.pulls.create', 'pulls.create')
  bind('gitee.pulls.update', 'pulls.update')
  bind('gitee.pulls.merge', 'pulls.merge')
  bind('gitee.pulls.review', 'pulls.review')
  bind('gitee.pulls.test', 'pulls.test')
  bind('gitee.pulls.comment.create', 'pulls.comments.create')
  bind('gitee.pulls.comment.update', 'pulls.comments.update')
  bind('gitee.pulls.comment.delete', 'pulls.comments.delete')
  bind('gitee.pulls.comment.resolve', 'pulls.comments.resolve')
  bind('gitee.pulls.reviewers', 'pulls.reviewers')
  bind('gitee.pulls.labels.set', 'pulls.labels.set')
  bind('gitee.workspace.createFromIssue', 'workspace.createFromIssue')
  bind('gitee.workspace.reviewPull', 'workspace.reviewPull')

  orca.commands.register('gitee.status', async () => {
    const ctx = await buildContext(deps, true)
    if (!ctx.repository) return '当前工作区未检测到 Gitee 仓库。'
    const parts = [
      `仓库: ${ctx.repository}`,
      ctx.currentBranch ? `分支: ${ctx.currentBranch}` : '',
      ctx.user ? `账号: @${ctx.user.login}` : ctx.hasToken ? '令牌: 已配置' : '令牌: 未配置（匿名只读）',
      ctx.currentBranchPr ? `当前分支 PR: #${ctx.currentBranchPr.number} ${ctx.currentBranchPr.title}` : ''
    ].filter(Boolean)
    return parts.join(' | ')
  })

  orca.commands.register('gitee.pr.create', async (args) => {
    if (args && typeof args === 'object' && 'title' in args) {
      return dispatchConnectorAction('pulls.create', args as Record<string, unknown>, deps)
    }
    orca.panels.post('gitee.navigate', { view: 'create-pr' })
    return '已向打开的 Gitee 面板发送创建请求。如果面板尚未打开，请打开右侧栏 Gitee 面板并选择“创建 Pull Request”。'
  })

  orca.commands.register('gitee.issue.create', async (args) => {
    if (args && typeof args === 'object' && 'title' in args) {
      return dispatchConnectorAction('issues.create', args as Record<string, unknown>, deps)
    }
    orca.panels.post('gitee.navigate', { view: 'create-issue' })
    return '已向打开的 Gitee 面板发送创建请求。如果面板尚未打开，请打开右侧栏 Gitee 面板并选择“新建 Issue”。'
  })

  orca.commands.register('gitee.auth.status', async () => {
    const res = await dispatchConnectorAction('auth.status', undefined, deps) as {
      hasToken: boolean; user: { login: string; name: string } | null
    }
    if (!res.hasToken) return '尚未保存 Gitee 私人令牌，可在 Gitee 面板的“连接与设置”中配置。'
    return res.user ? `已认证 Gitee 账号：@${res.user.login} (${res.user.name})` : '令牌已保存，但无法验证用户信息。'
  })

  orca.commands.register('gitee.bridge.info', async () => {
    return getBridgeStatus()
  })

  orca.events.on('workspace.changed', async () => {
    await refreshStatusBar()
  })

  orca.hooks.on('agent.launch.before', async (event, next) => {
    if (!cachedSettings.injectCliPath || !event.workspaceId) return next()
    const { workspaces } = await orca.host.call('workspace.list')
    // Terminal hooks can carry the raw worktree ID while workspace.list returns its identity ID.
    const workspace = workspaces.find(row => row.id === event.workspaceId ||
      (row.projectId && `${row.projectId}::${row.path}` === event.workspaceId))
    if (!workspace || !isLocalWorkspace(workspace)) return next()
    const stateDir = activeBridge?.status().stateDir ?? getDefaultStateDir()
    const binDir = activeBridge ? activeBridge.binDir : getDefaultBinDir(stateDir)
    const cliPath = join(binDir, process.platform === 'win32' ? 'orca-gitee.cmd' : 'orca-gitee')
    if (!statSync(cliPath, { throwIfNoEntry: false })?.isFile()) return next()
    return next({
      ...event,
      env: {
        ...event.env,
        GITEE_CONNECTOR_STATE_DIR: stateDir,
        GITEE_CONNECTOR_BIN_DIR: binDir,
        GITEE_CONNECTOR_CLI: cliPath
      }
    })
  })

  const syncBridge = () => {
    bridgeSync = bridgeSync.then(async () => {
      const settings = await getSettings()
      if (!shouldPrepareLaunchers()) return
      const enableBridge = settings.enableBridge && process.env.ORCA_GITEE_DISABLE_BRIDGE !== '1'
      if (enableBridge && !activeBridge) {
        activeBridge = await startBridge((action, input) => dispatchConnectorAction(action, input, deps))
      } else if (!enableBridge && activeBridge) {
        await closeBridge()
      }
    }).catch(error => {
      orca.log(`Gitee bridge start or stop failed: ${error instanceof Error ? error.message : String(error)}`)
    })
    return bridgeSync
  }

  if (shouldPrepareLaunchers()) {
    try {
      ensureMcpLauncher()
    } catch (error) {
      orca.log(`Gitee MCP launcher setup failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (orca.grantedCapabilities.includes('settings:own')) {
    try {
      orca.settings.onDidChange(() => { void syncBridge() })
    } catch {}
  }

  await syncBridge()
}
