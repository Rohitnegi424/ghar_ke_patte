import assert from 'node:assert/strict'
import { test } from 'node:test'
import { act, advanceExpiredTurn, joinRoom, newPlayer, newRoom, roomExpiration, startGame, viewRoom } from '../server/game.js'
import { ONLINE_MS, TURN_MS } from '../src/shared.js'

const now = 100_000
const card = (id, rank) => ({ id, rank, suit: 0 })

function setup(size = 3, places = 3, decks = 1) {
  const players = Array.from({ length: size }, (_, index) =>
    newPlayer({ name: `Player ${index + 1}`, avatar: index % 8 }, String(index), now))
  const room = newRoom('ABC234', 'ABCD2345', players[0], { capacity: size, places, decks }, now)
  for (const player of players.slice(1)) joinRoom(room, player, room.pass)
  startGame(room, players[0], now)
  return { room, players }
}

function table(places = 3) {
  const { room, players } = setup(3, places)
  room.game.turnId = players[0].id
  room.game.direction = 1
  const [a, b, c] = players
  a.hand = [card(0, '5'), card(1, '7')]
  b.hand = [card(2, '9')]
  c.hand = [card(3, '5')]
  return { room, a, b, c }
}

function move(room, player, action, cards, claim) {
  act(room, player, { move: action, cards, claim, step: room.game.step, gameId: room.game.id }, now)
}

test('an expired heartbeat starts the ten-minute empty-room window', () => {
  const { room, a } = table()
  assert.equal(room.expiresAt, now + ONLINE_MS + 600_000)
  const returnedAt = now + ONLINE_MS + 90_000
  a.lastSeen = returnedAt
  assert.equal(roomExpiration(room, returnedAt), returnedAt + ONLINE_MS + 600_000)
})

test('each turn gets a 30-second countdown, including an away seat', () => {
  const { room, a, b, c } = table()
  assert.equal(room.game.deadline - now, 30_000)
  b.lastSeen = 0
  move(room, a, 'play', [0], '5')
  assert.equal(room.game.turnId, b.id)
  assert.equal(room.game.deadline - now, 30_000)
  assert.equal(advanceExpiredTurn(room, now + 29_999), false)
  assert.equal(advanceExpiredTurn(room, now + 30_000), true)
  assert.equal(room.game.turnId, c.id)
})

test('20 seats are dealt a balanced and complete set of cards, with private views', () => {
  const { room, players } = setup(20, 4, 3)
  assert.equal(players.flatMap((player) => player.hand).length, 156)
  assert.equal(new Set(players.flatMap((player) => player.hand.map(({ id }) => id))).size, 156)
  const counts = players.map((player) => player.hand.length)
  assert.equal(Math.max(...counts) - Math.min(...counts), 1)
  assert.ok(players.some((player) => player.id === room.game.turnId))
  assert.ok([1, -1].includes(room.game.direction))
  const view = viewRoom(room, players[0], now, false)
  assert.equal(view.players.length, 20)
  assert.deepEqual(view.hand, players[0].hand)
  assert.ok(view.players.every((player) => !('hand' in player) && !('tokenHash' in player)))
})

test('a later player who catches a bluff after a pass leads the next round', () => {
  const { room, a, b, c } = table()
  move(room, a, 'play', [1], '5')
  assert.deepEqual(viewRoom(room, c, now, false).game.last, { playerId: a.id, count: 1 })
  move(room, b, 'pass')
  move(room, c, 'check')
  assert.equal(room.game.reveal.truthful, false)
  assert.equal(room.game.reveal.loser, a.name)
  assert.equal(a.hand.length, 2)
  assert.equal(room.game.pile.length, 0)
  assert.equal(room.game.turnId, c.id)
})

test('a player whose cards match the chaal leads the next round after being checked', () => {
  const { room, a, b } = table()
  move(room, a, 'play', [0], '5')
  move(room, b, 'check')
  assert.equal(room.game.reveal.truthful, true)
  assert.equal(b.hand.length, 2)
  assert.equal(room.game.round, 2)
  assert.equal(room.game.claim, null)
  assert.equal(room.game.turnId, a.id)
  move(room, a, 'play', [1], '7')
  assert.equal(room.game.claim, '7')
})

test('the opening chaal stays fixed and a check reveals only the latest batch', () => {
  const { room, a, b, c } = table()
  b.hand = [card(2, '9'), card(4, '5'), card(5, '7')]
  move(room, a, 'play', [0], '5')
  move(room, b, 'play', [2, 4], '9')
  assert.equal(room.game.claim, '5')
  move(room, c, 'check')
  assert.equal(room.game.reveal.claim, '5')
  assert.equal(room.game.reveal.truthful, false)
  assert.deepEqual(room.game.reveal.cards.map(({ id }) => id), [2, 4])
  assert.equal(room.game.reveal.count, 3)
  assert.equal(b.hand.length, 4)
  assert.equal(room.game.claim, null)
  assert.equal(room.game.turnId, c.id)
  move(room, c, 'play', [3], '7')
  assert.equal(room.game.claim, '7')
})

test('checking a truthful final play gives the challenger the full pile and confirms first place', () => {
  const { room, a, b, c } = table(1)
  move(room, a, 'play', [0], '5')
  move(room, b, 'play', [2], 'K')
  assert.equal(b.rank, null)
  assert.equal(room.game.claim, '5')
  move(room, c, 'play', [3], 'Q')
  assert.equal(room.phase, 'finished')
  assert.equal(b.rank, 1)
  assert.equal(c.hand.length, 1)

  const second = table(1)
  second.a.hand = [card(0, '5')]
  move(second.room, second.a, 'play', [0], '5')
  move(second.room, second.b, 'check')
  assert.equal(second.room.game.reveal.truthful, true)
  assert.equal(second.b.hand.length, 2)
  assert.equal(second.a.rank, 1)
})

test('challenging an empty-hand bluff keeps the bluffer in the match', () => {
  const { room, a, b } = table(1)
  a.hand = [card(1, '7')]
  move(room, a, 'play', [1], '5')
  move(room, b, 'check')
  assert.equal(a.rank, null)
  assert.equal(a.hand.length, 1)
  assert.equal(room.phase, 'playing')
})

test('an all-pass pile is discarded and the next eligible seat opens a fresh round', () => {
  const { room, a, b, c } = table()
  move(room, a, 'play', [0], '5')
  move(room, b, 'pass')
  move(room, c, 'pass')
  assert.equal(room.game.round, 2)
  assert.equal(room.game.discarded, 1)
  assert.equal(room.game.claim, null)
  assert.equal(room.game.turnId, b.id)
})

test('the match finishes when the host’s chosen number of winners has been ranked', () => {
  const { room, a, b, c } = table(2)
  a.hand = [card(0, '5')]
  move(room, a, 'play', [0], '5')
  move(room, b, 'pass')
  move(room, c, 'check')
  assert.equal(room.phase, 'playing')
  assert.equal(a.rank, 1)
  assert.equal(room.game.turnId, b.id)
  move(room, b, 'play', [2], '9')
  move(room, c, 'pass')
  assert.equal(room.phase, 'finished')
  assert.deepEqual(room.game.rankings, [a.id, b.id])
  assert.equal(c.rank, null)
})

test('only the current player can act and a stale move cannot take effect on a later turn', () => {
  const { room, a, b } = table()
  assert.throws(() => move(room, b, 'play', [2], '9'), /turn has changed/)
  assert.throws(() => move(room, a, 'play', [2], '5'), /from your hand/)
  const gameId = room.game.id
  const step = room.game.step
  move(room, a, 'play', [0], '5')
  assert.throws(() => act(room, b, { move: 'pass', step, gameId }, now), /turn has changed/)
  b.lastSeen = now + TURN_MS
  assert.equal(advanceExpiredTurn(room, now + TURN_MS), true)
  assert.match(room.game.log[0].message, /ran out of time/)
})
