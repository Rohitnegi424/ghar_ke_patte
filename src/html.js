import { AVATARS, RANKS, RANK_NAMES, SUITS, SUIT_NAMES, ordinal, rankName } from './shared.js'

const icons = import.meta.glob('../node_modules/lucide/icons/{arrow-right,arrow-up-right,book-open,check,chevron-right,clock-3,copy,crown,headphones,layers-2,link,log-out,mic,mic-off,plus,rotate-ccw,shield,user-round,users,volume-2,volume-x,x}.svg', {
  eager: true, query: '?raw', import: 'default'
})

export const icon = (name) => (icons[`../node_modules/lucide/icons/${name}.svg`] || '').replace('<svg', '<svg aria-hidden="true" focusable="false"')
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
export const button = (action, label, style = 'outline', glyph = '', extra = '') =>
  `<button type="button" class="button button-${style}" data-action="${action}" ${extra}>${glyph ? icon(glyph) : ''}<span>${label}</span></button>`

const steps = [
  ['layers-2', 'Set the chaal', 'The first player chooses a chaal number and plays face down. That number stays in play until the next round.'],
  ['shield', 'Bluff or check', 'Play, pass, or check whether every card in the last play matches the chaal. The player who loses the check takes the pile.'],
  ['crown', 'Empty your hand', 'Get rid of your cards and survive the check to place. The first player out takes the win.']
]

export function home() {
  return `<div class="wrap home">
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-copy">
        <p class="eyebrow"><span class="eyebrow-mark" aria-hidden="true">✦</span> THE ONLINE BLUFF CARD GAME</p>
        <h1 id="hero-title">Ghar ke<br><em>Patte<span>!</span></em></h1>
        <p class="hero-description">A private card table for your people. Play your hand, call their bluff, and be the first to run out of cards.</p>
        <div class="hero-actions">
          ${button('host', 'Host a room', 'dark', 'plus')}
          ${button('join', 'Join a room', 'outline', 'arrow-right')}
        </div>
        <ul class="features" aria-label="Game features">
          <li>${icon('users')} Up to 20 players</li><li>${icon('shield')} No accounts</li><li>${icon('mic')} Room voice</li>
        </ul>
      </div>
      <div class="hero-art"><img src="/lobby-art.webp" width="800" height="1000" alt="" fetchpriority="high"></div>
    </section>
    <section class="how-section" aria-labelledby="how-title">
      <div class="section-heading"><h2 id="how-title">How to play</h2><button class="subtle-button link-button" type="button" data-action="rules">Read the rules ${icon('arrow-up-right')}</button></div>
      <ol class="step-grid">${steps.map(([glyph, title, copy]) => `<li><span class="step-icon">${icon(glyph)}</span><div><h3>${title}</h3><p>${copy}</p></div></li>`).join('')}</ol>
    </section>
  </div>`
}

const optionRange = (end, selected, start = 1) => Array.from({ length: end - start + 1 }, (_, index) => {
  const num = index + start
  return `<option value="${num}" ${num === selected ? 'selected' : ''}>${num}</option>`
}).join('')

export function entryForm(mode, profile, invite) {
  const hosting = mode === 'host'
  return `<div class="dialog-top"><span class="step-icon">${icon(hosting ? 'plus' : 'arrow-right')}</span><button class="icon-button" type="button" data-action="close" aria-label="Close dialog">${icon('x')}</button></div>
    <h2 id="dialog-title">${hosting ? 'Host a room' : 'Join a room'}</h2>
    <p class="dialog-copy">${hosting ? 'Choose the seats, decks and how many players can earn a winning place.' : 'Enter the room ID and passcode from your host.'}</p>
    <form data-form="${mode}">
      <label class="field">Display name<input name="name" maxlength="40" autocomplete="nickname" placeholder="Your name" value="${esc(profile.name)}" required autofocus></label>
      <fieldset class="avatar-picker"><legend>Player icon</legend><div>
        ${AVATARS.map((avatar, index) => `<label title="Icon ${index + 1}"><input type="radio" name="avatar" value="${index}" aria-label="Player icon ${index + 1}" ${profile.avatar === index ? 'checked' : ''}><span class="avatar tone-${index}" aria-hidden="true">${avatar}</span></label>`).join('')}
      </div></fieldset>
      ${hosting ? `<div class="form-grid">
        <label class="field">Seats<select name="capacity">${optionRange(20, 8, 2)}</select></label>
        <label class="field">Decks<select name="decks">${optionRange(6, 1)}</select></label>
        <label class="field">Winners<select name="winners">${optionRange(8, 3)}</select></label>
      </div>` : `<div class="form-grid two">
        <label class="field">Room ID<input name="code" class="code-input" value="${esc(invite.code)}" maxlength="6" minlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="6 characters" required></label>
        <label class="field">Passcode<input name="pass" class="code-input" value="${esc(invite.pass)}" maxlength="8" minlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="8 characters" required></label>
      </div>`}
      <p class="form-error" role="alert" hidden></p>
      <button class="button button-dark wide" type="submit">${hosting ? 'Create room' : 'Take a seat'} ${icon('arrow-right')}</button>
    </form>`
}

export function fillWinnerOptions(select, capacity) {
  select.innerHTML = optionRange(capacity, Math.min(Number(select.value) || 1, capacity))
}

export function rules() {
  return `<div class="dialog-top"><span class="step-icon">${icon('book-open')}</span><button class="icon-button" type="button" data-action="close" aria-label="Close dialog">${icon('x')}</button></div>
    <h2 id="dialog-title">How to play</h2>
    <ol class="rule-list">
      <li><strong>Deal the cards.</strong> The host chooses the decks, seat limit and number of winners. Everyone gets a random hand of nearly equal size. The first player and direction are chosen at random.</li>
      <li><strong>Set the chaal.</strong> The first player in each round chooses a card value and plays one or more cards face down. For a chaal of 5, everyone plays their cards as 5s until a new round starts. Players can bluff by laying other cards face down.</li>
      <li><strong>Play, pass or check.</strong> Check reveals the latest cards played, even if others have passed since. If every revealed card matches the chaal number, the checker takes the whole pile. If any card differs, the player who laid the cards takes it.</li>
      <li><strong>Start the next round.</strong> The checker sets the new chaal if they catch a bluff. If all the cards match, the player who laid them sets it. If that player just placed, the next eligible player in turn order opens. When everyone else passes, discard the pile and let the next eligible player after the last play open.</li>
      <li><strong>Rank the winners.</strong> Your final play must stand before you earn a place. The match ends once the chosen number of winners has been ranked. If the host chose a place for everyone, the final player takes the last spot automatically.</li>
    </ol>
    <button type="button" class="button button-dark wide" data-action="close">Got it</button>`
}

function playerTile(player, state) {
  const isMe = player.id === state.me
  const isHost = player.id === state.hostId
  const turn = player.id === state.game?.turnId && state.phase === 'playing'
  const lobby = state.phase === 'lobby'
  const info = player.rank ? `${ordinal(player.rank)} place` : lobby ? (player.online ? 'Ready' : 'Away') : `${player.count} ${player.count === 1 ? 'card' : 'cards'}${player.online ? '' : ' · Away'}`
  const remove = lobby && !player.online && state.me === state.hostId && !isMe
  return `<li class="player-tile ${turn ? 'current-turn' : ''}" data-player="${player.id}">
    <span class="avatar tone-${player.avatar}" aria-hidden="true">${AVATARS[player.avatar]}</span>
    <span class="player-details"><strong title="${esc(player.name)}">${esc(player.name)}${isMe ? ' <small>(you)</small>' : ''}</strong><span>${turn ? 'Playing · ' : ''}${info}</span></span>
    ${remove ? `<button class="icon-button remove-player" type="button" data-action="remove" data-player-id="${player.id}" aria-label="Remove ${esc(player.name)}">${icon('x')}</button>` : `<span class="player-meta">${isHost ? `<span class="host-crown" role="img" aria-label="Host">${icon('crown')}</span>` : ''}<span class="player-voice"></span></span>`}
  </li>`
}

const roster = (state) => `<section class="panel roster"><div class="panel-heading"><h2>Players</h2><span class="count-chip">${state.players.length} / ${state.options.capacity}</span></div>
  <ul class="player-grid">${state.players.map((player) => playerTile(player, state)).join('')}</ul></section>`

export function roomLayout(state, selection, chaal) {
  const isHost = state.me === state.hostId
  const lobby = state.phase === 'lobby'
  const winnerCount = state.game?.places ?? state.options.places
  return `<div class="wrap room-page">
    <div class="room-heading">
      <div><p class="eyebrow"><span class="eyebrow-mark" aria-hidden="true">✦</span> PRIVATE TABLE <span class="room-key">${state.code}</span></p>
      <h1>${lobby ? 'The lobby' : state.phase === 'finished' ? 'Final standings' : 'The table'}</h1></div>
      <div class="room-actions">${lobby ? button('invite', 'Invite friends', 'dark', 'link') : ''}${button('leave', 'Leave', 'outline', 'log-out')}</div>
    </div>
    <div class="room-pills"><span>${icon('users')} ${state.players.length} / ${state.options.capacity} seats</span><span>${icon('layers-2')} ${state.options.decks} ${state.options.decks === 1 ? 'deck' : 'decks'}</span><span>${icon('crown')} ${winnerCount} ${winnerCount === 1 ? 'winner' : 'winners'}</span><span id="connection-status" class="connection-status" role="status" hidden></span></div>
    <div class="room-columns">
      <div class="room-main">
        ${lobby ? lobbyTable(state, isHost) : state.phase === 'finished' ? results(state, isHost) : table(state)}
        ${state.phase === 'playing' ? hand(state, selection, chaal) : ''}
        ${!lobby ? activity(state.game) : ''}
      </div>
      <aside class="room-side" aria-label="Players and voice">
        <section class="panel voice-panel" aria-labelledby="voice-title"><div class="panel-heading"><h2 id="voice-title">${icon('headphones')} Room voice</h2></div><div id="voice-controls"></div></section>
        ${roster(state)}
      </aside>
    </div></div>`
}

function lobbyTable(state, isHost) {
  const canStart = state.players.length >= 2 && state.players.every((player) => player.online)
  return `<section class="felt lobby-felt">
    <div class="pile-art" aria-hidden="true"><span></span><span></span><span>♠</span></div>
    <h2>Take a seat.</h2>
    <p>${isHost ? 'Share the invite to get your friends around the table.' : 'The host will deal when the table is ready.'}</p>
    <div class="lobby-codes"><div><span>ROOM ID</span><strong>${state.code}</strong></div><div><span>PASSCODE</span><strong>${state.pass}</strong></div></div>
    ${isHost ? `${button('start', 'Deal the cards', 'cream', 'arrow-right', canStart ? '' : 'disabled')}
      <p class="start-note">${canStart ? 'You can deal before all seats are full.' : state.players.length < 2 ? 'At least two players are needed to deal.' : 'Wait for away players or remove them from the lobby.'}</p>` : ''}
    </section>`
}

function cardFace(card) {
  return `<span class="card-rank">${card.rank}<span>${SUITS[card.suit]}</span></span><span class="card-suit" aria-hidden="true">${SUITS[card.suit]}</span>`
}

const red = (card) => card.suit === 1 || card.suit === 3
const labelCard = (card) => `${RANK_NAMES[card.rank] || card.rank} of ${SUIT_NAMES[card.suit]}`

function revealPanel(reveal) {
  if (!reveal) return ''
  return `<div class="reveal">
    <div><strong>${reveal.truthful ? 'The cards matched the chaal.' : 'Bluff caught!'}</strong>
      <p>${esc(reveal.loser)} picked up ${reveal.count} ${reveal.count === 1 ? 'card' : 'cards'}.</p>
      <p>${esc(reveal.playedBy)}’s cards were checked against chaal ${reveal.claim}.</p></div>
    <div class="reveal-cards" aria-label="Revealed cards">${reveal.cards.map((card) => `<span class="playing-card mini ${red(card) ? 'red' : ''}" role="img" aria-label="${labelCard(card)}">${cardFace(card)}</span>`).join('')}</div>
  </div>`
}

function tablePile(game, last) {
  const shown = Math.min(game.pileCount, 7)
  const thrown = last ? game.last.count : 0
  const cardBacks = (count) => '<span class="table-card-back"></span>'.repeat(count)
  return `<div class="table-play">
    ${last ? `<div class="last-player" role="group" aria-label="Latest play">
      <span class="avatar tone-${last.avatar}" aria-hidden="true">${AVATARS[last.avatar]}</span>
      <span class="last-player-details">
        <strong title="${esc(last.name)}">${esc(last.name)}</strong>
        <span>${thrown} ${thrown === 1 ? 'card thrown' : 'cards thrown'}</span>
      </span>
    </div>` : ''}
    <div class="table-pile" aria-hidden="true">
      ${shown ? `<div class="table-stack">${cardBacks(shown)}</div>
        <div class="table-flight">${cardBacks(Math.min(thrown, 4))}</div>` : '<span class="empty-pile"></span>'}
    </div>
    <div class="pile-info"><span>${game.pileCount} in pile</span><span>${game.discarded} discarded</span></div>
  </div>`
}

const confetti = `<div class="table-confetti" aria-hidden="true">${'<span></span>'.repeat(12)}</div>`

function table(state) {
  const { game } = state
  const turn = state.players.find((player) => player.id === game.turnId)
  const last = state.players.find((player) => player.id === game.last?.playerId)
  const me = game.turnId === state.me
  return `<section class="felt game-felt" aria-labelledby="table-status" data-celebration>
    ${game.rankings.includes(state.me) ? confetti : ''}
    <div class="felt-top"><span>ROUND ${game.round}</span><span>${game.direction === 1 ? '↻ Clockwise' : '↺ Counterclockwise'}</span><span class="turn-clock">${icon('clock-3')} <span id="turn-clock">—</span></span></div>
    <div class="felt-center">
      <h2 id="table-status" tabindex="-1">${game.claim ? `Chaal ${game.claim}` : 'Set the chaal'}</h2>
      ${!last ? '<p>The opening player chooses the chaal number for this round.</p>' : ''}
      ${tablePile(game, last)}
    </div>
    <div class="turn-banner ${me ? 'your-turn' : ''}"><span class="turn-dot"></span><strong>${me ? 'Your turn' : `${esc(turn?.name)}’s turn`}</strong><span>${me ? (game.claim ? 'Play, check or pass' : 'Choose the chaal and play') : 'Waiting for their move'}</span></div>
  </section>${revealPanel(game.reveal)}`
}

function hand(state, selection, chaal) {
  const { game } = state
  const ownTurn = game.turnId === state.me
  const handCards = [...state.hand].sort((a, b) => RANKS.indexOf(a.rank) - RANKS.indexOf(b.rank) || a.suit - b.suit || a.id - b.id)
  const selected = handCards.filter((card) => selection.has(card.id)).length
  const place = game.rankings.indexOf(state.me) + 1
  return `<section class="panel hand-panel" aria-labelledby="hand-title">
    <div class="panel-heading"><h2 id="hand-title">Your hand</h2><span class="count-chip">${handCards.length} ${handCards.length === 1 ? 'card' : 'cards'}</span></div>
    ${handCards.length ? `<div class="hand-cards" aria-label="Select cards to play">${handCards.map((card) => `<button type="button" class="playing-card ${red(card) ? 'red' : ''}" aria-label="${labelCard(card)}" aria-pressed="${selection.has(card.id)}" data-action="card" data-card="${card.id}">${cardFace(card)}</button>`).join('')}</div>` : `<p class="hand-empty">${place ? `You finished ${ordinal(place)}. You can watch the rest of the match.` : 'Your hand is empty. Waiting for your final play to stand.'}</p>`}
    <div class="move-controls">
      ${!game.claim && ownTurn ? `<label class="field chaal-field">Chaal number<select id="chaal-number"><option value="">Pick a card value</option>${RANKS.map((rank) => `<option value="${rank}" ${rank === chaal ? 'selected' : ''}>${rankName(rank)}</option>`).join('')}</select></label>` : ''}
      <div class="move-buttons">
        ${button('play', selected ? `Play ${selected}` : 'Play', 'dark', 'arrow-right', ownTurn && selected && (game.claim || chaal) ? '' : 'disabled')}
        ${button('check', 'Check', 'outline', 'shield', ownTurn && game.last && game.last.playerId !== state.me ? '' : 'disabled')}
        ${button('pass', 'Pass', 'outline', 'chevron-right', ownTurn && game.last ? '' : 'disabled')}
      </div>
    </div></section>`
}

const activity = (game) => `<section class="panel activity"><details open><summary>Table activity</summary><ol>${game.log.map((line) => `<li><span aria-hidden="true">${line.type === 'rank' ? '♛' : line.type === 'check' ? '✦' : '·'}</span>${esc(line.message)}</li>`).join('')}</ol></details></section>`

function results(state, isHost) {
  const winner = state.players.find((player) => player.id === state.game.rankings[0])
  const title = winner?.id === state.me ? 'You win!' : winner ? `${esc(winner.name)} wins!` : 'That’s the match.'
  return `<section class="felt results-felt" data-celebration>${confetti}<span class="results-crown">${icon('crown')}</span><h2>${title}</h2>
    <ol class="standings">${state.game.rankings.map((id, index) => {
      const player = state.players.find((other) => other.id === id)
      return `<li><span>${ordinal(index + 1)}</span><span class="avatar tone-${player.avatar}" aria-hidden="true">${AVATARS[player.avatar]}</span><strong>${esc(player.name)}${id === state.me ? ' (you)' : ''}</strong></li>`
    }).join('')}</ol>${isHost ? button('rematch', 'Back to lobby', 'cream', 'rotate-ccw') : '<p>Waiting for the host to reopen the table.</p>'}
  </section>${revealPanel(state.game.reveal)}`
}
