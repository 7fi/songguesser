<script setup lang="ts">
const props = defineProps<{ stage: number; guesses: GuessResult[]; active: boolean }>()
/** The current stage replays its clip; a later one skips ahead to it. */
const emit = defineEmits<{ jump: [stage: number] }>()

function stageClass(i: number) {
  const g = props.guesses[i]
  if (g) return g.kind
  return i === props.stage && props.active ? 'current' : ''
}
</script>

<template>
  <ol class="stages">
    <li v-for="(s, i) in STAGES" :key="s">
      <button
        :class="stageClass(i)"
        :disabled="!active || i < stage"
        :title="i > stage ? `Skip straight to ${formatClip(s)}` : i === stage ? `Play ${formatClip(s)}` : undefined"
        @click="emit('jump', i)"
      >
        {{ formatClip(s) }}
      </button>
    </li>
  </ol>
</template>

<style scoped>
.stages {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 6px;
  padding: 0;
  margin: 0 0 16px;
  list-style: none;
}
.stages button {
  width: 100%;
  text-align: center;
  padding: 8px 0;
  border-radius: 8px;
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--muted);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.stages button:disabled {
  opacity: 1; /* past stages keep their result colors */
}
.stages button:hover:not(:disabled) {
  color: var(--text);
}
.stages button.current {
  border-color: var(--accent);
  color: var(--text);
}
.stages button.skip {
  background: var(--surface-2);
  text-decoration: line-through;
}
.stages button.wrong {
  border-color: var(--danger);
  color: var(--danger);
}
.stages button.correct {
  background: var(--accent);
  border-color: var(--accent);
  color: #06210f;
  font-weight: 700;
}
</style>
