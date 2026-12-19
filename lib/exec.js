/**
 * One shared subprocess runner for the short-lived macOS probes and helpers.
 */

import { spawn } from 'node:child_process'

/**
 * Run one command to completion with a timeout and optional captured output.
 * @param {string} command - absolute executable path.
 * @param {string[]} args - arguments.
 * @param {{ timeoutMs?: number, maxStdout?: number, maxStderr?: number }} [options] - limits.
 * @returns {Promise<{ ok: boolean, stdout: string, stderr: string, error?: string }>} outcome.
 */
export function runCommand(command, args, options = {}) {
  const {
    timeoutMs = 1500,
    maxStdout = 0,
    maxStderr = 0,
  } = options
  return new Promise(resolve => {
    let child
    try {
      child = spawn(command, args, {
        stdio: ['ignore', maxStdout > 0 ? 'pipe' : 'ignore', maxStderr > 0 ? 'pipe' : 'ignore'],
      })
    } catch (error) {
      resolve({ ok: false, stdout: '', stderr: '', error: String(error?.message ?? error) })
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = outcome => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ stdout, stderr, ...outcome })
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch {}
      finish({ ok: false, error: `timeout (${timeoutMs}ms)` })
    }, timeoutMs)
    if (maxStdout > 0) {
      child.stdout?.on('data', chunk => {
        if (stdout.length < maxStdout) stdout += String(chunk)
      })
    }
    if (maxStderr > 0) {
      child.stderr?.on('data', chunk => {
        if (stderr.length < maxStderr) stderr += String(chunk)
      })
    }
    child.on('error', error => finish({ ok: false, error: String(error?.message ?? error) }))
    child.on('close', code => {
      if (code === 0) finish({ ok: true })
      else finish({ ok: false, error: `exit ${String(code)}` })
    })
  })
}
