'use strict'
// Starts a release on andoncd. One request, no dependencies.

const { appendFileSync } = require('node:fs')
const { randomUUID } = require('node:crypto')
const { setTimeout: sleep } = require('node:timers/promises')

/** Waits before trying again, when the server surely hasn't started anything. */
const WAITS = [2, 5, 10, 20, 20]

class Failure extends Error {}

const input = (env, name) => (env[`INPUT_${name.toUpperCase()}`] ?? '').trim()

/** The pipeline a token may release. Such a token ends with its pipeline's ID. */
function pipelineOf(token) {
  if (token === '')
    throw new Failure(
      'The token is empty. Save it as a secret and pass it: token: ${{ secrets.ANDONCD_TOKEN }}. ' +
        'Pull requests from forks don’t get secrets, so release from a branch of your own.',
    )
  const id = /^plr_[^_]+(?:_[^_]+)*_([0-9a-zA-Z-]+)$/.exec(token)?.[1]
  if (id !== undefined) return id
  throw new Failure(
    'This token can do more than start releases, or is incomplete. On the API tokens page of andoncd, ' +
      'create one with “Only start releases of” your pipeline.',
  )
}

function parametersOf(text) {
  const out = {}
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') continue
    const at = line.indexOf('=')
    const name = line.slice(0, Math.max(at, 0)).trim()
    const value = line.slice(at + 1).trim()
    if (name === '') throw new Failure(`Write each parameter as name=value, not “${line.trim()}”.`)
    if (value === '')
      throw new Failure(`The parameter ${name} has no value. Did the step it comes from run, and does it have that id?`)
    if (Object.hasOwn(out, name)) throw new Failure(`The parameter ${name} is given twice.`)
    Object.defineProperty(out, name, { value, enumerable: true })
  }
  return out
}

function hostOf(text) {
  let url
  try {
    url = new URL(text)
  } catch {
    throw new Failure(`The host “${text}” is not an address, such as https://andoncd.com.`)
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    throw new Failure('The host has to start with https://, so that nobody can read the token on its way.')
  return url.origin
}

/** Whether the request can't have reached the server. */
const neverArrived = (e) =>
  ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(e?.cause?.code)

async function start({ host, token, id, parameters }, { log, wait }) {
  for (let tries = 0; ; tries++) {
    let why
    try {
      const response = await fetch(`${host}/api/pipelines/${id}/runs`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ parameters }),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      })
      const text = await response.text()
      let body
      try {
        body = JSON.parse(text)
      } catch {}
      if (response.ok) {
        if (typeof body?.id === 'string') return body
        throw new Failure(`${host} answered, but not as an andoncd server does. Is the host right?`)
      }
      const said = body?.error?.message
      if (response.status === 401)
        throw new Failure('andoncd doesn’t know this token. It may have been deleted, or have expired.')
      if (response.status === 404)
        throw new Failure('The pipeline this token is for no longer exists. Create a token for the new one.')
      if (![502, 503].includes(response.status))
        throw new Failure(`andoncd didn’t start the release: ${said ?? `it answered ${response.status}`}`)
      why = `it answered ${response.status}`
    } catch (e) {
      if (e instanceof Failure) throw e
      why = e.cause?.code ?? e.message
      if (!neverArrived(e))
        throw new Failure(
          `Lost the connection to ${host} (${why}). The release may have started: look at the pipeline’s page before you try again.`,
        )
    }
    if (tries >= WAITS.length) throw new Failure(`Could not reach ${host}: ${why}. Tried ${tries + 1} times.`)
    log(`Could not reach ${host} (${why}). Trying again in ${WAITS[tries]} seconds.`)
    await wait(WAITS[tries] * 1000)
  }
}

/** Keeps text from being read as a command to the runner. */
const escaped = (s) => String(s).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')

function output(env, name, value) {
  if (!env.GITHUB_OUTPUT) return
  const end = `end-${randomUUID()}`
  appendFileSync(env.GITHUB_OUTPUT, `${name}<<${end}\n${value}\n${end}\n`)
}

async function main(env = process.env, { log = console.log, wait = sleep } = {}) {
  try {
    const token = input(env, 'token')
    if (token !== '') log(`::add-mask::${escaped(token)}`)
    const id = pipelineOf(token)
    const host = hostOf(input(env, 'host') || 'https://andoncd.com')
    const parameters = parametersOf(input(env, 'parameters'))
    const run = await start({ host, token, id, parameters }, { log, wait })
    const url = `${host}/app/pipelines/${encodeURIComponent(id)}/runs/${encodeURIComponent(run.id)}`
    log(`The release has started: ${url}`)
    output(env, 'run-id', run.id)
    output(env, 'run-url', url)
    if (env.GITHUB_STEP_SUMMARY)
      appendFileSync(env.GITHUB_STEP_SUMMARY, `[Watch the release on andoncd](${url})\n`)
    return 0
  } catch (e) {
    log(`::error title=Release with andoncd::${escaped(e.message)}`)
    return 1
  }
}

module.exports = { main, parametersOf, pipelineOf, hostOf }

if (require.main === module) void main().then((status) => (process.exitCode = status))
