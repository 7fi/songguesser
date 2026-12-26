<script setup lang="ts">
const props = defineProps<{ room: RoomClient; view: RoomView }>()

const isHost = computed(() => props.view.hostId === props.view.you)
const hostName = computed(() => props.view.players.find((p) => p.id === props.view.hostId)?.name ?? 'the host')
const settings = computed(() => props.view.settings)
const shared = computed(() => settings.value.source === 'shared')
const hits = computed(() => settings.value.source === 'hits')
const local = computed(() => isLocal(settings.value))

const ready = computed(() => props.view.players.find((p) => p.id === props.view.you)?.ready ?? false)
const waitingFor = computed(() => notReady(props.view.players, props.view.hostId))
const startHint = computed(() => {
  if (shared.value) {
    if (!props.view.players.some((p) => p.songs)) return 'Add some songs to start.'
    if (!local.value && props.view.players.filter((p) => p.connected).length < 2) return 'You need someone else to guess your songs.'
  } else if (!props.view.playlist) return 'Add a playlist to start.'
  const [first, ...others] = waitingFor.value
  if (!first) return ''
  if (!others.length) return `Waiting for ${first.name} to be ready…`
  return `Waiting for ${first.name} and ${others.length} ${others.length === 1 ? 'other' : 'others'} to be ready…`
})

function toggleReady() {
  unlockAudio() // the game starts without another tap from this player
  props.room.send({ type: 'lobbyReady', ready: !ready.value })
}
function kick(player: RoomPlayerView) {
  if (confirm(`Kick ${player.name}? They won’t be able to rejoin.`)) props.room.send({ type: 'kick', playerId: player.id })
}

/** Two-way binding to one setting: reads the room's value, and asks the server to change it. */
function setting<K extends keyof RoomSettings>(key: K) {
  return computed<RoomSettings[K]>({
    get: () => settings.value[key],
    set: (value) => props.room.send({ type: 'settings', patch: { [key]: value } }),
  })
}
const source = setting('source')
const difficulty = setting('difficulty')
const place = setting('place')
const songsEach = setting('songsEach')
const mode = setting('mode')
const rounds = setting('rounds')
const seconds = setting('seconds')
const searchArtists = setting('searchArtists')
const audio = setting('audio')

const modeHint = computed(() => {
  if (mode.value === 'choice') {
    return local.value
      ? 'The faster you pick the right title together, the more you score, but a wrong pick ends the round.'
      : 'The song plays for everyone at once. The faster you tap the right title, the more you score, but a wrong tap ends your round.'
  }
  return isClips(settings.value)
    ? 'Clips grow from 0.1s to 30s at your own pace. Guessing on a shorter clip scores more.'
    : 'The song plays for everyone at once. The faster you find the right title, the more you score. Wrong guesses only cost you time.'
})

// Invite link
const link = computed(() => `${location.origin}/room/${props.view.code}`)
const copied = ref(false)
const linkInput = useTemplateRef<HTMLInputElement>('linkInput')
const canShare = 'share' in navigator && matchMedia('(pointer: coarse)').matches

async function share() {
  if (canShare) return navigator.share({ title: 'Join my Song Guesser room', url: link.value }).catch(() => {})
  try {
    await navigator.clipboard.writeText(link.value)
  } catch {
    // The clipboard API is unavailable on plain http
    linkInput.value?.select()
    if (!document.execCommand('copy')) return
  }
  copied.value = true
  setTimeout(() => (copied.value = false), 2000)
}

// Playlist
const url = ref('')
const loading = ref(false)
const changing = ref(false)
const playlistError = ref<string | null>(null)

async function loadPlaylist() {
  if (!url.value.trim() || loading.value) return
  loading.value = true
  playlistError.value = null
  try {
    await $fetch(`/api/rooms/${props.view.code}/playlist`, { method: 'POST', body: { url: url.value, token: playerToken() } })
    url.value = ''
    changing.value = false
  } catch (e) {
    playlistError.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <section class="card invite">
    <p class="muted">Room code</p>
    <p class="code">{{ view.code }}</p>
    <div class="row">
      <input ref="linkInput" class="text-input" :value="link" readonly aria-label="Invite link" @focus="linkInput?.select()" />
      <button class="primary" @click="share">{{ canShare ? 'Share' : copied ? 'Copied!' : 'Copy link' }}</button>
    </div>
  </section>

  <section class="card">
    <h2>Players <span class="muted">{{ view.players.length }}</span></h2>
    <RoomPlayers :view="view" :can-kick="isHost" @kick="kick" />
  </section>

  <section class="card">
    <h2>Songs</h2>
    <SegmentedControl
      v-if="isHost"
      v-model="source"
      class="source"
      label="Where they come from"
      :options="[
        { value: 'hits', label: 'Hits' },
        { value: 'link', label: 'Spotify link' },
        { value: 'shared', label: 'Everyone adds' },
      ]"
    />
    <DifficultyPicker v-if="hits" v-model="difficulty" :count="view.playlist?.count" :disabled="!isHost" />
    <RoomSongs v-else-if="shared" :room="room" :view="view" />
    <div v-else-if="view.playlist && !changing" class="playlist">
      <div>
        <strong>{{ view.playlist.title }}</strong>
        <p class="muted">{{ view.playlist.count }} songs</p>
      </div>
      <button v-if="isHost" @click="changing = true">Change</button>
    </div>
    <form v-else-if="isHost" @submit.prevent="loadPlaylist">
      <div class="row">
        <input
          v-model="url"
          class="text-input"
          type="url"
          placeholder="Spotify playlist or artist link"
          aria-label="Spotify playlist or artist link"
          :disabled="loading"
        />
        <button type="submit" :disabled="loading || !url.trim()">{{ loading ? 'Loading…' : 'Load' }}</button>
      </div>
      <p v-if="playlistError" class="error" role="alert">{{ playlistError }}</p>
    </form>
    <p v-else class="muted">Waiting for {{ hostName }} to pick one…</p>
  </section>

  <section class="card settings">
    <h2>Game settings</h2>
    <template v-if="shared">
      <SegmentedControl
        v-model="place"
        label="Guess on"
        :disabled="!isHost"
        :options="[
          { value: 'remote', label: 'Everyone’s device' },
          { value: 'local', label: 'Host’s device only' },
        ]"
      />
      <p class="muted explain">
        {{
          local
            ? `For playing in the same room: add songs from your own phones, then guess together on ${isHost ? 'this device' : `${hostName}’s device`}. It shows who picked each song, so they know to stay quiet.`
            : 'Whoever picked a song sits it out while everyone else guesses.'
        }}
      </p>
    </template>
    <SegmentedControl
      v-model="mode"
      label="Mode"
      :disabled="!isHost"
      :options="[
        { value: 'type', label: 'Type the title' },
        { value: 'choice', label: 'Pick from 4' },
      ]"
    />
    <p class="muted explain">{{ modeHint }}</p>
    <template v-if="!local">
      <SegmentedControl
        v-model="audio"
        label="Play music on"
        :disabled="!isHost"
        :options="[
          { value: 'everyone', label: 'Every device' },
          { value: 'host', label: 'Host only' },
        ]"
      />
      <p v-if="audio === 'host'" class="muted explain">
        For playing in the same room: one speaker, {{ mode === 'type' ? 'and everyone types on their own phone' : 'phones as buzzers' }}.
      </p>
    </template>
    <SegmentedControl
      v-if="shared"
      v-model="songsEach"
      label="Songs each"
      :disabled="!isHost"
      :options="SONGS_EACH_OPTIONS.map((n) => ({ value: n, label: String(n) }))"
    />
    <SegmentedControl v-else v-model="rounds" label="Songs" :disabled="!isHost" :options="roundOptions(source).map((n) => ({ value: n, label: n === 'all' ? 'All' : String(n) }))" />
    <SegmentedControl
      v-if="isTimed(settings)"
      v-model="seconds"
      label="Time per song"
      :disabled="!isHost"
      :options="secondsOptions(settings).map((n) => ({ value: n, label: `${n}s` }))"
    />
    <ToggleSetting v-if="mode === 'type'" v-model="searchArtists" :disabled="!isHost">
      Also match artist names when searching
    </ToggleSetting>
  </section>

  <div class="actions">
    <template v-if="isHost">
      <p v-if="startHint" class="muted center" role="status">{{ startHint }}</p>
      <button class="primary wide" :disabled="!!startHint" @click="room.send({ type: 'start' })">Start game</button>
    </template>
    <template v-else>
      <p v-if="ready" class="muted center" role="status">You’re ready. Waiting for {{ hostName }} to start…</p>
      <button class="wide" :class="{ primary: !ready }" @click="toggleReady">{{ ready ? 'I’m not ready' : 'I’m ready' }}</button>
    </template>
  </div>
</template>

<style scoped>
h2 {
  margin: 0 0 12px;
  font-size: 18px;
}
p {
  margin: 0;
}
.invite {
  text-align: center;
}
.code {
  margin: 2px 0 14px;
  font-size: 40px;
  font-weight: 700;
  letter-spacing: 0.18em;
  text-indent: 0.18em;
}
.row {
  display: flex;
  gap: 8px;
}
.row button {
  flex: none;
}
.playlist {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.error {
  margin-top: 10px;
}
.source {
  margin-bottom: 14px;
}
.settings {
  display: grid;
  gap: 14px;
}
.settings h2 {
  margin: 0;
}
.explain {
  margin-top: -4px;
  font-size: 14px;
  line-height: 1.45;
}
/* Always in reach on phones, where the settings push it off screen */
.actions {
  position: sticky;
  bottom: 0;
  display: grid;
  gap: 10px;
  padding: 12px 0 calc(12px + env(safe-area-inset-bottom));
  background: var(--bg);
}
</style>
