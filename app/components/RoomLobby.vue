<script setup lang="ts">
const props = defineProps<{ room: RoomClient; view: RoomView }>()

const isHost = computed(() => props.view.hostId === props.view.you)
const hostName = computed(() => props.view.players.find((p) => p.id === props.view.hostId)?.name ?? 'the host')
const settings = computed(() => props.view.settings)

/** Two-way binding to one setting: reads the room's value, and asks the server to change it. */
function setting<K extends keyof RoomSettings>(key: K) {
  return computed<RoomSettings[K]>({
    get: () => settings.value[key],
    set: (value) => props.room.send({ type: 'settings', patch: { [key]: value } }),
  })
}
const mode = setting('mode')
const rounds = setting('rounds')
const seconds = setting('seconds')
const searchArtists = setting('searchArtists')
const audio = setting('audio')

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
    <RoomPlayers :view="view" />
  </section>

  <section class="card">
    <h2>Playlist</h2>
    <div v-if="view.playlist && !changing" class="playlist">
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
    <SegmentedControl
      v-model="mode"
      label="Mode"
      :disabled="!isHost"
      :options="[
        { value: 'type', label: 'Type the title' },
        { value: 'choice', label: 'Pick from 4' },
      ]"
    />
    <p class="muted explain">
      {{
        mode === 'type'
          ? 'Clips grow from 0.1s to 30s at your own pace. Guessing on a shorter clip scores more.'
          : 'The song plays for everyone at once. The faster you tap the right title, the more you score, but a wrong tap ends your round.'
      }}
    </p>
    <SegmentedControl v-model="rounds" label="Songs" :disabled="!isHost" :options="ROUND_OPTIONS.map((n) => ({ value: n, label: String(n) }))" />
    <SegmentedControl
      v-model="seconds"
      label="Time per song"
      :disabled="!isHost"
      :options="SECONDS_OPTIONS[mode].map((n) => ({ value: n, label: `${n}s` }))"
    />
    <ToggleSetting v-if="mode === 'type'" v-model="searchArtists" :disabled="!isHost">
      Also match artist names when searching
    </ToggleSetting>
    <template v-else>
      <SegmentedControl
        v-model="audio"
        label="Play music on"
        :disabled="!isHost"
        :options="[
          { value: 'everyone', label: 'Every device' },
          { value: 'host', label: 'Host only' },
        ]"
      />
      <p v-if="audio === 'host'" class="muted explain">For playing in the same room: one speaker, phones as buzzers.</p>
    </template>
  </section>

  <template v-if="isHost">
    <button class="primary wide" :disabled="!view.playlist" @click="room.send({ type: 'start' })">Start game</button>
    <p v-if="!view.playlist" class="muted center">Add a playlist to start.</p>
  </template>
  <p v-else class="muted center">Waiting for {{ hostName }} to start the game…</p>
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
.wide + .center {
  margin-top: 10px;
}
</style>
