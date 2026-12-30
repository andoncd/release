'use strict'
const assert = require('node:assert/strict')
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { main, parametersOf, pipelineOf, hostOf } = require('../index.js')

const ID = '11111111-2222-4333-8444-555555555555'
const TOKEN = `plr_aB3-x_Yz_${ID}`

/** Runs the action against a server that gives these answers, in turn. */
async function run(answers, inputs = {}) {
  const asked = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      asked.push({ method: req.method, url: req.url, auth: req.headers.authorization, body })
      const [status, answer] = answers.shift()
      if (status === 0) return req.socket.destroy()
      res.writeHead(status, status === 302 ? { location: '/elsewhere' } : {})
      res.end(typeof answer === 'string' ? answer : JSON.stringify(answer))
    })
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  const dir = mkdtempSync(join(tmpdir(), 'release-'))
  const [out, summary] = [join(dir, 'out'), join(dir, 'summary')]
  writeFileSync(out, '')
  writeFileSync(summary, '')
  const host = `http://127.0.0.1:${server.address().port}`
  const said = []
  const waits = []
  const status = await main(
    {
      INPUT_TOKEN: TOKEN,
      INPUT_HOST: host,
      INPUT_PARAMETERS: 'version=1.4.2',
      GITHUB_OUTPUT: out,
      GITHUB_STEP_SUMMARY: summary,
      ...inputs,
    },
    { log: (l) => said.push(l), wait: async (ms) => waits.push(ms) },
  )
  server.closeAllConnections()
  server.close()
  return { status, asked, said, waits, host, out: readFileSync(out, 'utf8'), summary: readFileSync(summary, 'utf8') }
}

const STARTED = [201, { id: 'run-1', pipeline_id: ID, status: 'pending' }]
const refused = (code, message) => [code, { error: { code: 'x', message } }]

test('starts a release of the pipeline the token is for', async () => {
  const r = await run([STARTED])
  assert.equal(r.status, 0, r.said.join('\n'))
  assert.deepEqual(r.asked, [
    { method: 'POST', url: `/api/pipelines/${ID}/runs`, auth: `Bearer ${TOKEN}`, body: '{"parameters":{"version":"1.4.2"}}' },
  ])
  const url = `${r.host}/app/pipelines/${ID}/runs/run-1`
  assert.match(r.out, /^run-id<<(\S+)\nrun-1\n\1\nrun-url<<(\S+)\n(\S+)\n\2\n$/)
  assert.ok(r.out.includes(url) && r.summary.includes(`(${url})`))
  assert.equal(r.said[0], `::add-mask::${TOKEN}`)
  assert.ok(!r.said.slice(1).join().includes(TOKEN))
})

test('waits while the server restarts, but not for ever', async () => {
  const back = await run([[502, 'Bad Gateway'], [503, ''], STARTED])
  assert.equal(back.status, 0)
  assert.deepEqual(back.waits, [2000, 5000])
  const gone = await run(Array(6).fill([502, '']))
  assert.equal(gone.status, 1)
  assert.equal(gone.asked.length, 6)
  assert.match(gone.said.at(-1), /Could not reach .* Tried 6 times/)
})

test('never starts a release twice when it can’t tell', async () => {
  const r = await run([[0], STARTED])
  assert.equal(r.status, 1)
  assert.equal(r.asked.length, 1)
  assert.match(r.said.at(-1), /may have started/)
})

test('says what is wrong, and never sends the token elsewhere', async () => {
  const says = async (answer, what) => {
    const r = await run([answer])
    assert.equal(r.status, 1)
    assert.equal(r.asked.length, 1)
    assert.match(r.said.at(-1), what)
    assert.equal(r.out, '')
  }
  await says(refused(401, 'no'), /doesn’t know this token/)
  await says(refused(404, 'no'), /no longer exists/)
  await says(refused(409, 'automatic releases of this pipeline are paused'), /are paused/)
  await says(refused(422, 'a\n::set-output name=x::y'), /^::error title=Release with andoncd::[^\n]*a%0A::set-output/)
  await says([200, '<html>'], /not as an andoncd server/)
  await says([302, ''], /Lost the connection/)
})

test('takes only a token that can do nothing but this', () => {
  assert.equal(pipelineOf(TOKEN), ID)
  assert.throws(() => pipelineOf(''), /Pull requests from forks/)
  for (const t of ['pl_everything', 'plr_', `plr_x_${ID}/../..`, 'plr_abc']) assert.throws(() => pipelineOf(t), /can do more/, t)
})

test('reads parameters as they are written', () => {
  assert.deepEqual({ ...parametersOf('image=a@sha256:1==\n\n  region = eu  \r\n') }, { image: 'a@sha256:1==', region: 'eu' })
  assert.deepEqual(Object.keys(parametersOf('__proto__=x')), ['__proto__'])
  assert.throws(() => parametersOf('version'), /name=value/)
  assert.throws(() => parametersOf('=x'), /name=value/)
  assert.throws(() => parametersOf('image='), /has no value/)
  assert.throws(() => parametersOf('a=1\na=2'), /twice/)
})

test('sends the token only over https', () => {
  assert.equal(hostOf('https://andoncd.com/app'), 'https://andoncd.com')
  assert.throws(() => hostOf('http://andoncd.com'), /https/)
  assert.throws(() => hostOf('andoncd.com'), /not an address/)
})
