<script setup lang="ts">
const props = defineProps<{ view: RoomView; scores?: boolean; canKick?: boolean }>()
const emit = defineEmits<{ kick: [player: RoomPlayerView] }>()

const players = computed(() =>
  props.scores ? [...props.view.players].sort((a, b) => b.score - a.score) : props.view.players,
)
/** Tied players share a rank. */
const rank = (score: number) => players.value.filter((p) => p.score > score).length + 1

function status(p: RoomPlayerView): string {
  if (props.view.phase === 'lobby') {
    const parts: string[] = []
    if (props.view.settings.source === 'shared') parts.push(`${p.songs} ${p.songs === 1 ? 'song' : 'songs'}`)
    if (!p.connected) parts.push('Away')
    else if (p.id !== props.view.hostId) parts.push(p.ready ? 'Ready' : 'Not ready')
    return parts.join(' · ')
  }
  if (!p.connected) return 'Away'
  if (p.picked) return 'Picked this one'
  if (props.view.phase === 'playing') return p.done ? 'Done' : p.inRound ? '' : 'Next round'
  if (!p.result) return ''
  if (!p.result.correct) return 'Missed it'
  return `+${p.result.points} in ${(p.result.ms! / 1000).toFixed(1)}s`
}
</script>

<template>
  <ul>
    <li v-for="p in players" :key="p.id" :class="{ away: !p.connected, you: p.id === view.you }">
      <span v-if="scores" class="rank">{{ rank(p.score) }}</span>
      <span class="name">{{ p.name }}</span>
      <span v-if="p.id === view.you" class="tag">You</span>
      <span v-if="p.id === view.hostId" class="tag">Host</span>
      <span class="status" :class="{ good: p.result?.correct || (view.phase === 'playing' && p.done) || (view.phase === 'lobby' && p.connected && p.ready && p.id !== view.hostId) }">{{ status(p) }}</span>
      <button v-if="canKick && p.id !== view.you" class="kick" :aria-label="`Kick ${p.name}`" @click="emit('kick', p)">Kick</button>
      <strong v-if="scores" class="score">{{ p.score }}</strong>
    </li>
  </ul>
</template>

<style scoped>
ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 4px;
}
li {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 6px 10px;
  border-radius: 8px;
}
li.you {
  background: var(--surface-2);
}
li.away .name {
  opacity: 0.5;
}
.rank {
  width: 20px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tag {
  flex: none;
  padding: 1px 7px;
  border: 1px solid var(--border);
  border-radius: 99px;
  font-size: 12px;
  color: var(--muted);
}
.status {
  margin-left: auto;
  flex: none;
  font-size: 14px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.status.good {
  color: var(--accent);
}
.kick {
  flex: none;
  min-height: 40px;
  padding: 0 12px;
  font-size: 14px;
}
.score {
  min-width: 44px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
</style>
