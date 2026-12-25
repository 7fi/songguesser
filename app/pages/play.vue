<script setup lang="ts">
definePageMeta({
  middleware: () => {
    if (!useGameData().value) return navigateTo('/solo')
  },
})

const data = useGameData().value!
const game = useGame(data)
const { player, status, current, stageIndex, stageSeconds, guesses, isOver, score, roundsWon, roundsPlayed, results, remaining, highScore, newHighScore, skippedNoPreview } = game
const { isPlaying, progress, elapsed } = player
const isHits = data.type === 'hits'
const pointsWon = computed(() => POINTS[stageIndex.value])
const guessInput = useTemplateRef<{ focus: () => void }>('guessInput')
const searchArtists = useSearchArtists()

onMounted(() => game.startRound())

function onGuess(track: Track) {
  game.submitGuess(track)
}

async function next() {
  await game.startRound()
  guessInput.value?.focus()
}

async function playAgain() {
  await game.playAgain()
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
      <NuxtLink to="/solo" class="back">← New game</NuxtLink>
      <h1>{{ data.title }}</h1>
      <p v-if="isHits" class="stats">
        <template v-if="status !== 'done'">Song {{ HITS_SONGS - remaining }} of {{ HITS_SONGS }} · Score <strong>{{ score }}</strong><template v-if="highScore"> · </template></template>
        <template v-if="highScore">High score <strong>{{ highScore }}</strong></template>
      </p>
      <p v-else class="stats">
        Score <strong>{{ score }}</strong> · {{ roundsWon }}/{{ roundsPlayed }} guessed ·
        {{ remaining }} songs left
      </p>
    </header>

    <StagePills v-if="status !== 'done'" :stage="stageIndex" :guesses="guesses" :active="status === 'guessing'" @jump="game.jumpToStage" />

    <section v-if="status === 'loading'" class="card center muted">Finding a song…</section>

    <template v-else-if="status === 'done' && isHits">
      <section class="card center">
        <p class="total">{{ score }}<span class="muted"> / {{ MAX_HITS_SCORE }}</span></p>
        <p v-if="newHighScore" class="new-high-score">New high score!</p>
        <p class="muted">You guessed {{ roundsWon }} of {{ roundsPlayed }}.</p>
        <div class="buttons">
          <button class="primary" @click="playAgain">Play again</button>
          <button @click="navigateTo('/solo')">Change difficulty</button>
        </div>
      </section>
      <SongResults :results="results" />
    </template>

    <section v-else-if="status === 'done'" class="card center">
      <h2>That's every song!</h2>
      <p>
        Final score <strong>{{ score }}</strong>. You guessed {{ roundsWon }} of {{ roundsPlayed }}.
      </p>
      <NuxtLink to="/solo"><button class="primary">Play another list</button></NuxtLink>
    </section>

    <template v-else>
      <ClipPlayer
        :playing="isPlaying"
        :progress="progress"
        :elapsed="elapsed"
        :length="isOver ? '30s' : formatClip(stageSeconds)"
        @play="game.playCurrent()"
        @stop="player.stop()"
      />

      <SongReveal v-if="isOver && current" :track="current" :won="status === 'won'">
        <template v-if="status === 'won'">Got it in {{ formatClip(stageSeconds) }}! +{{ pointsWon }}</template>
        <template v-else>The song was</template>
      </SongReveal>

      <GuessHistory :guesses="guesses" />

      <section v-if="status === 'guessing'" class="controls">
        <GuessInput ref="guessInput" :tracks="data.tracks" :search-artists="searchArtists" @guess="onGuess" />
        <div class="buttons">
          <button @click="game.skip()">{{ skipLabel(stageIndex) }}</button>
          <button class="ghost" @click="game.giveUp()">Give up</button>
        </div>
      </section>
      <section v-else-if="isOver" class="controls">
        <button class="primary wide" @click="next">{{ isHits && !remaining ? 'See your score →' : 'Next song →' }}</button>
      </section>
    </template>

    <p v-if="skippedNoPreview" class="footnote">
      {{ skippedNoPreview }} song(s) skipped because no audio preview was found.
    </p>
    <p v-if="status !== 'done'" class="footnote">Tip: press Space to play the clip.</p>
  </main>
</template>

<style scoped>
header h1 {
  margin: 8px 0 4px;
  font-size: 28px;
  letter-spacing: -0.01em;
}
.stats {
  color: var(--muted);
  margin: 0 0 20px;
}
.stats strong {
  color: var(--text);
}
.total {
  margin: 0;
  font-size: 48px;
  font-weight: 700;
}
.total span {
  font-size: 24px;
  font-weight: 400;
}
.new-high-score {
  margin: 4px 0 0;
  font-weight: 700;
  color: var(--accent);
}
.controls {
  display: grid;
  gap: 10px;
}
.buttons {
  display: flex;
  gap: 8px;
}
.buttons button {
  flex: 1;
}
.footnote {
  color: var(--muted);
  font-size: 13px;
  text-align: center;
  margin-top: 16px;
}
</style>
