<script setup lang="ts">
const name = usePlayerName()
const code = ref('')
const busy = ref<'create' | 'join' | null>(null)
const error = ref<string | null>(null)

const dailyHint = ref('Five hits that get harder. New songs every day.')
onMounted(() => {
  const streak = readStreak()
  const days = streakDays(streak, localDate())
  if (streak?.last === localDate()) dailyHint.value = `Done for today. 🔥 ${days}-day streak.`
  else if (days) dailyHint.value = `Today’s songs are ready. Keep your 🔥 ${days}-day streak going.`
})

async function run(action: 'create' | 'join', getCode: () => Promise<string>) {
  if (busy.value || !name.value.trim()) return
  unlockAudio()
  busy.value = action
  error.value = null
  try {
    const room = await getCode()
    savePlayerName(name.value.trim())
    setJoinedRoom(room)
    await navigateTo(`/room/${room}`)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = null
  }
}

const create = () => run('create', async () => (await $fetch<{ code: string }>('/api/rooms', { method: 'POST' })).code)

const join = () =>
  run('join', async () => {
    const { exists } = await $fetch<{ exists: boolean }>(`/api/rooms/${code.value}`)
    if (!exists) throw new Error('No room with that code. Check it and try again.')
    return code.value
  })
</script>

<template>
  <main class="container">
    <h1>Song Guesser</h1>
    <p class="lede">Guess songs from short clips: big hits, a Spotify playlist or artist, or songs you all pick.</p>

    <NuxtLink to="/daily" class="card link">
      <div>
        <h2>Daily challenge</h2>
        <p class="muted">{{ dailyHint }}</p>
      </div>
      <span aria-hidden="true">→</span>
    </NuxtLink>

    <section class="card">
      <h2>Play with friends</h2>
      <p class="muted">Create a private room and share the link. Play the hits or a playlist, or have everyone add songs for the others to guess.</p>

      <label class="field">
        Your name
        <input v-model="name" class="text-input" type="text" :maxlength="MAX_NAME_LENGTH" autocomplete="nickname" />
      </label>
      <button class="primary wide" :disabled="!!busy || !name.trim()" @click="create">
        {{ busy === 'create' ? 'Creating…' : 'Create a room' }}
      </button>

      <div class="or">or join one</div>

      <form @submit.prevent="join">
        <input
          :value="code"
          class="text-input code"
          type="text"
          placeholder="ROOM CODE"
          aria-label="Room code"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          @input="code = ($event.target as HTMLInputElement).value = normalizeRoomCode(($event.target as HTMLInputElement).value)"
        />
        <button type="submit" :disabled="!!busy || !name.trim() || code.length < ROOM_CODE_LENGTH">
          {{ busy === 'join' ? 'Joining…' : 'Join' }}
        </button>
      </form>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </section>

    <NuxtLink to="/solo" class="card link">
      <div>
        <h2>Play on this device</h2>
        <p class="muted">On your own, or together around one screen.</p>
      </div>
      <span aria-hidden="true">→</span>
    </NuxtLink>
  </main>
</template>

<style scoped>
h1 {
  font-size: 40px;
  margin: 24px 0 8px;
  letter-spacing: -0.02em;
}
h2 {
  margin: 0 0 4px;
  font-size: 20px;
}
.card p.muted {
  margin: 0;
  line-height: 1.5;
}
.lede {
  color: var(--muted);
  line-height: 1.5;
  margin: 0 0 24px;
}
.field {
  display: grid;
  gap: 6px;
  margin: 18px 0 10px;
  font-size: 14px;
  color: var(--muted);
}
.or {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 18px 0;
  font-size: 14px;
  color: var(--muted);
}
.or::before,
.or::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--border);
}
form {
  display: flex;
  gap: 8px;
}
.code {
  flex: 1;
  letter-spacing: 0.15em;
  text-transform: uppercase;
}
.error {
  margin: 12px 0 0;
}
.link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  color: inherit;
  text-decoration: none;
}
.link:hover {
  border-color: var(--muted);
}
</style>
