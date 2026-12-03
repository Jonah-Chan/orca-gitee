import type { OrcaWorkerApi } from 'orca/worker'
import { listItems } from './gitee'
import { workspaceRepository } from './workspace'

const TOKEN = 'gitee.token'

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('gitee.context', async () => {
    try {
      return {
        repository: await workspaceRepository(orca.host),
        hasToken: Boolean(await orca.secrets.get(TOKEN))
      }
    } catch {
      throw new Error('无法读取工作区或访问令牌，请检查 Orca 插件授权、Git 和系统钥匙串。')
    }
  })

  orca.panels.handle('gitee.list', async (input) => {
    const token = await orca.secrets.get(TOKEN).catch(() => {
      throw new Error('无法读取访问令牌，请检查 Orca 插件授权和系统钥匙串。')
    })
    return listItems(input, token)
  })

  orca.panels.handle('gitee.token', async (input) => {
    if (!input || typeof input.token !== 'string') throw new Error('请输入有效的个人访问令牌。')
    const token = input.token.trim()
    if (token && !/^[\x21-\x7e]+$/.test(token)) throw new Error('个人访问令牌只能包含无空格的 ASCII 可打印字符。')
    try {
      if (token) {
        const { status } = await orca.host.call('secrets.protection')
        if (status !== 'os-keyring') throw new Error('unavailable')
        await orca.secrets.set(TOKEN, token)
      } else {
        await orca.secrets.delete(TOKEN)
      }
    } catch {
      // Host errors can contain supplied values; never forward a secret-store error.
      throw new Error('无法更新访问令牌，请检查 Orca 插件授权并启用系统钥匙串。')
    }
    return { hasToken: Boolean(token) }
  })
}
