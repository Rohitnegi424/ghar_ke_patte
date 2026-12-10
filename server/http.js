import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { CODE_PATTERN, TOKEN_PATTERN } from '../src/shared.js'
import { GameError } from './game.js'
import { createWindowLimiter } from './store.js'

const MAX_BODY_BYTES = 8192
const WINDOW_MS = 60_000
const operations = new Set(['create', 'join', 'sync', 'start', 'move', 'leave', 'remove', 'rematch', 'voice'])
const moves = new Set(['play', 'pass', 'check'])
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const localLimit = createWindowLimiter(8192)
const digest = (key) => createHash('sha256').update(key).digest('hex')

function clientAddress(req) {
  // Vercel overwrites X-Forwarded-For. Local servers use the socket peer.
  const address = process.env.VERCEL ? req.headers['x-forwarded-for'] : req.socket?.remoteAddress
  const ip = typeof address === 'string' && address.split(',')[0].trim()
  if (isIP(ip || '') === 6) return new URL(`http://[${ip}]`).hostname
  return isIP(ip || '') ? ip : 'unknown'
}

function enforceLimit(retryMs) {
  if (retryMs > 0) {
    const error = new GameError('Too many requests. Please try again in a moment.', 429, 'rate_limited')
    error.retryAfter = Math.max(1, Math.ceil(retryMs / 1000))
    throw error
  }
}

export function checkRequest(req) {
  const { origin, host, 'sec-fetch-site': site } = req.headers
  const protocol = process.env.VERCEL ? 'https' : 'http'
  if (site === 'cross-site' || (origin !== undefined && origin !== `${protocol}://${host}`)) {
    throw new GameError('Use the game page to make room requests.', 403, 'origin_denied')
  }
  const address = clientAddress(req)
  enforceLimit(localLimit(`ip:${address}`, 1800, WINDOW_MS))
  return address
}

export async function checkRoomLimit(db, body, address) {
  if (body.op === 'create' || body.op === 'join') {
    const limit = body.op === 'create' ? 20 : 100
    // Stop repeated attempts locally before the shared Redis counter is needed.
    enforceLimit(localLimit(`attempt:${body.op}:${address}`, limit, WINDOW_MS))
    enforceLimit(await db.limit(`${body.op}:${digest(address)}`, limit, WINDOW_MS))
  } else if (body.op !== 'sync') {
    enforceLimit(localLimit(`seat:${body.token}`, 90, WINDOW_MS))
  }
}

export async function checkVoiceLimit(db, roomId, playerId) {
  enforceLimit(await db.limit(`voice:${roomId}:${playerId}`, 8, WINDOW_MS))
}

function validate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new GameError('Send a valid request.')
  if (typeof body.token !== 'string' || !TOKEN_PATTERN.test(body.token)) throw new GameError('The player session is invalid.', 401)
  if (!operations.has(body.op)) throw new GameError('Choose a valid room action.')
  if (body.op !== 'create' && (typeof body.code !== 'string' || !CODE_PATTERN.test(body.code))) {
    throw new GameError('Enter a valid room ID.')
  }
  if (body.op === 'move' && (!moves.has(body.move) || !Number.isSafeInteger(body.step) || body.step < 1 ||
      typeof body.gameId !== 'string' || !uuid.test(body.gameId))) {
    throw new GameError('Send a valid move.')
  }
  return body
}

export async function readPayload(req) {
  const { 'content-type': type, 'content-length': length } = req.headers
  if (typeof type !== 'string' || type.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new GameError('Send a JSON request.', 415)
  }
  const tooLarge = () => new GameError('This request is too large.', 413)
  if (length !== undefined && Number(length) > MAX_BODY_BYTES) throw tooLarge()

  let incoming
  try { incoming = req.body } catch (error) {
    if (error?.statusCode === 413) throw tooLarge()
    throw new GameError('Send valid JSON.')
  }
  let raw
  if (incoming === undefined) {
    const chunks = []
    let bytes = 0
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > MAX_BODY_BYTES) throw tooLarge()
      chunks.push(buffer)
    }
    raw = Buffer.concat(chunks, bytes)
  } else if (typeof incoming === 'string' || Buffer.isBuffer(incoming)) {
    raw = incoming
  } else {
    if (Buffer.byteLength(JSON.stringify(incoming)) > MAX_BODY_BYTES) throw tooLarge()
    return validate(incoming)
  }
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) throw tooLarge()
  let parsed
  try { parsed = JSON.parse(raw) } catch { throw new GameError('Send valid JSON.') }
  return validate(parsed)
}
