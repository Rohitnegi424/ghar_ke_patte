import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { AVATARS, ONLINE_MS, RANKS, SUITS, TURN_MS, ordinal, rankName } from '../src/shared.js'

const ROOM_IDLE_MS = 10 * 60 * 1000

export class GameError extends Error {
  constructor(message, status = 400, code) {
    super(message)
    this.status = status
    this.code = code
  }
}

const hash = (value) => createHash('sha256').update(value).digest('hex')
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const roomCode = (length = 6) => Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
export function playerForToken(room, token) {
  const digest = hash(token)
  return room.players.find((player) => player.tokenHash === digest)
}

export function newPlayer({ name, avatar }, token, now) {
  if (typeof name !== 'string') throw new GameError('Enter a display name.')
  const cleanName = name.trim().replace(/\s+/g, ' ').replace(/[\p{C}]/gu, '').trim()
  if (!cleanName || [...cleanName].length > 20) throw new GameError('Use a name between 1 and 20 characters.')
  if (!Number.isInteger(avatar) || !AVATARS[avatar]) throw new GameError('Choose a player icon.')
  return { id: randomUUID(), name: cleanName, avatar, tokenHash: hash(token), lastSeen: now, hand: [], rank: null }
}

export function newRoom(code, pass, player, options, now) {
  const { capacity, decks, places } = options || {}
  if (!Number.isInteger(capacity) || capacity < 2 || capacity > 20 ||
      !Number.isInteger(decks) || decks < 1 || decks > 6 ||
      !Number.isInteger(places) || places < 1 || places > capacity) {
    throw new GameError('Choose 2–20 seats, 1–6 decks, and a valid number of winners.')
  }
  const room = {
    id: randomUUID(), code, pass, hostId: player.id, players: [player],
    options: { capacity, decks, places }, phase: 'lobby', revision: 0, game: null, created: now
  }
  room.expiresAt = roomExpiration(room, now)
  return room
}

export function roomExpiration(room, now, leaving = false) {
  const lastSeen = Math.max(0, ...room.players.map((player) => player.lastSeen))
  const presenceUntil = lastSeen ? lastSeen + ONLINE_MS : 0
  if (leaving && presenceUntil < now) {
    return Math.min(room.expiresAt ?? Infinity, now + ROOM_IDLE_MS)
  }
  return Math.max(now, presenceUntil) + ROOM_IDLE_MS
}

const playerWith = (room, id) => room.players.find((player) => player.id === id)
const active = (room) => room.players.filter((player) => player.rank === null)

export const incorrectRoom = () => new GameError('That room ID or passcode is incorrect.', 404)

export function joinRoom(room, player, pass) {
  if (typeof pass !== 'string' || !/^[A-HJ-NP-Z2-9]{8}$/.test(pass) ||
      !timingSafeEqual(Buffer.from(pass), Buffer.from(room.pass))) throw incorrectRoom()
  if (room.phase !== 'lobby') throw new GameError('This game has already started.', 409)
  if (room.players.length >= room.options.capacity) throw new GameError('This table is full.', 409)
  room.players.push(player)
}

export function leaveRoom(room, player) {
  if (room.phase === 'lobby') {
    room.players = room.players.filter((other) => other.id !== player.id)
    if (room.hostId === player.id) room.hostId = room.players[0]?.id ?? null
  } else {
    player.lastSeen = 0
  }
}

function note(game, type, message) {
  game.log.unshift({ id: ++game.logId, type, message })
  game.log.length = Math.min(game.log.length, 24)
}

function nextPlayer(room, from) {
  const index = room.players.findIndex((player) => player.id === from)
  for (let offset = 1; offset <= room.players.length; offset += 1) {
    const next = room.players[(index + offset * room.game.direction + room.players.length) % room.players.length]
    if (next.rank === null) return next
  }
  return null
}

function setTurn(room, player, now) {
  room.game.turnId = player?.id ?? null
  room.game.deadline = player ? now + TURN_MS : null
  room.game.step += 1
}

function deckOf(count) {
  const cards = Array.from({ length: count * 52 }, (_, id) => ({
    id, rank: RANKS[id % 13], suit: Math.floor(id / 13) % SUITS.length
  }))
  for (let index = cards.length - 1; index > 0; index -= 1) {
    const next = randomInt(index + 1)
    ;[cards[index], cards[next]] = [cards[next], cards[index]]
  }
  return cards
}

export function startGame(room, player, now) {
  if (player.id !== room.hostId) throw new GameError('Only the host can start the game.', 403)
  if (room.phase !== 'lobby') throw new GameError('This game has already started.', 409)
  if (room.players.length < 2) throw new GameError('At least two players are needed.')
  const unavailable = room.players.some((other) => now - other.lastSeen > ONLINE_MS)
  if (unavailable) throw new GameError('Remove away players or wait for them to reconnect.', 409)

  const first = room.players[randomInt(room.players.length)]
  room.phase = 'playing'
  room.game = {
    id: randomUUID(), places: Math.min(room.options.places, room.players.length),
    direction: randomInt(2) === 0 ? 1 : -1, round: 1, step: 0, turnId: null, deadline: null,
    claim: null, last: null, pile: [], discarded: 0, passes: 0,
    rankings: [], reveal: null, log: [], logId: 0
  }
  deckOf(room.options.decks).forEach((card, index) => room.players[index % room.players.length].hand.push(card))
  note(room.game, 'round', `${first.name} opens the first round.`)
  setTurn(room, first, now)
}

export function removeAway(room, player, targetId, now) {
  if (room.phase !== 'lobby' || player.id !== room.hostId) throw new GameError('Only the host can remove an away player from the lobby.', 403)
  const target = playerWith(room, targetId)
  if (!target || target.id === player.id || now - target.lastSeen <= ONLINE_MS) {
    throw new GameError('This player is still connected.', 409)
  }
  leaveRoom(room, target)
}

export function rematch(room, player) {
  if (player.id !== room.hostId || room.phase !== 'finished') throw new GameError('Only the host can reopen a completed table.', 403)
  room.phase = 'lobby'
  room.game = null
  for (const other of room.players) {
    other.hand = []
    other.rank = null
  }
}

function rankPlayer(room, player) {
  player.rank = room.game.rankings.push(player.id)
  note(room.game, 'rank', `${player.name} takes ${ordinal(player.rank)} place.`)
}

function settleLast(room) {
  const { game } = room
  if (game.last) {
    const last = playerWith(room, game.last.playerId)
    if (last.hand.length === 0 && last.rank === null) rankPlayer(room, last)
  }
  const remaining = active(room)
  if (remaining.length === 1 && game.rankings.length < game.places) rankPlayer(room, remaining[0])
  if (game.rankings.length >= game.places || active(room).length === 0) {
    room.phase = 'finished'
    game.turnId = null
    game.deadline = null
    game.step += 1
    note(game, 'rank', 'The final standings are in.')
    return true
  }
  return false
}

function nextRound(room, leader, now) {
  const { game } = room
  game.round += 1
  game.claim = null
  game.last = null
  game.pile = []
  game.passes = 0
  note(game, 'round', `${leader.name} opens round ${game.round}.`)
  setTurn(room, leader, now)
}

function doPass(room, player, now, timedOut = false) {
  const { game } = room
  if (!game.last) {
    if (!timedOut) throw new GameError('Play at least one card to open the round.')
    game.leadSkips = (game.leadSkips || 0) + 1
    if (game.leadSkips <= active(room).length) note(game, 'pass', `${player.name} ran out of time.`)
    setTurn(room, nextPlayer(room, player.id), now)
    return
  }
  game.passes += 1
  note(game, 'pass', `${player.name} ${timedOut ? 'ran out of time' : 'passed'}.`)
  if (game.passes >= active(room).length - 1) {
    const from = game.last.playerId
    const count = game.pile.length
    game.discarded += count
    game.pile = []
    note(game, 'round', `Everyone passed. ${count} ${count === 1 ? 'card was' : 'cards were'} discarded.`)
    if (!settleLast(room)) nextRound(room, nextPlayer(room, from), now)
    return
  }
  setTurn(room, nextPlayer(room, player.id), now)
}

export function advanceExpiredTurn(room, now) {
  const game = room.game
  if (room.phase !== 'playing' || game.deadline > now ||
      !room.players.some((player) => now - player.lastSeen <= ONLINE_MS)) return false
  doPass(room, playerWith(room, game.turnId), now, true)
  return true
}

export function act(room, player, { move, cards, claim, step, gameId }, now) {
  const { game } = room
  if (room.phase !== 'playing' || player.id !== game.turnId || game.step !== step || game.id !== gameId) {
    throw new GameError('The turn has changed. The table is updating.', 409, 'turn_changed')
  }
  if (move === 'pass') {
    doPass(room, player, now)
    return
  }
  if (move === 'check') {
    if (!game.last || game.last.playerId === player.id) throw new GameError('There is no play to check.')
    const last = playerWith(room, game.last.playerId)
    const truthful = game.last.cards.every((card) => card.rank === game.claim)
    const winner = truthful ? last : player
    const loser = truthful ? player : last
    game.reveal = {
      cards: game.last.cards, claim: game.claim, truthful, playedBy: last.name,
      checkedBy: player.name, loser: loser.name, count: game.pile.length
    }
    loser.hand.push(...game.pile)
    game.pile = []
    note(game, 'check', `${player.name} checked ${last.name}. ${loser.name} picked up ${game.reveal.count} cards.`)
    if (!settleLast(room)) {
      const leader = winner.rank === null ? winner : nextPlayer(room, winner.id)
      nextRound(room, leader, now)
    }
    return
  }
  if (move !== 'play' || !Array.isArray(cards) || cards.length === 0 || cards.length > player.hand.length ||
      cards.some((id) => !Number.isInteger(id)) || new Set(cards).size !== cards.length) {
    throw new GameError('Select cards from your hand to play.')
  }
  const selected = new Set(cards)
  const played = player.hand.filter((card) => selected.has(card.id))
  if (played.length !== cards.length) throw new GameError('Select cards from your hand to play.')
  const chaal = game.claim ?? claim
  if (!RANKS.includes(chaal)) throw new GameError('Choose a chaal number.')
  if (settleLast(room)) return

  player.hand = player.hand.filter((card) => !selected.has(card.id))
  game.reveal = null
  const opening = game.claim === null
  game.claim = chaal
  game.last = { playerId: player.id, cards: played }
  game.pile.push(...played)
  game.passes = 0
  game.leadSkips = 0
  const declaredCards = `${played.length} × ${rankName(chaal, played.length)}`
  note(game, 'play', opening ? `${player.name} set chaal ${chaal} and played ${declaredCards}.` : `${player.name} played ${declaredCards}.`)
  setTurn(room, nextPlayer(room, player.id), now)
}

export function viewRoom(room, player, now, voiceAvailable) {
  const { game } = room
  return {
    code: room.code, pass: room.pass, phase: room.phase, hostId: room.hostId,
    me: player.id, revision: room.revision, options: room.options, voiceAvailable, now,
    players: room.players.map(({ id, name, avatar, hand, rank, lastSeen }) => ({
      id, name, avatar, count: hand.length, rank, online: now - lastSeen <= ONLINE_MS
    })),
    hand: player.hand,
    game: game && {
      id: game.id, places: game.places, direction: game.direction, round: game.round, step: game.step,
      turnId: game.turnId, deadline: game.deadline, claim: game.claim, pileCount: game.pile.length,
      discarded: game.discarded, passes: game.passes, rankings: game.rankings,
      last: game.last && { playerId: game.last.playerId, count: game.last.cards.length },
      reveal: game.reveal, log: game.log
    }
  }
}
