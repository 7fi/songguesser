<script setup lang="ts">
/** Your own part of the shared playlist. */
const props = defineProps<{ room: RoomClient; view: RoomView }>()

const limit = computed(() => props.view.settings.songsEach)
const songs = computed(() => props.view.songs)
const left = computed(() => limit.value - songs.value.length)

const duplicate = ref<string | null>(null)
function add(track: Track) {
  duplicate.value = songs.value.some((t) => sameSong(t, track)) ? track.name : null
  if (!duplicate.value) props.room.send({ type: 'addSong', track })
}
</script>

<template>
  <div class="songs">
    <p class="muted">
      <template v-if="left > 0">Add {{ songs.length ? left + ' more' : `up to ${limit}` }}. Only you can see what you picked.</template>
      <template v-else>That’s all of yours. Remove one to swap it.</template>
    </p>
    <GuessInput
      v-if="left > 0"
      :tracks="[]"
      catalogue
      versions
      search-artists
      placeholder="Search for a song or artist…"
      @guess="add"
    />
    <p v-if="duplicate" class="muted" role="status">You already added {{ duplicate }}.</p>
    <ul v-if="songs.length">
      <li v-for="(t, i) in songs" :key="t.id" :class="{ over: i >= limit }">
        <img v-if="t.albumArt" :src="t.albumArt" alt="" />
        <div>
          <strong>{{ t.name }}</strong>
          <span class="muted">{{ i >= limit ? 'Over the limit, so it won’t be played' : t.artists.join(', ') }}</span>
        </div>
        <button :aria-label="`Remove ${t.name}`" @click="room.send({ type: 'removeSong', trackId: t.id })">Remove</button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.songs {
  display: grid;
  gap: 12px;
}
p {
  margin: 0;
  font-size: 14px;
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}
li {
  display: flex;
  align-items: center;
  gap: 12px;
}
li.over img,
li.over strong {
  opacity: 0.5;
}
img {
  width: 44px;
  height: 44px;
  flex: none;
  border-radius: 6px;
}
li div {
  flex: 1;
  min-width: 0;
  display: grid;
}
strong,
span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
span {
  font-size: 13px;
}
button {
  flex: none;
  min-height: 40px;
  padding: 0 12px;
  font-size: 14px;
}
</style>
