export const states = {
  issues: ['open', 'progressing', 'closed', 'rejected', 'all'],
  pulls: ['open', 'merged', 'closed', 'all']
} as const
export type Kind = keyof typeof states
export type State = typeof states[Kind][number]
export type Item = { number: string; title: string; state: string; author: string; url: string }

declare module 'orca' {
  interface PluginRequests {
    'gitee.context': { output: { repository: string | null; hasToken: boolean } }
    'gitee.list': {
      input: { repository: string; kind: Kind; state: State; page: number }
      output: { items: Item[]; hasNext: boolean; repository: string }
    }
    'gitee.token': { input: { token: string }; output: { hasToken: boolean } }
  }
}
