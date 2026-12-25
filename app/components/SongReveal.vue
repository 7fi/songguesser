<script setup lang="ts">
defineProps<{ track: Track; won: boolean }>()
</script>

<template>
  <section class="card reveal" :class="won ? 'won' : 'lost'">
    <img v-if="track.albumArt" :src="track.albumArt" alt="" />
    <div>
      <p class="verdict"><slot /></p>
      <h2>{{ track.name }}</h2>
      <p class="muted">{{ track.artists.join(', ') }}</p>
      <a :href="`https://open.spotify.com/track/${track.id}`" target="_blank" rel="noopener">Open in Spotify ↗</a>
    </div>
  </section>
</template>

<style scoped>
.reveal {
  display: flex;
  gap: 16px;
  align-items: center;
}
.reveal.won {
  border-color: var(--accent);
}
.reveal.lost {
  border-color: var(--danger);
}
.reveal img {
  width: 96px;
  height: 96px;
  border-radius: 8px;
  object-fit: cover;
}
.reveal h2 {
  margin: 2px 0;
  font-size: 22px;
}
.reveal p {
  margin: 0 0 6px;
}
.reveal a {
  color: var(--accent);
  font-size: 14px;
  text-decoration: none;
}
.verdict {
  font-size: 13px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
}
</style>
