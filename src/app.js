import '@fontsource-variable/dm-sans'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/fraunces/wght-italic.css'
import './style.css'
import { CODE_PATTERN, ordinal } from './shared.js'
import { button, entryForm, esc, fillWinnerOptions, home, icon, roomLayout, rules } from './html.js'
import { createGameSound } from './sound.js'

const main = document.querySelector('#main')
const dialog = document.querySelector('#dialog')
const toast = document.querySelector('#toast')
const announcement = document.querySelector('#announcement')
const navCta = document.querySelector('.nav-cta')
const soundToggle = document.querySelector('#sound-toggle')
const sounds = createGameSound()
const selection = new Set()
const SESSION_KEY = 'gkp-seat'
const PROFILE_KEY = 'gkp-profile'
const tokens = 'gkp-tokens'
let session = read(SESSION_KEY, null)
let profile = read(PROFILE_KEY, { name: '', avatar: 0 })
let invite = { code: '', pass: '' }
let pending = null
let entering = false
let state = null
let chaal = ''
let signature = ''
let mutating = false
let syncing = false
let connection = ''
let drift = 0
let syncFailures = 0
let retryAt = 0
let roomChangedAt = 0
let toastTimer
let pollTimer
let voice
let voiceLoading = false
let voiceSignature = ''

function read(key, fallback) {
  try { return JSON.parse(sessionStorage.getItem(key)) ?? fallback } catch { return fallback }
}

function write(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify(value)) } catch { /* The current page can still keep a session in memory. */ }
}

function newToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function request(op, data, identity = session) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12_000)
  try {
    const response = await fetch('/api/room', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...identity, ...data, op }),
      signal: controller.signal
    })
    const result = await response.json().catch(() => null)
    if (response.ok && result) return result
    const retry = response.headers.get('Retry-After')
    const retryMs = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : 0
    const message = response.status === 429 ? 'The game is busy. Please try again in a moment.' : 'Could not reach the room. Try again.'
    throw Object.assign(new Error(result?.error || message), { code: result?.code, status: response.status, retryMs })
  } catch (error) {
    if (!error.status) throw new Error('Could not reach the room. Check your connection and try again.')
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

function inform(message) {
  toast.textContent = message
  toast.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.hidden = true }, 4500)
}

function openDialog(html) {
  dialog.innerHTML = html
  if (!dialog.open) dialog.showModal()
  else dialog.querySelector('[autofocus],button')?.focus()
}

function showEntry(mode) {
  pending = null
  openDialog(entryForm(mode, profile, invite))
}

function dialogPrompt(glyph, title, body, actions) {
  openDialog(`<div class="dialog-top"><span class="step-icon">${icon(glyph)}</span><button type="button" class="icon-button" data-action="close" aria-label="Close dialog">${icon('x')}</button></div>
    <h2 id="dialog-title">${title}</h2><div class="dialog-copy">${body}</div><div class="dialog-actions">${actions}</div>`)
}

function showInvite() {
  dialogPrompt('link', 'Invite friends',
    `<p>Send this link or share the room ID and passcode.</p><div class="invite-codes"><p>Room ID <strong>${state.code}</strong></p><p>Passcode <strong>${state.pass}</strong></p></div>`,
    button('copy', 'Copy invite link', 'dark', 'copy'))
}

function homeScreen() {
  main.innerHTML = home()
  navCta.hidden = false
  soundToggle.hidden = true
  document.body.classList.remove('in-room')
  document.title = 'Ghar ke Patte! · The bluff card game'
}

function syncSoundButton() {
  soundToggle.hidden = !sounds.available
  soundToggle.setAttribute('aria-pressed', String(sounds.enabled))
  soundToggle.title = sounds.enabled ? 'Mute game sound effects' : 'Enable game sound effects'
  soundToggle.innerHTML = icon(sounds.enabled ? 'volume-2' : 'volume-x')
}

function latestPlayId(game) {
  return game?.last ? game.log.find((event) => event.type === 'play')?.id : null
}

function paintRoom(next) {
  if (state && next.revision < state.revision) return
  if (!state || next.revision !== state.revision) roomChangedAt = Date.now()
  if (!state || next.game?.id !== state.game?.id || next.game?.round !== state.game?.round) chaal = ''
  if (state?.game?.id !== next.game?.id || next.phase !== 'playing') selection.clear()
  const handIds = new Set(next.hand.map((card) => card.id))
  for (const id of selection) if (!handIds.has(id)) selection.delete(id)
  const sameMatch = next.game && next.game.id === state?.game?.id
  const nextPlay = latestPlayId(next.game)
  const newPlay = sameMatch && next.phase === 'playing' && nextPlay &&
    nextPlay !== latestPlayId(state.game)
  const finished = sameMatch && state.phase === 'playing' && next.phase === 'finished'
  const place = next.game ? next.game.rankings.indexOf(next.me) + 1 : 0
  const placed = sameMatch && place > 0 && !state.game.rankings.includes(next.me)
  const dealt = state?.phase === 'lobby' && next.phase === 'playing'
  const latestCheck = next.game?.reveal && next.game.log.find((event) => event.type === 'check')
  const checked = sameMatch && latestCheck && !state.game.log.some((event) => event.id === latestCheck.id)
  if (next.phase !== state?.phase || next.game?.step !== state?.game?.step || next.game?.id !== state?.game?.id) {
    if (next.phase === 'playing') {
      const player = next.players.find((seat) => seat.id === next.game.turnId)
      const roundChaal = next.game.claim ? ` Chaal ${next.game.claim}.` : ''
      const last = newPlay && next.players.find((seat) => seat.id === next.game.last.playerId)
      const count = next.game.last?.count
      const play = last ? ` ${last.name} threw ${count} ${count === 1 ? 'card' : 'cards'}.` : ''
      const ranking = placed ? `You finished ${ordinal(place)}. ` : ''
      announcement.textContent = `${ranking}Round ${next.game.round}.${roundChaal}${play} ${player?.id === next.me ? 'Your turn.' : `${player?.name}’s turn.`}`
    } else if (next.phase === 'finished') {
      const winner = next.players.find((seat) => seat.id === next.game.rankings[0])
      announcement.textContent = place === 1 ? 'You win!' : winner ? `${winner.name} wins.` : 'The game is over.'
    } else {
      announcement.textContent = 'You are in the lobby.'
    }
  }
  const html = roomLayout(next, selection, chaal)
  const firstPaint = !state
  state = next
  drift = next.now - Date.now()
  if (signature !== html) {
    const focused = main.contains(document.activeElement) ? document.activeElement : null
    const action = focused?.dataset.action
    const card = focused?.dataset.card
    const player = focused?.dataset.playerId
    const id = focused?.id
    const activity = main.querySelector('.activity details')?.open
    const logPosition = main.querySelector('.activity ol')?.scrollTop
    const handPosition = main.querySelector('.hand-cards')?.scrollLeft
    main.innerHTML = html
    if (newPlay) main.querySelector('.table-pile')?.classList.add('is-dealing')
    if (finished || placed) main.querySelector('[data-celebration]')?.classList.add('celebrating')
    if (activity === false) main.querySelector('.activity details')?.removeAttribute('open')
    if (logPosition && main.querySelector('.activity ol')) main.querySelector('.activity ol').scrollTop = logPosition
    if (handPosition && main.querySelector('.hand-cards')) main.querySelector('.hand-cards').scrollLeft = handPosition
    voiceSignature = ''
    voiceUI()
    const restore = id ? document.getElementById(id) : [...main.querySelectorAll('[data-action]')].find((element) =>
      action && element.dataset.action === action && element.dataset.card === card && element.dataset.playerId === player)
    if (focused && !dialog.open) (restore && !restore.disabled ? restore : main.querySelector('#table-status') || main).focus({ preventScroll: true })
    signature = html
  }
  if (finished) sounds.play('win')
  else if (placed) sounds.play('place')
  else if (checked) sounds.play(next.game.reveal.truthful ? 'match' : 'bluff')
  else if (newPlay) sounds.play('play')
  else if (dealt) sounds.play('deal')
  navCta.hidden = true
  document.body.classList.add('in-room')
  document.title = `${state.code} · Ghar ke Patte!`
  updateClock()
  updateConnection()
  if (firstPaint) {
    syncSoundButton()
    window.scrollTo(0, 0)
    if (!dialog.open) main.focus({ preventScroll: true })
  }
}

function applySync(next) {
  if (!next.unchanged) {
    paintRoom(next)
    return
  }
  if (!state || next.revision !== state.revision || next.online.length !== state.players.length) return
  const players = state.players.map((player, index) => {
    const online = next.online[index] === '1'
    return online === player.online ? player : { ...player, online }
  })
  if (next.voiceAvailable !== state.voiceAvailable || players.some((player, index) => player !== state.players[index])) {
    paintRoom({ ...state, players, now: next.now, voiceAvailable: next.voiceAvailable })
  } else {
    drift = next.now - Date.now()
    updateClock()
  }
}

function updateClock() {
  const display = document.querySelector('#turn-clock')
  if (!display || !state?.game?.deadline) return
  const seconds = Math.max(0, Math.ceil((state.game.deadline - Date.now() - drift) / 1000))
  const minutes = Math.floor(seconds / 60)
  display.textContent = `${minutes}:${String(seconds % 60).padStart(2, '0')}`
}

function updateConnection() {
  const status = document.querySelector('#connection-status')
  if (!status) return
  status.textContent = connection
  status.hidden = !connection
}

function queueSync(immediate = false) {
  clearTimeout(pollTimer)
  if (!session) return
  const active = Date.now() - roomChangedAt < 12_000
  let interval = active ? 3200 : 6000
  if (state?.phase === 'playing') interval = active ? 2200 : 3800
  if (state?.phase === 'finished') interval = 9000
  if (document.hidden) interval = 22_000
  const wait = Math.max(immediate ? 0 : interval, retryAt - Date.now())
  pollTimer = setTimeout(sync, wait + Math.random() * (wait ? Math.min(1800, wait * 0.18) : 0))
}

async function sync() {
  if (!session || syncing || mutating) {
    queueSync()
    return
  }
  const current = session
  syncing = true
  try {
    const next = await request('sync', { revision: state?.revision, me: state?.me }, current)
    if (session !== current || mutating) return
    syncFailures = 0
    retryAt = 0
    connection = ''
    applySync(next)
    updateConnection()
  } catch (error) {
    if (session !== current || mutating) return
    if (error.code === 'room_missing' || error.code === 'seat_missing') reset(false, error.message)
    else {
      syncFailures = Math.min(syncFailures + 1, 6)
      const backoff = Math.min(60_000, 1250 * 2 ** syncFailures)
      retryAt = Date.now() + Math.max(backoff, error.retryMs || 0)
      connection = error.status === 429 ? 'Busy. Retrying…' : 'Reconnecting…'
      if (!state && syncFailures === 1) inform('Reconnecting to your room…')
      updateConnection()
    }
  } finally {
    syncing = false
    queueSync()
  }
}

async function enter(form) {
  if (entering) return
  const data = new FormData(form)
  const op = form.dataset.form === 'host' ? 'create' : 'join'
  const name = String(data.get('name'))
  const avatar = Number(data.get('avatar'))
  const code = String(data.get('code') || '').trim().toUpperCase()
  const pass = String(data.get('pass') || '').trim().toUpperCase()
  const errorText = form.querySelector('.form-error')
  if (op === 'join' && !CODE_PATTERN.test(code)) {
    errorText.textContent = 'Enter the six characters of your room ID.'
    errorText.hidden = false
    return
  }
  if (!pending || pending.code !== code) {
    const saved = read(tokens, {})[code]
    pending = { code, token: saved || newToken() }
  }
  const submission = pending
  entering = true
  const submit = form.querySelector('button[type="submit"]')
  submit.disabled = true
  errorText.hidden = true
  try {
    const next = await request(op, {
      name, avatar, code, pass, options: { capacity: Number(data.get('capacity')), decks: Number(data.get('decks')), places: Number(data.get('winners')) }
    }, submission)
    session = { code: next.code, token: submission.token }
    write(tokens, { ...read(tokens, {}), [session.code]: session.token })
    profile = { name, avatar }
    write(PROFILE_KEY, profile)
    write(SESSION_KEY, session)
    connection = ''
    dialog.close()
    paintRoom(next)
    queueSync()
  } catch (error) {
    if (errorText.isConnected) {
      errorText.textContent = error.message || 'Could not reach the game. Try again.'
      errorText.hidden = false
    }
  } finally {
    entering = false
    submit.disabled = false
  }
}

function reset(keepSeat, message) {
  if (!keepSeat && session) {
    const saved = read(tokens, {})
    delete saved[session.code]
    write(tokens, saved)
  }
  if (state) invite = { code: state.code, pass: state.pass }
  session = null
  state = null
  signature = ''
  syncFailures = 0
  retryAt = 0
  selection.clear()
  chaal = ''
  write(SESSION_KEY, null)
  void voice?.leave()
  clearTimeout(pollTimer)
  if (dialog.open) dialog.close()
  homeScreen()
  window.scrollTo(0, 0)
  main.focus({ preventScroll: true })
  if (message) inform(message)
}

function updateMoveControls() {
  if (!state?.game) return
  const play = main.querySelector('[data-action="play"]')
  if (!play) return
  play.querySelector('span').textContent = selection.size ? `Play ${selection.size}` : 'Play'
  play.disabled = mutating || state.game.turnId !== state.me || !selection.size || !(state.game.claim || chaal)
  signature = roomLayout(state, selection, chaal)
}

async function changeRoom(op, element, extra = {}) {
  if (mutating || !state) return
  mutating = true
  element.disabled = true
  const previous = state
  let refresh = false
  try {
    const next = await request(op, extra)
    if (op === 'leave') {
      reset(previous.phase !== 'lobby')
      return
    }
    if (op === 'move' && extra.move === 'play' && previous.game?.step !== next.game?.step) selection.clear()
    syncFailures = 0
    retryAt = 0
    connection = ''
    paintRoom(next)
  } catch (error) {
    refresh = error.status === 409
    if (error.retryMs) retryAt = Math.max(retryAt, Date.now() + error.retryMs)
    inform(error.message || 'Could not update the room. Try again.')
  } finally {
    mutating = false
    if (element.isConnected) element.disabled = false
    if (op === 'move') updateMoveControls()
    queueSync(refresh)
  }
}

function voiceUI() {
  const controls = document.querySelector('#voice-controls')
  if (!controls || !state) return
  const info = voice?.state()
  const connected = info?.connected
  let content
  if (voiceLoading || info?.joining) content = '<p role="status">Connecting to room voice…</p>'
  else if (!state.voiceAvailable) content = '<p>Voice is unavailable on this server. You can still play.</p>'
  else if (!connected) content = `<p>Join to hear the table. Your microphone starts muted.</p>${button('voice-join', 'Join voice', 'outline', 'headphones')}`
  else {
    content = `<p class="voice-status" role="status"><span class="turn-dot"></span>${info.reconnecting ? 'Reconnecting' : 'Connected'} · ${info.people.size} in voice</p>
      <div class="voice-buttons">${button('voice-mic', info.mic ? 'Mute mic' : 'Unmute mic', 'outline', info.mic ? 'mic' : 'mic-off', info.working ? 'disabled' : '')}
      ${button('voice-speakers', info.blocked || info.deafened ? 'Enable audio' : 'Mute audio', 'outline', info.deafened ? 'volume-x' : 'volume-2')}</div>
      <button type="button" class="subtle-button voice-leave" data-action="voice-leave">Leave voice</button>`
  }
  if (voiceSignature !== content) {
    const id = controls.contains(document.activeElement) && document.activeElement.dataset.action
    controls.innerHTML = content
    voiceSignature = content
    if (id && !dialog.open) controls.querySelector(`[data-action="${id}"]:not(:disabled)`)?.focus({ preventScroll: true })
  }
  for (const tile of main.querySelectorAll('[data-player]')) {
    const person = connected && info.people.get(tile.dataset.player)
    const indicator = tile.querySelector('.player-voice')
    if (!indicator) continue
    tile.classList.toggle('speaking', Boolean(person?.speaking && !person.muted && !info?.deafened))
    const mine = tile.dataset.player === state.me
    const markup = person ? mine
      ? `<span aria-label="${person.mic ? 'Your microphone is on' : 'Your microphone is muted'}" role="img">${icon(person.mic ? 'mic' : 'mic-off')}</span>`
      : `<button class="icon-button mute-player" type="button" data-action="mute-player" aria-label="${person.muted ? 'Unmute' : 'Mute'} ${esc(tile.querySelector('strong').title)}" title="${person.mic ? 'Microphone on' : 'Microphone muted'}">${icon(person.muted ? 'volume-x' : person.mic ? 'mic' : 'mic-off')}</button>`
      : ''
    if (indicator.dataset.markup !== markup) {
      const focused = indicator.contains(document.activeElement)
      indicator.innerHTML = markup
      indicator.dataset.markup = markup
      if (focused) indicator.querySelector('button')?.focus({ preventScroll: true })
    }
  }
}

async function joinVoice() {
  if (voiceLoading || !state?.voiceAvailable) return
  const current = session
  if (!voice) {
    voiceLoading = true
    voiceUI()
    try {
      const { createVoice } = await import('./voice.js')
      voice = createVoice(document.querySelector('#voice-audio'), voiceUI, inform)
    } catch {
      inform('Voice could not load. Try again.')
    } finally {
      voiceLoading = false
      voiceUI()
    }
  }
  if (session === current) await voice?.join(() => request('voice', {}, current))
}

async function copyInvite() {
  const url = new URL(location.pathname, location.origin)
  url.hash = `join=${state.code}.${state.pass}`
  try {
    await navigator.clipboard.writeText(url.href)
    dialog.querySelector('[data-action="copy"] span').textContent = 'Invite link copied'
  } catch {
    const existing = dialog.querySelector('.invite-link')
    if (existing) { existing.select(); return }
    const label = document.createElement('label')
    label.className = 'field'
    label.textContent = 'Copy this invite link'
    const input = document.createElement('input')
    input.className = 'invite-link'
    input.readOnly = true
    input.value = url.href
    label.appendChild(input)
    dialog.querySelector('.dialog-copy').appendChild(label)
    input.select()
  }
}

document.addEventListener('click', (event) => {
  if (event.isTrusted) sounds.unlock()
  const element = event.target.closest('[data-action]')
  if (!element) return
  const { action } = element.dataset
  switch (action) {
    case 'host': case 'join': showEntry(action); break
    case 'rules': openDialog(rules()); break
    case 'close': dialog.close(); break
    case 'invite': showInvite(); break
    case 'copy': void copyInvite(); break
    case 'sound': sounds.toggle(); syncSoundButton(); break
    case 'leave':
      dialogPrompt('log-out', 'Leave the room?', state.phase === 'lobby' ? '<p>Your seat will open up.</p>' : '<p>You can rejoin your seat from this tab using the same room ID.</p>',
        button('close', 'Stay', 'outline') + button('confirm-leave', 'Leave room', 'dark', 'log-out'))
      break
    case 'confirm-leave': void changeRoom('leave', element); break
    case 'start': case 'rematch': void changeRoom(action, element); break
    case 'remove': void changeRoom('remove', element, { playerId: element.dataset.playerId }); break
    case 'card': {
      const id = Number(element.dataset.card)
      if (selection.has(id)) selection.delete(id)
      else selection.add(id)
      element.setAttribute('aria-pressed', selection.has(id))
      updateMoveControls()
      break
    }
    case 'play': case 'pass': case 'check':
      void changeRoom('move', element, { move: action, cards: [...selection], claim: chaal, step: state.game.step, gameId: state.game.id })
      break
    case 'voice-join': void joinVoice(); break
    case 'voice-leave': void voice?.leave(); break
    case 'voice-mic': void voice?.mic(); break
    case 'voice-speakers': void voice?.speakers(); break
    case 'mute-player': voice?.mutePlayer(element.closest('[data-player]').dataset.player); break
  }
})

document.addEventListener('submit', (event) => {
  if (!event.target.matches('[data-form]')) return
  if (event.isTrusted) sounds.unlock()
  event.preventDefault()
  if (!event.target.querySelector('button[type="submit"]').disabled) void enter(event.target)
})

document.addEventListener('change', (event) => {
  if (event.target.name === 'capacity') fillWinnerOptions(event.target.form.elements.winners, Number(event.target.value))
  else if (event.target.id === 'chaal-number') {
    chaal = event.target.value
    updateMoveControls()
  }
})

dialog.addEventListener('pointerdown', (event) => {
  if (event.target !== dialog) return
  const bounds = dialog.getBoundingClientRect()
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close()
})

function readInvite() {
  const match = location.hash.match(/^#join=([A-Z2-9]{6})\.([A-Z2-9]{8})$/i)
  if (!match) return
  invite = { code: match[1].toUpperCase(), pass: match[2].toUpperCase() }
  history.replaceState(null, '', location.pathname + location.search)
  if (!session) showEntry('join')
}

document.querySelector('.brand').addEventListener('click', (event) => {
  if (!state) return
  event.preventDefault()
  main.querySelector('[data-action="leave"]')?.click()
})
window.addEventListener('hashchange', readInvite)
window.addEventListener('online', () => queueSync(true))
document.addEventListener('visibilitychange', () => queueSync(!document.hidden))
setInterval(updateClock, 250)

if (session) {
  navCta.hidden = true
  main.innerHTML = '<div class="wrap reconnecting" role="status">Reconnecting to your room…</div>'
  queueSync(true)
} else {
  homeScreen()
}
readInvite()
