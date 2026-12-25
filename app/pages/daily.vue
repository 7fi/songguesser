<script setup lang="ts">
const daily = useDaily()
const { player, challenge, hits, allGuesses, index, status, error, current, finished, guesses, result, guessing, stageIndex, stageSeconds, score, streak } = daily
const { isPlaying, progress, elapsed } = player
const guessInput = useTemplateRef<{ focus: () => void }>('guessInput')
const searchArtists = useSearchArtists()

const dateLabel = computed(
  () => challenge.value && new Date(`${challenge.value.date}T12:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }),
)
const results = computed(() =>
  (challenge.value?.tracks ?? []).map((track, i) => {
    const guesses = allGuesses.value[i]!
    const { won, points } = songResult(guesses)
    return { track, won, points, clip: formatClip(STAGES[guesses.length - 1] ?? 0) }
  }),
)

const shareLabel = hasShareMenu() ? 'Share your result' : 'Copy your result'
const copied = ref(false)
async function share() {
  const url = `${location.origin}/daily`
  if (!(await shareText(dailyShareText(challenge.value!.date, allGuesses.value, streak.value?.days ?? 0, url)))) return
  copied.value = true
  setTimeout(() => (copied.value = false), 2000)
}

async function next() {
  await daily.next()
  guessInput.value?.focus()
}

// Space = play clip (when not typing), Enter on reveal = next song
function onKey(e: KeyboardEvent) {
  const typing = (e.target as HTMLElement)?.tagName === 'INPUT'
  if (typing || status.value !== 'ready' || finished.value) return
  if (e.key === ' ') {
    e.preventDefault()
    daily.playCurrent()
  } else if (e.key === 'Enter' && result.value.over) {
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
      <NuxtLink to="/" class="back">← Home</NuxtLink>
      <h1>Daily challenge</h1>
      <p v-if="challenge" class="muted">
        {{ dateLabel }}
        <template v-if="!finished"> · Song {{ index + 1 }} of {{ DAILY_SONGS }} · Score <strong>{{ score }}</strong></template>
      </p>
    </header>

    <template v-if="finished">
      <section class="card center">
        <p class="total">{{ score }}<span class="muted"> / {{ MAX_DAILY_SCORE }}</span></p>
        <p class="muted">You guessed {{ results.filter((r) => r.won).length }} of {{ DAILY_SONGS }}. The next challenge starts at midnight.</p>
        <p v-if="streak" class="streak">
          🔥 {{ streak.days }}-day streak<span v-if="streak.best > streak.days" class="muted"> · Best {{ streak.best }}</span>
        </p>
        <button class="primary wide" @click="share">{{ copied ? 'Copied!' : shareLabel }}</button>
      </section>
      <ol class="results">
        <li v-for="r in results" :key="r.track.id">
          <img v-if="r.track.albumArt" :src="r.track.albumArt" alt="" />
          <div class="song">
            <span class="title">{{ r.track.name }}</span>
            <span class="muted">{{ r.track.artists.join(', ') }}</span>
          </div>
          <span v-if="r.won" class="points">+{{ r.points }}<span class="muted">in {{ r.clip }}</span></span>
          <span v-else class="muted">Missed</span>
        </li>
      </ol>
      <NuxtLink to="/solo" class="more">Keep playing with more hits →</NuxtLink>
    </template>

    <template v-else>
      <p v-if="index === 0 && !guesses.length" class="muted intro">
        Five hits, the same for everyone today. Each has fewer streams than the last, so they get harder. Guess from as short a clip as you can.
      </p>

      <StagePills :stage="stageIndex" :guesses="guesses" :active="guessing" @jump="daily.jumpToStage" />

      <section v-if="status === 'loading'" class="card center muted">Loading…</section>

      <section v-else-if="status === 'error' && !result.over" class="card center">
        <p class="error" role="alert">{{ error }}</p>
        <div class="buttons">
          <button class="primary" @click="daily.load()">Try again</button>
          <button v-if="current" class="ghost" @click="daily.giveUp()">Give up</button>
        </div>
      </section>

      <template v-else>
        <ClipPlayer
          v-if="status === 'ready'"
          :playing="isPlaying"
          :progress="progress"
          :elapsed="elapsed"
          :length="result.over ? '30s' : formatClip(stageSeconds)"
          @play="daily.playCurrent()"
          @stop="player.stop()"
        />

        <SongReveal v-if="result.over && current" :track="current" :won="result.won">
          <template v-if="result.won">Got it in {{ formatClip(stageSeconds) }}! +{{ result.points }}</template>
          <template v-else>The song was</template>
        </SongReveal>

        <GuessHistory :guesses="guesses" />

        <section v-if="guessing" class="controls">
          <GuessInput ref="guessInput" :tracks="hits" :search-artists="searchArtists" @guess="daily.submitGuess" />
          <div class="buttons">
            <button @click="daily.skip()">{{ skipLabel(stageIndex) }}</button>
            <button class="ghost" @click="daily.giveUp()">Give up</button>
          </div>
        </section>
        <button v-else class="primary wide" @click="next">
          {{ index + 1 < DAILY_SONGS ? 'Next song →' : 'See your result →' }}
        </button>
      </template>
    </template>
  </main>
</template>

<style scoped>
header h1 {
  margin: 8px 0 4px;
  font-size: 28px;
  letter-spacing: -0.01em;
}
header p {
  margin: 0 0 20px;
}
header strong {
  color: var(--text);
}
.intro {
  line-height: 1.5;
  margin: 0 0 20px;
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
.card p {
  line-height: 1.5;
  margin: 0;
}
.card .error {
  margin-bottom: 16px;
}
.total {
  font-size: 48px;
  font-weight: 700;
}
.total span {
  font-size: 24px;
  font-weight: 400;
}
.card .streak {
  margin: 12px 0 16px;
  font-weight: 600;
}
.streak .muted {
  font-weight: 400;
}
.results {
  list-style: none;
  padding: 0;
  margin: 0 0 20px;
  display: grid;
  gap: 8px;
}
.results li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px 10px 10px;
  border-radius: 10px;
  background: var(--surface);
  font-size: 14px;
}
.results img {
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
.more {
  display: block;
  text-align: center;
  text-decoration: none;
}
</style>
