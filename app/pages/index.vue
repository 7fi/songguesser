<script setup lang="ts">
const url = ref('')
const loading = ref(false)
const error = ref<string | null>(null)
const gameData = useGameData()

async function load() {
  if (!url.value.trim() || loading.value) return
  loading.value = true
  error.value = null
  try {
    gameData.value = await $fetch<GameData>('/api/game', { method: 'POST', body: { url: url.value } })
    await navigateTo('/play')
  } catch (e: any) {
    error.value = e?.data?.message ?? e?.message ?? 'Something went wrong.'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <main class="container">
    <h1>Song Guesser</h1>
    <p class="lede">
      Paste a Spotify <strong>playlist</strong> or <strong>artist</strong> link. You'll hear 0.1s of a song, then 0.5s,
      1s, 3s, 10s and 30s. Guess it as early as you can.
    </p>

    <form @submit.prevent="load">
      <input
        v-model="url"
        type="url"
        placeholder="https://open.spotify.com/playlist/…"
        autofocus
        :disabled="loading"
      />
      <button class="primary" type="submit" :disabled="loading || !url.trim()">
        {{ loading ? 'Loading…' : 'Start' }}
      </button>
    </form>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-if="loading" class="hint">Fetching tracks from Spotify… artists with big catalogs can take a few seconds.</p>
  </main>
</template>

<style scoped>
h1 {
  font-size: 40px;
  margin: 40px 0 8px;
  letter-spacing: -0.02em;
}
.lede {
  color: var(--muted);
  line-height: 1.5;
}
form {
  display: flex;
  gap: 8px;
  margin-top: 24px;
}
input {
  flex: 1;
  min-width: 0;
  padding: 14px 16px;
  font-size: 16px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  outline: none;
}
input:focus {
  border-color: var(--accent);
}
.error {
  color: var(--danger);
}
.hint {
  color: var(--muted);
  font-size: 14px;
}
</style>
