<script setup lang="ts">
import { POINTS, STAGES } from '~/composables/useGame'

definePageMeta({
  middleware: () => {
    if (!useGameData().value) return navigateTo('/')
  },
})

const data = useGameData().value!
const game = useGame(data)
const { player, status, current, stageIndex, stageSeconds, guesses, isOver, score, roundsWon, roundsPlayed, remaining, skippedNoPreview } = game
const { isPlaying, progress, elapsed } = player
const pointsWon = computed(() => POINTS[stageIndex.value])
const guessInput = useTemplateRef<{ focus: () => void }>('guessInput')
const searchArtists = useSearchArtists()

onMounted(() => game.startRound())

const nextStageLabel = computed(() => {
  const next = STAGES[stageIndex.value + 1]
  return next ? `Skip (+${fmt(next - stageSeconds.value)})` : 'Skip (reveal)'
})

function fmt(s: number) {
  return `${Number(s.toFixed(1))}s`
}

function stageClass(i: number) {
  const g = guesses.value[i]
  if (g) return g.kind
  if (i === stageIndex.value && status.value === 'guessing') return 'current'
  return ''
}

function onGuess(track: Track) {
  game.submitGuess(track)
}

async function next() {
  await game.startRound()
  guessInput.value?.focus()
}

// Space = play clip (when not typing), Enter on reveal = next song
function onKey(e: KeyboardEvent) {
  const typing = (e.target as HTMLElement)?.tagName === 'INPUT'
  if (e.key === ' ' && !typing) {
    e.preventDefault()
    game.playCurrent()
  } else if (e.key === 'Enter' && isOver.value && !typing) {
    e.preventDefault()
    next()
  }
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <main class="container">
    <header>
      <NuxtLink to="/" class="back">← New link</NuxtLink>
      <h1>{{ data.title }}</h1>
      <p class="stats">
        Score <strong>{{ score }}</strong> · {{ roundsWon }}/{{ roundsPlayed }} guessed ·
        {{ remaining }} songs left
      </p>
    </header>

    <!-- Stage pills -->
    <ol class="stages">
      <li v-for="(s, i) in STAGES" :key="s">
        <button
          :class="stageClass(i)"
          :disabled="status !== 'guessing' || i < stageIndex"
          :title="i > stageIndex ? `Skip straight to ${fmt(s)}` : i === stageIndex ? `Play ${fmt(s)}` : undefined"
          @click="game.jumpToStage(i)"
        >
          {{ fmt(s) }}
        </button>
      </li>
    </ol>

    <section v-if="status === 'loading'" class="card center muted">Finding a song…</section>

    <section v-else-if="status === 'done'" class="card center">
      <h2>That's every song!</h2>
      <p>
        Final score <strong>{{ score }}</strong>. You guessed {{ roundsWon }} of {{ roundsPlayed }}.
      </p>
      <NuxtLink to="/"><button class="primary">Play another list</button></NuxtLink>
    </section>

    <template v-else>
      <!-- Player -->
      <section class="card player">
        <button class="play" :aria-label="isPlaying ? 'Stop' : 'Play'" @click="isPlaying ? player.stop() : game.playCurrent()">
          <svg v-if="!isPlaying" viewBox="0 0 24 24" width="32" height="32"><path fill="currentColor" d="M8 5v14l11-7z" /></svg>
          <svg v-else viewBox="0 0 24 24" width="32" height="32"><path fill="currentColor" d="M6 6h12v12H6z" /></svg>
        </button>
        <div class="meter">
          <div class="bar"><div class="fill" :style="{ width: progress * 100 + '%' }" /></div>
          <div class="time">
            <span>{{ elapsed.toFixed(1) }}s</span>
            <span>{{ isOver ? '30s' : fmt(stageSeconds) }}</span>
          </div>
        </div>
      </section>

      <!-- Reveal -->
      <section v-if="isOver && current" class="card reveal" :class="status">
        <img v-if="current.albumArt" :src="current.albumArt" alt="" />
        <div>
          <p class="verdict">
            <template v-if="status === 'won'">
              Got it in {{ fmt(stageSeconds) }}! +{{ pointsWon }}
            </template>
            <template v-else>The song was</template>
          </p>
          <h2>{{ current.name }}</h2>
          <p class="muted">{{ current.artists.join(', ') }}</p>
          <a :href="`https://open.spotify.com/track/${current.id}`" target="_blank" rel="noopener">Open in Spotify ↗</a>
        </div>
      </section>

      <!-- Guess history -->
      <ul v-if="guesses.length" class="history">
        <li v-for="(g, i) in guesses" :key="i" :class="g.kind">
          <span class="at">{{ fmt(STAGES[i]!) }}</span>
          <template v-if="g.kind === 'skip'">Skipped</template>
          <template v-else>{{ g.kind === 'correct' ? '✓' : '✗' }} {{ g.track.name }} · {{ g.track.artists[0] }}</template>
        </li>
      </ul>

      <!-- Controls -->
      <section v-if="status === 'guessing'" class="controls">
        <GuessInput ref="guessInput" :tracks="data.tracks" :search-artists="searchArtists" @guess="onGuess" />
        <label class="toggle">
          <input v-model="searchArtists" type="checkbox" />
          Also match artist names when searching
        </label>
        <div class="buttons">
          <button @click="game.skip()">{{ nextStageLabel }}</button>
          <button class="ghost" @click="game.giveUp()">Give up</button>
        </div>
      </section>
      <section v-else-if="isOver" class="controls">
        <button class="primary wide" @click="next">Next song →</button>
      </section>
    </template>

    <p v-if="skippedNoPreview" class="footnote">
      {{ skippedNoPreview }} song(s) skipped because no audio preview was found.
    </p>
    <p class="footnote">Tip: press Space to play the clip.</p>
  </main>
</template>

<style scoped>
header h1 {
  margin: 8px 0 4px;
  font-size: 28px;
  letter-spacing: -0.01em;
}
.back {
  color: var(--muted);
  text-decoration: none;
  font-size: 14px;
}
.stats {
  color: var(--muted);
  margin: 0 0 20px;
}
.stats strong {
  color: var(--text);
}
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
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 20px;
  margin-bottom: 16px;
}
.center {
  text-align: center;
}
.muted {
  color: var(--muted);
}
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
.controls {
  display: grid;
  gap: 10px;
}
.toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  color: var(--muted);
  cursor: pointer;
  user-select: none;
}
.toggle input {
  accent-color: var(--accent);
  margin: 0;
}
.buttons {
  display: flex;
  gap: 8px;
}
.buttons button {
  flex: 1;
}
.ghost {
  background: transparent;
}
.wide {
  width: 100%;
  padding: 14px;
}
.footnote {
  color: var(--muted);
  font-size: 13px;
  text-align: center;
  margin-top: 16px;
}
</style>
