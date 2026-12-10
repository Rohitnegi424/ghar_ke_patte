const LEGACY_ROOM_TTL_MS = 24 * 60 * 60 * 1000
const READ_CACHE_MS = 1200
const READ_CACHE_LIMIT = 256
const LOCAL_ROOM_LIMIT = 250

const compareAndSet = `
  if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
  redis.call("SET", KEYS[1], ARGV[2], "PXAT", ARGV[3])
  return 1
`

const ttlIfUnchanged = `
  if redis.call("GET", KEYS[1]) ~= ARGV[1] then return nil end
  return redis.call("PTTL", KEYS[1])
`

const countWithinWindow = `
  local count = redis.call("INCR", KEYS[1])
  if count == 1 then redis.call("PEXPIRE", KEYS[1], ARGV[1]) end
  if count <= tonumber(ARGV[2]) then return 0 end
  return math.max(1, redis.call("PTTL", KEYS[1]))
`

export function createWindowLimiter(capacity) {
  const windows = new Map()
  return (key, limit, windowMs, now = Date.now()) => {
    let entry = windows.get(key)
    if (!entry || entry.expires <= now) {
      if (!entry && windows.size >= capacity) windows.delete(windows.keys().next().value)
      entry = { count: 0, expires: now + windowMs }
      windows.delete(key)
      windows.set(key, entry)
    }
    entry.count += 1
    return entry.count > limit ? entry.expires - now : 0
  }
}

export function redisStore(url, token, fetchCommand = fetch) {
  const cache = new Map()
  const roomKey = (code) => `gkp:room:${code}`

  async function command(payload) {
    const response = await fetchCommand(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000)
    })
    if (!response.ok) throw new Error('Shared room storage request failed.')
    const result = await response.json()
    if (result.error) throw new Error('Shared room storage command failed.')
    return result.result
  }

  function get(code, { cached = false } = {}) {
    if (!cached) return command(['GET', roomKey(code)])
    const existing = cache.get(code)
    if (existing && existing.expires > Date.now()) return existing.read

    // Polls can share a recent read. Only Redis decides whether a write can commit.
    cache.delete(code)
    if (cache.size >= READ_CACHE_LIMIT) cache.delete(cache.keys().next().value)
    const entry = { expires: Infinity }
    entry.read = command(['GET', roomKey(code)]).then((data) => {
      entry.expires = Date.now() + READ_CACHE_MS
      if (data === null && cache.get(code) === entry) cache.delete(code)
      return data
    }, (error) => {
      if (cache.get(code) === entry) cache.delete(code)
      throw error
    })
    cache.set(code, entry)
    return entry.read
  }

  return {
    get,
    async create(code, data, expiresAt) {
      const result = await command(['SET', roomKey(code), data, 'PXAT', expiresAt, 'NX'])
      cache.delete(code)
      return result === 'OK'
    },
    async update(code, previous, data, expiresAt) {
      try {
        return (await command(['EVAL', compareAndSet, 1, roomKey(code), previous, data, expiresAt])) === 1
      } finally {
        cache.delete(code)
      }
    },
    async legacyWrittenAt(code, previous) {
      const remaining = await command(['EVAL', ttlIfUnchanged, 1, roomKey(code), previous])
      if (remaining === null || remaining === -2) return null
      // Every legacy room write reset a 24-hour TTL, including the last explicit leave.
      return remaining < 0 ? 0 : Date.now() + remaining - LEGACY_ROOM_TTL_MS
    },
    limit: (key, limit, windowMs) => command(['EVAL', countWithinWindow, 1, `gkp:limit:${key}`, windowMs, limit])
  }
}

export function memoryStore(clock = Date.now) {
  const rooms = new Map()
  function get(code) {
    const item = rooms.get(code)
    if (item && item.expiresAt > clock()) return item.data
    rooms.delete(code)
    return null
  }
  function put(code, data, expiresAt) {
    rooms.set(code, { data, expiresAt })
    return true
  }
  return {
    get,
    create(code, data, expiresAt) {
      if (rooms.size >= LOCAL_ROOM_LIMIT) {
        for (const key of rooms.keys()) get(key)
        if (rooms.size >= LOCAL_ROOM_LIMIT) throw new Error('Local room storage is full.')
      }
      return get(code) === null && put(code, data, expiresAt)
    },
    update: (code, previous, data, expiresAt) => get(code) === previous && put(code, data, expiresAt),
    legacyWrittenAt: (code, previous) => get(code) === previous ? rooms.get(code).expiresAt - LEGACY_ROOM_TTL_MS : null,
    limit: createWindowLimiter(4096)
  }
}

const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL
const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN
const database = url && token ? redisStore(url, token) : null
const local = memoryStore()

export function store() {
  if (database) return database
  if (process.env.VERCEL || url || token) throw new Error('Configure both shared Redis environment variables.')
  return local
}
