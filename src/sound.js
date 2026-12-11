const preference = 'gkp-game-sound'
const volume = 0.32

// Each note contains a frequency, a start offset, and a duration (in seconds).
const melodies = {
  deal: [[260, 0, 0.052], [310, 0.065, 0.06], [380, 0.135, 0.075]],
  play: [[235, 0.045, 0.09]],
  match: [[440, 0, 0.1], [587, 0.095, 0.17]],
  bluff: [[494, 0, 0.1], [330, 0.1, 0.16]],
  place: [[523, 0, 0.11], [659, 0.1, 0.12], [784, 0.2, 0.22]],
  win: [[523, 0, 0.14], [659, 0.13, 0.15], [784, 0.26, 0.15], [659, 0.4, 0.31], [784, 0.4, 0.31], [1047, 0.4, 0.38]]
}

export function createGameSound() {
  const AudioEngine = window.AudioContext || window.webkitAudioContext
  let enabled = true
  let engine
  let master
  let paper
  try { enabled = localStorage.getItem(preference) !== 'muted' } catch { /* The preference still works for this visit. */ }

  function unlock() {
    if (!enabled || !AudioEngine) return
    try {
      if (!engine) {
        engine = new AudioEngine()
        master = engine.createGain()
        master.gain.value = volume
        master.connect(engine.destination)
      }
      if (engine.state !== 'running') void engine.resume().catch(() => {})
    } catch { /* Game play is independent of sound support. */ }
  }

  function toggle() {
    enabled = !enabled
    try { localStorage.setItem(preference, enabled ? 'on' : 'muted') } catch { /* Keep the in-page setting. */ }
    if (master) master.gain.setTargetAtTime(enabled ? volume : 0, engine.currentTime, 0.01)
    if (enabled) unlock()
  }

  function startSound(source, when, length, peak, output = source) {
    const gain = engine.createGain()
    gain.gain.setValueAtTime(0.0001, when)
    gain.gain.exponentialRampToValueAtTime(peak, when + 0.008)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + length)
    output.connect(gain)
    gain.connect(master)
    source.start(when)
    source.stop(when + length)
  }

  function tickPaper(when, length) {
    if (!paper) {
      paper = engine.createBuffer(1, Math.ceil(engine.sampleRate * 0.16), engine.sampleRate)
      const samples = paper.getChannelData(0)
      for (let sample = 0; sample < samples.length; sample += 1) samples[sample] = Math.random() * 2 - 1
    }
    const source = engine.createBufferSource()
    source.buffer = paper
    const filter = engine.createBiquadFilter()
    filter.type = 'highpass'
    filter.frequency.value = 880
    source.connect(filter)
    startSound(source, when, length, 0.36, filter)
  }

  function play(effect) {
    if (!enabled || !master || document.hidden || engine?.state !== 'running') return
    const start = engine.currentTime + 0.015
    if (effect === 'deal' || effect === 'play') tickPaper(start, effect === 'deal' ? 0.16 : 0.08)
    for (const [frequency, offset, length] of melodies[effect]) {
      const note = engine.createOscillator()
      const when = start + offset
      note.type = effect === 'play' || effect === 'deal' ? 'sine' : 'triangle'
      note.frequency.setValueAtTime(frequency, when)
      if (effect === 'play') note.frequency.exponentialRampToValueAtTime(135, when + length)
      startSound(note, when, length, effect === 'win' ? 0.16 : 0.14)
    }
  }

  return {
    available: Boolean(AudioEngine), get enabled() { return enabled }, toggle, unlock, play
  }
}
