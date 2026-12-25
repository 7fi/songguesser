<script setup lang="ts">
defineProps<{ playing: boolean; progress: number; elapsed: number; length: string }>()
const emit = defineEmits<{ play: []; stop: [] }>()
</script>

<template>
  <section class="card player">
    <button class="play" :aria-label="playing ? 'Stop' : 'Play'" @click="playing ? emit('stop') : emit('play')">
      <svg v-if="!playing" viewBox="0 0 24 24" width="32" height="32"><path fill="currentColor" d="M8 5v14l11-7z" /></svg>
      <svg v-else viewBox="0 0 24 24" width="32" height="32"><path fill="currentColor" d="M6 6h12v12H6z" /></svg>
    </button>
    <div class="meter">
      <div class="bar"><div class="fill" :style="{ width: progress * 100 + '%' }" /></div>
      <div class="time">
        <span>{{ elapsed.toFixed(1) }}s</span>
        <span>{{ length }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.player {
  display: flex;
  align-items: center;
  gap: 18px;
}
.play {
  width: 64px;
  height: 64px;
  flex: none;
  border-radius: 50%;
  display: grid;
  place-items: center;
  padding: 0;
  background: var(--accent);
  border: none;
  color: #06210f;
}
.meter {
  flex: 1;
}
.bar {
  height: 8px;
  background: var(--surface-2);
  border-radius: 4px;
  overflow: hidden;
}
.fill {
  height: 100%;
  background: var(--accent);
}
.time {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: 13px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
</style>
