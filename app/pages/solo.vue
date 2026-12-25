<script setup lang="ts">
const source = ref<'hits' | 'link'>('hits')
const url = ref('')
const canStart = computed(() => source.value === 'hits' || !!url.value.trim())
const loading = ref(false)
const error = ref<string | null>(null)
const gameData = useGameData()
const difficulty = ref<Difficulty>(gameData.value?.difficulty ?? 'medium') // back to the last one played
const highScore = computed(() => readHighScore(difficulty.value))
const searchArtists = useSearchArtists()

async function load() {
  if (!canStart.value || loading.value) return
  loading.value = true
  error.value = null
  try {
    gameData.value =
      source.value === 'hits'
        ? { ...(await $fetch<GameData>('/api/hits', { query: { difficulty: difficulty.value } })), difficulty: difficulty.value }
        : await $fetch<GameData>('/api/game', { method: 'POST', body: { url: url.value } })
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
      <SegmentedControl
        v-model="source"
        label="Songs"
        :disabled="loading"
        :options="[
          { value: 'hits', label: 'Hits' },
          { value: 'link', label: 'Spotify link' },
        ]"
      />
      <div v-if="source === 'hits'">
        <DifficultyPicker v-model="difficulty" :disabled="loading" />
        <p class="game-info">
          {{ HITS_SONGS }} random songs ·
          <template v-if="highScore">High score <strong>{{ highScore }}</strong> / {{ MAX_HITS_SCORE }}</template>
          <template v-else>No high score yet</template>
        </p>
      </div>
      <label v-else class="field">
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
      <button class="primary wide" type="submit" :disabled="loading || !canStart">
        {{ loading ? 'Loading…' : 'Start' }}
      </button>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="loading && source === 'link'" class="hint">Fetching tracks from Spotify… artists with big catalogs can take a few seconds.</p>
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
.game-info {
  margin: 6px 0 0;
  font-size: 14px;
  color: var(--muted);
}
.game-info strong {
  color: var(--text);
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
