<script setup lang="ts">
/** `untimed`: guesses that weren't made at a clip length. */
defineProps<{ guesses: GuessResult[]; untimed?: boolean }>()
</script>

<template>
  <ul v-if="guesses.length" class="history">
    <li v-for="(g, i) in guesses" :key="i" :class="g.kind">
      <span v-if="!untimed" class="at">{{ formatClip(STAGES[i]!) }}</span>
      <template v-if="g.kind === 'skip'">Skipped</template>
      <template v-else>{{ g.kind === 'correct' ? '✓' : '✗' }} {{ g.track.name }} · {{ g.track.artists.join(', ') }}</template>
    </li>
  </ul>
</template>

<style scoped>
.history {
  list-style: none;
  padding: 0;
  margin: 0 0 16px;
  display: grid;
  gap: 6px;
}
.history li {
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--surface);
  font-size: 14px;
}
.history li.wrong {
  color: var(--danger);
}
.history li.skip {
  color: var(--muted);
}
.history li.correct {
  color: var(--accent);
}
.at {
  display: inline-block;
  width: 44px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
</style>
