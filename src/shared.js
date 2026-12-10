export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
export const SUITS = ['♠', '♥', '♣', '♦']
export const SUIT_NAMES = ['spades', 'hearts', 'clubs', 'diamonds']
export const RANK_NAMES = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' }
export const AVATARS = ['♠', '♥', '♣', '♦', '✦', '☀', '☾', '❋']
export const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/
export const TOKEN_PATTERN = /^[a-f0-9]{48}$/
export const TURN_MS = 30_000
export const ONLINE_MS = 65_000

export function ordinal(number) {
  const lastTwo = number % 100
  return number + (lastTwo >= 11 && lastTwo <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[number % 10] || 'th')
}

export function rankName(rank, count = 1) {
  const name = RANK_NAMES[rank] || rank
  return count === 1 ? name : `${name}s`
}
