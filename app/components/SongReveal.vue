<script setup lang="ts">
/** `won` is null for anyone who wasn't guessing. */
const props = defineProps<{ track: Track; won: boolean | null }>()

// Songs found through Deezer have no Spotify id
const link = computed(() =>
  isDeezerId(props.track.id)
    ? { label: 'Find on Spotify ↗', url: `https://open.spotify.com/search/${encodeURIComponent(`${props.track.name} ${props.track.artists[0]}`)}` }
    : { label: 'Open in Spotify ↗', url: `https://open.spotify.com/track/${props.track.id}` },
)
</script>

<template>
  <section class="card reveal" :class="won === null ? '' : won ? 'won' : 'lost'">
    <img v-if="track.albumArt" :src="track.albumArt" alt="" />
    <div>
      <p class="verdict"><slot /></p>
      <h2>{{ track.name }}</h2>
      <p class="muted">{{ track.artists.join(', ') }}</p>
      <a :href="link.url" target="_blank" rel="noopener">{{ link.label }}</a>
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
