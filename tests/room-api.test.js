import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { after, before, test } from 'node:test'
import room from '../api/room.js'
import health from '../api/health.js'
import { createWindowLimiter, memoryStore, redisStore, store } from '../server/store.js'

const token = () => randomBytes(24).toString('hex')
const profile = (name) => ({ name, avatar: 0, token: token() })
const options = { capacity: 20, decks: 2, places: 3 }
const create = (name) => ({ ...profile(name), op: 'create', options })
const server = createServer((req, res) => req.url === '/api/health' ? health(req, res) : room(req, res))
let base

before(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = `http://127.0.0.1:${server.address().port}`
})
after(() => new Promise((resolve) => server.close(resolve)))

async function request(data, overrides) {
  const response = await fetch(`${base}/api/room`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), ...overrides
  })
  return { response, body: await response.json() }
}

test('room requests guard method, origin, media type, body size and JSON syntax', async () => {
  const valid = create('Origin test')
  const method = await fetch(`${base}/api/room`)
  assert.equal(method.status, 405)
  assert.equal(method.headers.get('allow'), 'POST')
  assert.equal((await request(valid, { headers: { Origin: 'https://example.invalid' } })).response.status, 403)
  assert.equal((await request(valid, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).response.status, 403)
  assert.equal((await request(valid, { headers: { 'Content-Type': 'text/plain' } })).response.status, 415)
  assert.equal((await request(valid, { headers: { 'Content-Type': 'application/jsonp' } })).response.status, 415)
  assert.equal((await request(valid, { body: '{' })).response.status, 400)
  assert.equal((await request(valid, { body: 'x'.repeat(8500) })).response.status, 413)
  const chunks = async function* () { yield Buffer.alloc(6000, 32); yield Buffer.alloc(3000, 32) }
  assert.equal((await request(valid, { body: chunks(), duplex: 'half' })).response.status, 413)
  const sameOrigin = await request(valid, { headers: { Origin: base, 'Content-Type': 'application/json' } })
  assert.equal(sameOrigin.response.status, 200)
  assert.equal(sameOrigin.response.headers.get('cache-control'), 'no-store')
})

test('joining a missing room and entering the wrong passcode give identical responses', async () => {
  const host = create('Host')
  const opened = await request(host)
  const seat = { ...profile('Guest'), op: 'join', pass: 'AAAA2222' }
  const missingCode = opened.body.code === 'AAA222' ? 'AAA223' : 'AAA222'
  if (seat.pass === opened.body.pass) seat.pass = 'AAAA2223'
  const missing = await request({ ...seat, code: missingCode })
  const incorrect = await request({ ...seat, code: opened.body.code })
  assert.equal(missing.response.status, 404)
  assert.equal(incorrect.response.status, 404)
  assert.deepEqual(missing.body, incorrect.body)
  const outsider = { op: 'sync', token: seat.token }
  const absent = await request({ ...outsider, code: missingCode })
  const unauthorized = await request({ ...outsider, code: opened.body.code })
  assert.equal(absent.response.status, 401)
  assert.equal(unauthorized.response.status, 401)
  assert.deepEqual(absent.body, unauthorized.body)
})

test('the health probe reports liveness without exposing storage or deploy details', async () => {
  const response = await fetch(`${base}/api/health`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'ok' })
  assert.equal((await fetch(`${base}/api/health`, { method: 'HEAD' })).status, 200)
  assert.equal((await fetch(`${base}/api/health`, { method: 'POST' })).status, 405)
})

test('the last explicit leave starts the cooldown and a late poll cannot renew it', async () => {
  const host = create('Leaving host')
  const guest = { ...profile('Leaving guest'), op: 'join' }
  const opened = await request(host)
  const { code, pass } = opened.body
  assert.equal((await request({ ...guest, code, pass })).response.status, 200)
  assert.equal((await request({ ...host, code, op: 'start' })).response.status, 200)
  assert.equal((await request({ ...host, code, op: 'leave' })).response.status, 200)
  const beforeLeave = Date.now()
  assert.equal((await request({ ...guest, code, op: 'leave' })).response.status, 200)
  const left = JSON.parse(await store().get(code))
  assert.ok(left.expiresAt >= beforeLeave + 600_000 && left.expiresAt <= Date.now() + 600_000)
  assert.equal((await request({ ...guest, code, op: 'sync' })).response.status, 401)
  assert.equal(JSON.parse(await store().get(code)).expiresAt, left.expiresAt)
  assert.equal((await request({ ...guest, code, pass })).response.status, 200)
  assert.ok(JSON.parse(await store().get(code)).expiresAt > left.expiresAt)
})

test('expired rooms disappear from storage and stale writes cannot reopen them', async () => {
  let now = 10_000
  const db = memoryStore(() => now)
  const expiry = now + 600_000
  assert.equal(db.create('ABC234', 'original', expiry), true)
  now = expiry - 1
  assert.equal(db.get('ABC234'), 'original')
  now = expiry
  assert.equal(db.get('ABC234'), null)
  assert.equal(db.update('ABC234', 'original', 'stale write', now + 600_000), false)
})

test('concurrent rooms keep hands private, revisions consistent and duplicate moves harmless', async () => {
  const tables = await Promise.all(Array.from({ length: 3 }, async (_, table) => {
    const host = create(`Host ${table}`)
    const opened = await request(host)
    assert.equal(opened.response.status, 200)
    const { code, pass } = opened.body
    const guests = Array.from({ length: 19 }, (_, index) => ({ ...profile(`Guest ${index}`), code, pass }))
    const joined = await Promise.all(guests.map((player) => request({ ...player, op: 'join' })))
    for (const { response } of joined) assert.equal(response.status, 200)
    const end = await request({ ...host, code, op: 'start' })
    assert.equal(end.response.status, 200)
    return { code, players: [{ ...host, code }, ...guests] }
  }))

  const clients = await Promise.all(tables.flatMap(({ players }) => players.map(async (player) => {
    const { response, body } = await request({ ...player, op: 'sync' })
    assert.equal(response.status, 200)
    assert.equal(body.players.length, 20)
    assert.ok(body.players.every((seat) => !('hand' in seat) && !('tokenHash' in seat)))
    return { player, view: body }
  })))

  for (const { code } of tables) {
    const deck = clients.filter(({ view }) => view.code === code).flatMap(({ view }) => view.hand)
    assert.equal(deck.length, 104)
    assert.equal(new Set(deck.map((card) => card.id)).size, 104)
  }
  const started = performance.now()
  for (let wave = 0; wave < 12; wave += 1) {
    await Promise.all(clients.map(async ({ player, view }) => {
      const { response, body } = await request({ ...player, op: 'sync', revision: view.revision, me: view.me })
      assert.equal(response.status, 200)
      assert.equal(body.unchanged, true)
      assert.equal(body.online, '1'.repeat(20))
      assert.deepEqual(Object.keys(body).sort(), ['now', 'online', 'revision', 'unchanged', 'voiceAvailable'])
    }))
  }
  const seconds = ((performance.now() - started) / 1000).toFixed(2)
  console.log(`Local concurrent sync: 720 requests across 60 seats in ${seconds} seconds.`)

  const { player, view } = clients.find(({ view }) => view.game.turnId === view.me)
  const move = { ...player, op: 'move', gameId: view.game.id, step: view.game.step, move: 'play', cards: [view.hand[0].id], claim: '5' }
  const attempts = await Promise.all([request(move), request(move)])
  assert.deepEqual(attempts.map(({ response }) => response.status).sort(), [200, 409])
  const next = await request({ ...player, op: 'sync', revision: view.revision, me: view.me })
  assert.equal(next.body.game.pileCount, 1)
  assert.equal(next.body.hand.length, view.hand.length - 1)
})

test('opening many rooms from one client returns a retry time', async () => {
  const attempts = await Promise.all(Array.from({ length: 21 }, (_, index) => request(create(`Open ${index}`))))
  const allowed = attempts.filter(({ response }) => response.status === 200)
  const limited = attempts.filter(({ response }) => response.status === 429)
  assert.ok(allowed.length > 0 && limited.length > 0)
  assert.equal(allowed.length + limited.length, attempts.length)
  for (const { response, body } of limited) {
    assert.equal(body.code, 'rate_limited')
    const wait = Number(response.headers.get('retry-after'))
    assert.ok(wait >= 1 && wait <= 60)
  }
})

test('room polls share a warm Redis read and a committed write invalidates it', async () => {
  const reads = []
  let raw = '{"revision":1}'
  const db = redisStore('https://redis.invalid', 'test', async (_url, request) => {
    const command = JSON.parse(request.body)
    reads.push(command[0])
    if (command[0] === 'EVAL') {
      assert.equal(command[4], raw)
      assert.match(command[1], /PXAT/)
      assert.equal(command[6], 600_000)
      raw = command[5]
      return Response.json({ result: 1 })
    }
    return Response.json({ result: raw })
  })
  const snapshots = await Promise.all(Array.from({ length: 20 }, () => db.get('ABC234', { cached: true })))
  assert.deepEqual([...new Set(snapshots)], [raw])
  assert.deepEqual(reads, ['GET'])
  await db.get('ABC234')
  assert.deepEqual(reads, ['GET', 'GET'])
  await db.update('ABC234', raw, '{"revision":2}', 600_000)
  assert.equal(await db.get('ABC234', { cached: true }), '{"revision":2}')
  assert.deepEqual(reads, ['GET', 'GET', 'EVAL', 'GET'])
})

test('rate windows enforce a bounded wait and then recover', () => {
  const limit = createWindowLimiter(2)
  assert.equal(limit('first', 2, 1000, 10), 0)
  assert.equal(limit('first', 2, 1000, 20), 0)
  assert.equal(limit('second', 2, 1000, 20), 0)
  assert.equal(limit('first', 2, 1000, 30), 980)
  assert.equal(limit('first', 2, 1000, 1010), 0)
})
