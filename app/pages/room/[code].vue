<script setup lang="ts">
definePageMeta({
  middleware: (to) => {
    const code = normalizeRoomCode(String(to.params.code))
    if (code !== to.params.code) return navigateTo(`/room/${code || '-'}`, { replace: true })
  },
  key: (route) => route.fullPath,
  validate: (route) => /[a-z]/i.test(String(route.params.code)),
})

const code = String(useRoute().params.code)
const room = useRoom(code)
const view = computed(() => room.view)
const isHost = computed(() => !!view.value && view.value.hostId === view.value.you)

const name = usePlayerName()
const joining = ref(false)

function join() {
  if (!name.value.trim()) return
  unlockAudio()
  savePlayerName(name.value.trim())
  setJoinedRoom(code)
  joining.value = true
  room.connect(name.value.trim())
}

// Arriving from the home page, or refreshing: go straight in
onMounted(async () => {
  if (joinedRoom() === code) {
    joining.value = true
    room.connect(name.value.trim())
    return
  }
  const { exists } = await $fetch<{ exists: boolean }>(`/api/rooms/${code}`).catch(() => ({ exists: true }))
  if (!exists) room.ended = 'This room doesn’t exist, or it has expired.'
})

async function leave() {
  if (view.value && view.value.phase !== 'lobby' && !confirm('Leave this game?')) return
  room.leave()
  await navigateTo('/')
}
function endGame() {
  if (confirm('End this game for everyone and go back to the lobby?')) room.send({ type: 'lobby' })
}

const winners = computed(() => {
  const players = view.value?.players ?? []
  const best = Math.max(0, ...players.map((p) => p.score))
  return best ? players.filter((p) => p.score === best).map((p) => p.name) : []
})
</script>

<template>
  <main class="container">
    <section v-if="room.ended" class="card center">
      <h1>Can’t join room</h1>
      <p class="muted">{{ room.ended }}</p>
      <NuxtLink to="/"><button class="primary">Back to home</button></NuxtLink>
    </section>

    <form v-else-if="!joining" class="card join" @submit.prevent="join">
      <h1>Join room {{ code }}</h1>
      <label class="field">
        Your name
        <input v-model="name" class="text-input" type="text" :maxlength="MAX_NAME_LENGTH" autocomplete="nickname" autofocus />
      </label>
      <button class="primary wide" type="submit" :disabled="!name.trim()">Join</button>
    </form>

    <p v-else-if="!view" class="card center muted">Connecting…</p>

    <template v-else>
      <header>
        <button class="link" @click="leave">← Leave</button>
        <span class="muted">Room {{ code }}</span>
        <button v-if="isHost && view.phase !== 'lobby' && view.phase !== 'finished'" class="link" @click="endGame">End game</button>
        <span v-else />
      </header>
      <p v-if="!room.connected" class="banner" role="status">Connection lost. Reconnecting…</p>
      <p v-if="room.error" class="error" role="alert">{{ room.error }}</p>

      <RoomLobby v-if="view.phase === 'lobby'" :room="room" :view="view" />

      <template v-else-if="view.phase === 'finished'">
        <section v-if="view.team" class="card center">
          <p class="muted">Together you guessed</p>
          <h1>{{ view.team.guessed }} of {{ view.team.played }} songs</h1>
          <p class="muted">Score {{ view.team.score }}</p>
        </section>
        <section v-else class="card center">
          <p class="muted">{{ winners.length > 1 ? 'It’s a tie' : winners.length ? 'Winner' : 'Game over' }}</p>
          <h1>{{ winners.join(' & ') || 'Nobody scored' }}</h1>
        </section>
        <section v-if="!view.team" class="card scores"><RoomPlayers :view="view" scores /></section>
        <button v-if="isHost" class="primary wide" @click="room.send({ type: 'lobby' })">Play again</button>
        <p v-else class="muted center">Waiting for the host to start another game…</p>
      </template>

      <RoomRound v-else :room="room" :view="view" />
    </template>
  </main>
</template>

<style scoped>
.container {
  padding-top: 20px;
}
h1 {
  margin: 0 0 8px;
  font-size: 28px;
  letter-spacing: -0.01em;
  overflow-wrap: anywhere;
}
header {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  margin-bottom: 14px;
  font-size: 14px;
}
.link {
  justify-self: start;
  padding: 8px 0;
  border: 0;
  background: none;
  color: var(--muted);
}
.link:hover {
  color: var(--text);
}
.link:last-child {
  justify-self: end;
}
.join {
  display: grid;
  gap: 14px;
}
.field {
  display: grid;
  gap: 6px;
  font-size: 14px;
  color: var(--muted);
}
.banner {
  margin: 0 0 14px;
  padding: 10px 14px;
  border: 1px solid var(--warn);
  border-radius: 10px;
  color: var(--warn);
}
.scores {
  padding: 10px;
}
.center > p {
  margin: 0 0 8px;
}
</style>
