<script setup lang="ts">
const url = ref('')
const loading = ref(false)
const error = ref<string | null>(null)
const gameData = useGameData()
const searchArtists = useSearchArtists()

async function load() {
  if (!url.value.trim() || loading.value) return
  loading.value = true
  error.value = null
  try {
    gameData.value = await $fetch<GameData>('/api/game', { method: 'POST', body: { url: url.value } })
    await navigateTo('/play')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <main class="container">
    <NuxtLink to="/" class="back">← Home</NuxtLink>
    <h1>Play on this device</h1>
    <p class="muted lede">
      You'll hear 0.1s of a song, then 0.5s, 1s, 3s, 10s and 30s. Guess it as early as you can, alone or as a group.
    </p>

    <form class="card" @submit.prevent="load">
      <label class="field">
        Spotify playlist or artist link
        <input
          v-model="url"
          class="text-input"
          type="url"
          placeholder="https://open.spotify.com/playlist/…"
          autofocus
          :disabled="loading"
        />
      </label>
      <ToggleSetting v-model="searchArtists">Also match artist names when searching</ToggleSetting>
      <button class="primary wide" type="submit" :disabled="loading || !url.trim()">
        {{ loading ? 'Loading…' : 'Start' }}
      </button>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="loading" class="hint">Fetching tracks from Spotify… artists with big catalogs can take a few seconds.</p>
    </form>
  </main>
</template>

<style scoped>
h1 {
  margin: 8px 0;
  font-size: 32px;
  letter-spacing: -0.02em;
}
.lede {
  line-height: 1.5;
  margin: 0 0 20px;
}
form {
  display: grid;
  gap: 14px;
}
.field {
  display: grid;
  gap: 6px;
  font-size: 14px;
  color: var(--muted);
}
.error,
.hint {
  margin: 0;
}
.hint {
  color: var(--muted);
  font-size: 14px;
}
</style>
