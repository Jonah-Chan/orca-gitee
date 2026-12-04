import { defineCheck } from 'orca/testing'

export default defineCheck({
  preview: {
    requests: {
      'gitee.workspace.context': {
        repository: 'example/project',
        hasToken: true,
        currentBranch: 'feat/connector',
        defaultBranch: 'master',
        headSubject: 'feat: add full connector',
        user: { id: 1, login: 'developer', name: 'Developer', email: '', url: 'https://gitee.com/developer' },
        currentBranchPr: null,
        bridge: { active: true, stateDir: '~/.orca/gitee', socketPath: '~/.orca/gitee/bridge.sock', cliPath: '~/.orca/bin/orca-gitee', mcpLauncherPath: '~/.orca/gitee/mcp-launcher.mjs', toolCount: 39 }
      },
      'gitee.pulls.list': {
        repository: 'example/project',
        items: [{
          number: '18', prNumber: 18, title: '全功能 Gitee 连接器', state: 'open', draft: false,
          mergeable: true, merged: false, author: 'developer', headRef: 'feat/connector', headSha: 'abc1234',
          baseRef: 'master', baseSha: 'def5678', labels: [{ name: 'enhancement', color: '0075ca' }],
          assignees: [], testers: [], createdAt: '2026-12-04T00:00:00+08:00', updatedAt: '2026-12-04T00:00:00+08:00',
          url: 'https://gitee.com/example/project/pulls/18'
        }],
        hasNext: false
      }
    },
    events: [{ event: 'workspace.changed', payload: { context: null } }]
  },
  unconfigured: {
    requests: {
      'gitee.workspace.context': {
        repository: null,
        hasToken: false,
        currentBranch: null,
        defaultBranch: 'master'
      }
    },
    events: [{ event: 'workspace.changed', payload: { context: null } }]
  }
})
