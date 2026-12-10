import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { ONLINE_MS } from '../src/shared.js'
import {
  GameError, act, advanceExpiredTurn, incorrectRoom, joinRoom, leaveRoom, newPlayer, newRoom,
  playerForToken, rematch, removeAway, roomCode, roomExpiration, startGame, viewRoom
} from '../server/game.js'
import { checkRequest, checkRoomLimit, checkVoiceLimit, readPayload } from '../server/http.js'
import { store } from '../server/store.js'

const voice = {
  url: process.env.LIVEKIT_URL,
  key: process.env.LIVEKIT_API_KEY,
  secret: process.env.LIVEKIT_API_SECRET
}
const voiceReady = Boolean(voice.url && voice.key && voice.secret)
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function createCode(token, attempt) {
  const digest = createHash('sha256').update(`${token}:${attempt}`).digest()
  return Array.from(digest.subarray(0, 6), (byte) => alphabet[byte & 31]).join('')
}

async function loadRoom(db, code, cached = false) {
  const previous = await db.get(code, { cached })
  const room = JSON.parse(previous)
  const legacy = Boolean(room && !Number.isFinite(room.expiresAt))
  if (legacy) {
    const writtenAt = await db.legacyWrittenAt(code, previous)
    if (writtenAt === null) return { previous, room: null, legacy }
    room.expiresAt = roomExpiration(room, writtenAt || room.created)
  }
  return { previous, room, legacy }
}

async function openRoom(db, body) {
  const now = Date.now()
  const player = newPlayer(body, body.token, now)
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = createCode(body.token, attempt)
    const room = newRoom(code, roomCode(8), player, body.options, now)
    if (await db.create(code, JSON.stringify(room), room.expiresAt)) return viewRoom(room, player, now, voiceReady)
    const { room: previous } = await loadRoom(db, code)
    if (previous && previous.expiresAt > Date.now()) {
      const existing = playerForToken(previous, body.token)
      if (existing) return viewRoom(previous, existing, now, voiceReady)
    }
  }
  throw new GameError('Could not reserve a room ID. Please try again.', 503)
}

async function voiceToken(db, room, player) {
  if (!voiceReady) throw new GameError('Voice is unavailable on this server.', 503)
  await checkVoiceLimit(db, room.id, player.id)
  const { AccessToken, TrackSource } = await import('livekit-server-sdk')
  const token = new AccessToken(voice.key, voice.secret, {
    identity: player.id, name: player.name, ttl: '10m'
  })
  token.addGrant({
    roomJoin: true, room: `gkp-${room.id}`, canSubscribe: true, canPublish: true,
    canPublishSources: [TrackSource.MICROPHONE], canPublishData: false
  })
  return { url: voice.url, token: await token.toJwt() }
}

const missingSeat = () => new GameError('Your room or seat is no longer available.', 401, 'seat_missing')

async function handle(body, address) {
  const db = store()
  await checkRoomLimit(db, body, address)
  const { op, code, token } = body
  if (op === 'create') return openRoom(db, body)

  const retryUntil = Date.now() + 6500
  for (let attempt = 0; attempt < 16 && Date.now() < retryUntil; attempt += 1) {
    const cached = op === 'sync' && attempt === 0
    let current = await loadRoom(db, code, cached)
    let player = current.room && playerForToken(current.room, token)
    if (cached && current.room && (!player || current.room.expiresAt <= Date.now())) {
      // Another instance may have renewed the room since this poll was cached.
      current = await loadRoom(db, code)
      player = current.room && playerForToken(current.room, token)
    }
    const { previous, room, legacy } = current
    if (!room && previous) continue
    const now = Date.now()
    if (!room || room.expiresAt <= now) throw op === 'join' ? incorrectRoom() : missingSeat()
    if (player?.lastSeen === 0 && op !== 'join') {
      // A late poll from a tab that just left must not restart the countdown.
      if (op === 'leave') return { left: true }
      throw missingSeat()
    }
    let heartbeat = false
    let revised = false
    if (!player) {
      if (op !== 'join') throw missingSeat()
      player = newPlayer(body, token, now)
      joinRoom(room, player, body.pass)
      if (!room.hostId) room.hostId = player.id
      revised = true
    } else if (op === 'voice') {
      return voiceToken(db, room, player)
    } else if (op !== 'leave' && (op === 'join' || now - player.lastSeen >= 25_000)) {
      player.lastSeen = now
      heartbeat = true
    }

    if (room.phase === 'lobby' && op !== 'leave') {
      const host = room.players.find((other) => other.id === room.hostId)
      if (host && now - host.lastSeen > 100_000) {
        room.hostId = player.id
        revised = true
      }
    }
    const timedOut = advanceExpiredTurn(room, now)
    revised ||= timedOut
    const staleMove = timedOut && op === 'move'
    switch (op) {
      case 'start': startGame(room, player, now); revised = true; break
      case 'move':
        if (!staleMove) act(room, player, body, now)
        revised = true
        break
      case 'leave': leaveRoom(room, player); revised = true; break
      case 'remove': removeAway(room, player, body.playerId, now); revised = true; break
      case 'rematch': rematch(room, player); revised = true; break
    }
    if (revised) room.revision += 1
    if (heartbeat || revised) room.expiresAt = roomExpiration(room, now, op === 'leave')
    if ((heartbeat || revised || legacy) && !(await db.update(code, previous, JSON.stringify(room), room.expiresAt))) {
      await delay(8 + Math.floor(Math.random() * Math.min(85, 16 * (attempt + 1))))
      continue
    }
    if (op === 'leave') return { left: true }
    if (op === 'sync' && body.revision === room.revision && body.me === player.id) {
      const online = room.players.map((seat) => now - seat.lastSeen <= ONLINE_MS ? '1' : '0').join('')
      return { unchanged: true, revision: room.revision, now, online, voiceAvailable: voiceReady }
    }
    return viewRoom(room, player, now, voiceReady)
  }
  const error = new GameError('The table is busy. Please try again.', 503, 'table_busy')
  error.retryAfter = 2
  throw error
}

export default async function roomApi(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      throw new GameError('Use POST for room requests.', 405)
    }
    const address = checkRequest(req)
    const result = await handle(await readPayload(req), address)
    res.statusCode = 200
    res.end(JSON.stringify(result))
  } catch (error) {
    const expected = error instanceof GameError
    const requestId = expected ? undefined : randomUUID()
    if (!expected) {
      console.error(JSON.stringify({ event: 'room_api_failure', requestId, reason: error?.name }))
      res.setHeader('X-Request-Id', requestId)
    }
    const retryAfter = expected ? error.retryAfter : 5
    if (retryAfter) res.setHeader('Retry-After', retryAfter)
    res.statusCode = expected ? error.status : 503
    res.end(JSON.stringify({
      error: expected ? error.message : 'The room service is unavailable. Please try again.',
      code: expected ? error.code : 'service_unavailable',
      requestId
    }))
  }
}
