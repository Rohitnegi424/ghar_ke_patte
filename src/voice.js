import { Room, RoomEvent, Track } from 'livekit-client'

export function createVoice(audio, update, notify) {
  let room
  let joining = false
  let deafened = false
  let working = false
  const tracks = new Map()
  const muted = new Set()
  const changed = () => update()

  function applyMute() {
    for (const { element, owner } of tracks.values()) element.muted = deafened || muted.has(owner)
    changed()
  }

  function state() {
    const people = new Map()
    if (room) {
      for (const participant of [room.localParticipant, ...room.remoteParticipants.values()]) {
        if (!participant.identity) continue
        people.set(participant.identity, {
          mic: participant.isMicrophoneEnabled, speaking: participant.isSpeaking, muted: muted.has(participant.identity)
        })
      }
    }
    return {
      joining, connected: Boolean(room && room.state !== 'disconnected' && !joining), working,
      reconnecting: room?.state === 'reconnecting',
      deafened, mic: Boolean(room?.localParticipant.isMicrophoneEnabled),
      blocked: Boolean(room && !room.canPlaybackAudio), people
    }
  }

  function detach(track) {
    track.detach().forEach((element) => element.remove())
    tracks.delete(track)
  }

  async function join(credentials) {
    if (room || joining) return
    joining = true
    changed()
    const next = new Room({ adaptiveStream: true, publishDefaults: { audioPreset: { maxBitrate: 24_000 }, dtx: true, red: true } })
    room = next
    next.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
      if (room !== next || track.kind !== Track.Kind.Audio) return
      const element = track.attach()
      element.muted = deafened || muted.has(participant.identity)
      audio.appendChild(element)
      tracks.set(track, { element, owner: participant.identity })
    })
    next.on(RoomEvent.TrackUnsubscribed, detach)
    for (const event of [
      RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.ActiveSpeakersChanged,
      RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished,
      RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.AudioPlaybackStatusChanged,
      RoomEvent.ConnectionStateChanged
    ]) next.on(event, changed)
    next.on(RoomEvent.Disconnected, () => {
      if (room !== next) return
      room = null
      for (const track of tracks.keys()) detach(track)
      changed()
    })
    try {
      const { url, token } = await credentials()
      if (room !== next) return
      await next.connect(url, token)
      if (room === next) void next.startAudio().catch(() => changed())
    } catch {
      if (room === next) {
        await leave()
        notify('Could not connect to room voice. Try again.')
      }
    } finally {
      joining = false
      changed()
    }
  }

  async function leave() {
    const previous = room
    room = null
    muted.clear()
    deafened = false
    for (const track of tracks.keys()) detach(track)
    changed()
    await previous?.disconnect()
  }

  async function mic() {
    if (!room || working) return
    const current = room
    working = true
    changed()
    try {
      await current.localParticipant.setMicrophoneEnabled(!current.localParticipant.isMicrophoneEnabled, {
        echoCancellation: true, noiseSuppression: true, autoGainControl: true
      })
    } catch {
      if (room === current) notify('Could not use the microphone. Check your site permissions and try again.')
    } finally {
      working = false
      changed()
    }
  }

  async function speakers() {
    if (!room) return
    if (deafened || !room.canPlaybackAudio) {
      await room.startAudio().catch(() => notify('Tap to enable audio again.'))
      deafened = false
    } else {
      deafened = true
    }
    applyMute()
  }

  function mutePlayer(id) {
    if (muted.has(id)) muted.delete(id)
    else muted.add(id)
    applyMute()
  }

  return { state, join, leave, mic, speakers, mutePlayer }
}
