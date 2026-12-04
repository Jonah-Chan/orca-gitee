#!/usr/bin/env node
import { runCli } from '../src/core/cli.mjs'

process.stdout.on('error', err => {
  if (err && err.code === 'EPIPE') process.exit(0)
})

try {
  const code = await runCli(process.argv.slice(2))
  process.exitCode = code
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err)
  process.stderr.write(`错误：${msg}\n`)
  process.exitCode = 1
}
