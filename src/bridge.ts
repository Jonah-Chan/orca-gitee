import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BridgeStatus } from './protocol'
import { MCP_TOOL_COUNT } from './service'

const MAX_BODY_BYTES = 1024 * 1024

export function getDefaultStateDir(): string {
  return process.env.ORCA_GITEE_STATE_DIR
    ? resolve(process.env.ORCA_GITEE_STATE_DIR)
    : join(homedir(), '.orca', 'gitee')
}

export function getDefaultBinDir(stateDir: string): string {
  return process.env.ORCA_GITEE_BIN_DIR
    ? resolve(process.env.ORCA_GITEE_BIN_DIR)
    : process.env.ORCA_GITEE_STATE_DIR
      ? join(stateDir, 'bin')
      : join(homedir(), '.orca', 'bin')
}

export function getPluginRootDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..')
}

export function shouldAutoStartBridge(): boolean {
  if (process.env.ORCA_GITEE_STATE_DIR) return true
  if (process.env.ORCA_GITEE_DISABLE_BRIDGE === '1') return false
  if (process.env.NODE_TEST_CONTEXT) return false
  const argv = [...process.execArgv, ...process.argv].join(' ')
  if (/\b--test\b|\.test\.[cm]?[jt]sx?|\bplugin\b.*\b(check|test|shot)\b/.test(argv)) return false
  return true
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        req.destroy()
        rejectBody(new Error('请求体过大（超过 1 MiB）。'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim()
        const parsed = text ? JSON.parse(text) : {}
        resolveBody(parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {})
      } catch {
        rejectBody(new Error('请求 JSON 格式无效。'))
      }
    })
    req.on('error', () => rejectBody(new Error('读取桥接请求失败。')))
  })
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

export type BridgeHandle = {
  status: () => BridgeStatus
  binDir: string
  close: () => Promise<void>
}

function writeLaunchers(stateDir: string, binDir: string, pluginRoot: string): { cliPath: string; mcpLauncherPath: string } {
  const mcpTarget = join(pluginRoot, 'bin', 'orca-gitee-mcp.mjs')
  const cliTarget = join(pluginRoot, 'bin', 'orca-gitee.mjs')
  const mcpLauncherPath = join(stateDir, 'mcp-launcher.mjs')
  const mcpLauncherCode = [
    "import { pathToFileURL } from 'node:url'",
    `await import(pathToFileURL(${JSON.stringify(mcpTarget)}).href)`
  ].join('\n') + '\n'
  writeFileSync(mcpLauncherPath, mcpLauncherCode, { mode: 0o600 })

  mkdirSync(binDir, { recursive: true, mode: 0o700 })
  const isWin = process.platform === 'win32'
  const cliPath = join(binDir, isWin ? 'orca-gitee.cmd' : 'orca-gitee')
  if (isWin) {
    writeFileSync(cliPath, `@echo off\r\nnode "${cliTarget}" %*\r\n`)
  } else {
    writeFileSync(cliPath, `#!/bin/sh\nexec node ${JSON.stringify(cliTarget)} "$@"\n`, { mode: 0o755 })
    chmodSync(cliPath, 0o755)
  }
  return { cliPath, mcpLauncherPath }
}

export async function startBridge(
  dispatch: (action: string, input: Record<string, unknown> | undefined) => Promise<unknown>,
  options?: { stateDir?: string; binDir?: string; pluginRoot?: string }
): Promise<BridgeHandle> {
  const stateDir = options?.stateDir ?? getDefaultStateDir()
  const binDir = options?.binDir ?? getDefaultBinDir(stateDir)
  const pluginRoot = options?.pluginRoot ?? getPluginRootDir()
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') chmodSync(stateDir, 0o700)

  const { cliPath, mcpLauncherPath } = writeLaunchers(stateDir, binDir, pluginRoot)
  const socketPath = process.platform === 'win32'
    ? `\\\\.\\pipe\\orca-gitee-${process.pid}`
    : join(stateDir, 'bridge.sock')
  const metaPath = join(stateDir, 'bridge.json')
  const bridgeToken = randomBytes(32).toString('hex')

  if (process.platform !== 'win32' && existsSync(socketPath)) {
    try { unlinkSync(socketPath) } catch {}
  }

  let active = false
  const server: Server = createServer(async (req, res) => {
    try {
      const auth = req.headers.authorization || ''
      const expected = `Bearer ${bridgeToken}`
      if (!safeEqual(auth, expected)) {
        sendJson(res, 401, { ok: false, error: '未授权的本地桥接请求。' })
        return
      }
      if (req.method === 'GET' && req.url === '/health') {
        sendJson(res, 200, { ok: true, pid: process.pid, toolCount: MCP_TOOL_COUNT })
        return
      }
      if (req.method !== 'POST' || req.url !== '/rpc') {
        sendJson(res, 404, { ok: false, error: '未知桥接端点。' })
        return
      }
      const payload = await readJsonBody(req)
      const action = typeof payload.action === 'string' ? payload.action : ''
      if (!action) {
        sendJson(res, 400, { ok: false, error: '缺少 action 参数。' })
        return
      }
      const input = payload.input && typeof payload.input === 'object'
        ? payload.input as Record<string, unknown>
        : undefined
      const result = await dispatch(action, input)
      sendJson(res, 200, { ok: true, result })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Gitee 操作执行失败。'
      sendJson(res, 400, { ok: false, error: message })
    }
  })

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(socketPath, () => {
      server.off('error', rejectListen)
      resolveListen()
    })
  })
  if (process.platform !== 'win32') {
    try { chmodSync(socketPath, 0o600) } catch {}
  }
  active = true

  writeFileSync(metaPath, JSON.stringify({
    version: 1,
    pid: process.pid,
    socketPath,
    token: bridgeToken,
    pluginRoot,
    cliPath,
    mcpLauncherPath,
    startedAt: Date.now()
  }, null, 2), { mode: 0o600 })

  return {
    binDir,
    status: () => ({ active, stateDir, socketPath, cliPath, mcpLauncherPath, toolCount: MCP_TOOL_COUNT }),
    close: async () => {
      active = false
      await new Promise<void>(resolveClose => server.close(() => resolveClose()))
      try { rmSync(metaPath, { force: true }) } catch {}
      if (process.platform !== 'win32') {
        try { rmSync(socketPath, { force: true }) } catch {}
      }
    }
  }
}
