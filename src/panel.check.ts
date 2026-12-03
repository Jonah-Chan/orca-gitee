import { defineCheck } from 'orca/testing'

export default defineCheck({
  preview: {
    requests: {
      'gitee.context': { repository: 'example/project', hasToken: false },
      'gitee.list': {
        repository: 'example/project',
        items: [{ number: '12', title: '改进工作台体验', state: 'open', author: 'developer', url: 'https://gitee.com/example/project/issues/12' }],
        hasNext: false
      }
    },
    events: [{ event: 'workspace.changed', payload: { context: null } }]
  }
})
