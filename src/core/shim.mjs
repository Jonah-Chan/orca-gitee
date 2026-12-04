import { chmodSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function shellSingleQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

export function escapeCmdValue(value) {
  return String(value).replace(/%/g, '%%').replace(/"/g, '""')
}

export function atomicWriteFile(filePath, content, mode = 0o600) {
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`
  writeFileSync(tmpPath, content, { mode })
  if (process.platform !== 'win32') {
    try { chmodSync(tmpPath, mode) } catch {}
  }
  renameSync(tmpPath, filePath)
  if (process.platform !== 'win32') {
    try { chmodSync(filePath, mode) } catch {}
  }
}

export function writeCliShim(binDir, cliTarget) {
  mkdirSync(binDir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') {
    try { chmodSync(binDir, 0o700) } catch {}
  }
  const isWin = process.platform === 'win32'
  const cliPath = join(binDir, isWin ? 'orca-gitee.cmd' : 'orca-gitee')
  if (isWin) {
    const escaped = escapeCmdValue(cliTarget)
    const content = `@echo off\r\nsetlocal DisableDelayedExpansion\r\nnode "${escaped}" %*\r\n`
    atomicWriteFile(cliPath, content, 0o600)
  } else {
    const quoted = shellSingleQuote(cliTarget)
    const content = `#!/bin/sh\nexec node ${quoted} "$@"\n`
    atomicWriteFile(cliPath, content, 0o755)
  }
  return cliPath
}

export function writeMcpLauncher(stateDir, mcpTarget) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') {
    try { chmodSync(stateDir, 0o700) } catch {}
  }
  const mcpLauncherPath = join(stateDir, 'mcp-launcher.mjs')
  const code = [
    "import { pathToFileURL } from 'node:url'",
    `await import(pathToFileURL(${JSON.stringify(mcpTarget)}).href)`
  ].join('\n') + '\n'
  atomicWriteFile(mcpLauncherPath, code, 0o600)
  return mcpLauncherPath
}
