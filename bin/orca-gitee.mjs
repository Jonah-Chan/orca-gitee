#!/usr/bin/env node
import { runCli } from '../src/core/cli.mjs'

const code = await runCli(process.argv.slice(2))
process.exitCode = code
