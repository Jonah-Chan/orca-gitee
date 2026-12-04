import type { OrcaWorkerApi } from 'orca/worker'
import { existsSync } from 'node:fs'
import * as gitee from './core/index.mjs'
import {
  getDefaultBinDir, getDefaultStateDir, shouldAutoStartBridge, startBridge, type BridgeHandle
} from './bridge'
import type { BridgeStatus, ConnectorSettings } from './protocol'
import { buildContext, DEFAULT_SETTINGS, dispatchConnectorAction, MCP_TOOL_COUNT, type ServiceDeps } from './service'
import { workspaceGitContext } from './workspace'

const TOKEN_KEY = 'gitee.token'
let activeBridge: BridgeHandle | null = null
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

export async function deactivate(): Promise<void> {
  if (activeBridge) {
    const handle = activeBridge
    activeBridge = null
    await handle.close()
  }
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
      socketPath: isWin ? `\\\\.\\pipe\\orca-gitee-${process.pid}` : `${stateDir}/bridge.sock`,
      cliPath: `${binDir}/${isWin ? 'orca-gitee.cmd' : 'orca-gitee'}`,
      mcpLauncherPath: `${stateDir}/mcp-launcher.mjs`,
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
        const pulls = await gitee.listPulls({ repository: ws.repository, state: 'open', head: ws.currentBranch, page: 1, perPage: 1 }, token).catch(() => null)
        if (pulls?.items[0]) {
          prLabel = ` PR #${pulls.items[0].number}`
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
    return { hasToken: Boolean(token) }
  })

  const bind = (panelMethod: string, action: string) => {
    orca.panels.handle(panelMethod as never, (input) =>
      dispatchConnectorAction(action, input as Record<string, unknown> | undefined, deps) as never
    )
  }

  bind('gitee.auth.status', 'auth.status')
  bind('gitee.bridge.info', 'bridge.info')
  bind('gitee.repo.info', 'repo.info')
  bind('gitee.repo.branch.create', 'branches.create')
  bind('gitee.repo.release.create', 'releases.create')
  bind('gitee.issues.list', 'issues.list')
  bind('gitee.issues.detail', 'issues.detail')
  bind('gitee.issues.create', 'issues.create')
  bind('gitee.issues.update', 'issues.update')
  bind('gitee.issues.comment.create', 'issues.comments.create')
  bind('gitee.pulls.list', 'pulls.list')
  bind('gitee.pulls.detail', 'pulls.detail')
  bind('gitee.pulls.create', 'pulls.create')
  bind('gitee.pulls.update', 'pulls.update')
  bind('gitee.pulls.merge', 'pulls.merge')
  bind('gitee.pulls.review', 'pulls.review')
  bind('gitee.pulls.test', 'pulls.test')
  bind('gitee.pulls.comment.create', 'pulls.comments.create')
  bind('gitee.pulls.comment.resolve', 'pulls.comments.resolve')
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
    return '已在 Gitee 面板打开“创建 Pull Request”表单。'
  })

  orca.commands.register('gitee.issue.create', async (args) => {
    if (args && typeof args === 'object' && 'title' in args) {
      return dispatchConnectorAction('issues.create', args as Record<string, unknown>, deps)
    }
    orca.panels.post('gitee.navigate', { view: 'create-issue' })
    return '已在 Gitee 面板打开“新建 Issue”表单。'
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

  orca.hooks.on('agent.launch.before', (event, next) => {
    if (!cachedSettings.injectCliPath) return next()
    const stateDir = activeBridge ? activeBridge.status().stateDir : getDefaultStateDir()
    const binDir = activeBridge ? activeBridge.binDir : getDefaultBinDir(stateDir)
    if (!existsSync(binDir)) return next()
    const isWin = process.platform === 'win32'
    const cliPath = `${binDir}${isWin ? '\\orca-gitee.cmd' : '/orca-gitee'}`
    return next({
      ...event,
      env: {
        GITEE_CONNECTOR_STATE_DIR: stateDir,
        GITEE_CONNECTOR_BIN_DIR: binDir,
        GITEE_CONNECTOR_CLI: cliPath
      }
    })
  })

  const syncBridge = async () => {
    const settings = await getSettings()
    if (!shouldAutoStartBridge()) return
    if (settings.enableBridge && !activeBridge) {
      try {
        activeBridge = await startBridge((action, input) => dispatchConnectorAction(action, input, deps))
      } catch (error) {
        orca.log(`Gitee bridge start failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    } else if (!settings.enableBridge && activeBridge) {
      await deactivate()
    }
  }

  if (orca.grantedCapabilities.includes('settings:own')) {
    try {
      orca.settings.onDidChange(() => { void syncBridge() })
    } catch {}
  }

  await syncBridge()
}
