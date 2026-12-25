<script setup lang="ts">
defineProps<{ results: SongResult[] }>()
</script>

<template>
  <ol>
    <li v-for="r in results" :key="r.track.id">
      <img v-if="r.track.albumArt" :src="r.track.albumArt" alt="" />
      <div class="song">
        <span class="title">{{ r.track.name }}</span>
        <span class="muted">{{ r.track.artists.join(', ') }}</span>
      </div>
      <span v-if="r.won" class="points">+{{ r.points }}<span class="muted">in {{ formatClip(r.seconds) }}</span></span>
      <span v-else class="muted">Missed</span>
    </li>
  </ol>
</template>

<style scoped>
ol {
  list-style: none;
  padding: 0;
  margin: 0 0 20px;
  display: grid;
  gap: 8px;
}
li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px 10px 10px;
  border-radius: 10px;
  background: var(--surface);
  font-size: 14px;
}
img {
  width: 48px;
  height: 48px;
  flex: none;
  border-radius: 6px;
}
.song {
  flex: 1;
  min-width: 0;
  display: grid;
}
.title {
  font-size: 16px;
  font-weight: 600;
}
.points {
  display: grid;
  text-align: right;
  font-weight: 700;
  color: var(--accent);
}
.points .muted {
  font-size: 13px;
  font-weight: 400;
}
</style>
