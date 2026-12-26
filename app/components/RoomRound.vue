<script setup lang="ts">
const props = defineProps<{ room: RoomClient; view: RoomView }>()

const player = useClipPlayer()
const { isPlaying, progress, elapsed, audioLocked } = player

const round = computed(() => props.view.round!)
const you = computed(() => round.value.you)
const phase = computed(() => props.view.phase)
const settings = computed(() => props.view.settings)
const isChoice = computed(() => settings.value.mode === 'choice')
/** Typing with growing clips. Otherwise the song plays once, for everyone at the same time. */
const clips = computed(() => isClips(settings.value))
const isHost = computed(() => props.view.hostId === props.view.you)
const hostName = computed(() => props.view.players.find((p) => p.id === props.view.hostId)?.name ?? 'the host')
const shared = computed(() => settings.value.source === 'shared')
/** Everyone is guessing together on the host's device. */
const local = computed(() => isLocal(settings.value))
const pickedThis = computed(() => props.view.players.some((p) => p.id === props.view.you && p.picked))
const pickedBy = computed(() => round.value.pickedBy.join(' & '))
const playsAudio = computed(() => !isHostAudio(settings.value) || isHost.value)

const started = computed(() => round.value.startsAt !== null && props.room.now >= round.value.startsAt)
const countdown = computed(() => Math.ceil(((round.value.startsAt ?? 0) - props.room.now) / 1000))
/** Null without a time limit. */
const timeLeft = computed(() => (round.value.endsAt === null ? null : Math.max(0, round.value.endsAt - props.room.now)))
const guessing = computed(() => phase.value === 'playing' && started.value && you.value?.status === 'playing')
/** Null when the host moves on by hand. */
const nextIn = computed(() => (round.value.nextAt === null ? null : Math.max(0, Math.ceil((round.value.nextAt - props.room.now) / 1000))))
const nextLabel = computed(() => (round.value.number < round.value.total ? 'Next song' : 'See results'))

// ---------------------------------------------------------------------------
// Loading the song

const loadedUrl = ref<string | null>(null)
const failedUrl = ref<string | null>(null)

watch(
  [() => round.value.previewUrl, playsAudio],
  async ([url, plays]) => {
    loadedUrl.value = null
    if (!url || !plays) return player.stop()
    try {
      await player.load(url)
      if (round.value.previewUrl === url) loadedUrl.value = url
    } catch {
      failedUrl.value = url
    }
  },
  { immediate: true },
)

/** This device doesn't need to hold up the round any longer. Resent after a reconnect in case it got lost. */
const ready = computed(() => {
  const url = round.value.previewUrl
  return !!url && (!playsAudio.value || loadedUrl.value === url || failedUrl.value === url)
})
watch(
  [ready, phase, () => props.room.connected, () => round.value.number],
  () => {
    if (ready.value && phase.value === 'loading' && props.room.connected) {
      props.room.send({ type: 'ready', round: round.value.number })
    }
  },
  { immediate: true },
)

watch(
  () => round.value.preloadUrl,
  (url) => url && playsAudio.value && player.preload(url),
  { immediate: true },
)

// ---------------------------------------------------------------------------
// Playing it

/** Changes once per round, when the song is loaded and has a start time. */
const playKey = computed(() => (loadedUrl.value && round.value.startsAt ? `${round.value.number}:${round.value.startsAt}` : null))
watch(
  playKey,
  (key) => {
    if (!key) return
    const at = props.room.toLocalTime(round.value.startsAt!)
    if (!clips.value) player.play(30, at)
    else if (phase.value === 'playing' && you.value?.status === 'playing') player.play(STAGES[you.value.stage]!, at)
  },
  { immediate: true },
)

// A skip or wrong guess unlocks a longer clip
watch([() => round.value.number, () => you.value?.stage ?? 0], ([number, stage], [oldNumber, oldStage]) => {
  if (number === oldNumber && stage > oldStage && you.value?.status === 'playing') player.play(STAGES[stage]!)
})
watch(phase, (p) => {
  if (p === 'reveal' && clips.value && loadedUrl.value) player.play(30)
})

function replay() {
  if (!started.value) return
  player.play(guessing.value ? STAGES[you.value!.stage]! : 30)
}
const clipLength = computed(() => (guessing.value ? formatClip(STAGES[you.value!.stage]!) : '30s'))

// ---------------------------------------------------------------------------
// Answering

const guessInput = useTemplateRef<{ focus: () => void }>('guessInput')
watch(guessing, async (g) => {
  if (!g || isChoice.value || !matchMedia('(hover: hover)').matches) return
  await nextTick()
  guessInput.value?.focus()
})

/** Highlights your tap right away, before the server confirms it. */
const tap = ref<{ round: number; trackId: string } | null>(null)
const tapped = computed(() => (tap.value?.round === round.value.number ? tap.value.trackId : null))

function pick(track: Track) {
  if (!guessing.value || tapped.value) return
  tap.value = { round: round.value.number, trackId: track.id }
  props.room.send({ type: 'pick', round: round.value.number, trackId: track.id })
}
// If the connection dropped before the tap arrived, send it again
watch(
  () => props.room.connected,
  (c) => {
    if (c && tapped.value && guessing.value) props.room.send({ type: 'pick', round: round.value.number, trackId: tapped.value })
  },
)

function optionClass(track: Track) {
  const picked = (you.value?.pick ?? tapped.value) === track.id
  if (round.value.answer) return track.id === round.value.answer.id ? 'correct' : picked ? 'wrong' : 'dim'
  if (!picked) return you.value?.pick || tapped.value ? 'dim' : ''
  return !you.value?.pick ? 'picked' : you.value.status === 'correct' ? 'correct' : 'wrong'
}

function skipTo(stage: number) {
  if (stage === you.value?.stage) replay()
  else props.room.send({ type: 'skip', round: round.value.number, to: stage })
}

// 1–4 picks an option; Space replays the clip; Enter moves on
function onKey(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement)?.tagName
  if (tag === 'INPUT' || tag === 'BUTTON' || e.metaKey || e.ctrlKey || e.altKey) return
  const option = round.value.options?.[Number(e.key) - 1]
  if (option) pick(option)
  else if (e.key === ' ' && clips.value) {
    e.preventDefault()
    replay()
  } else if (e.key === 'Enter' && isHost.value && phase.value === 'reveal') props.room.send({ type: 'next' })
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

const verdict = computed(() => {
  const y = you.value
  if (pickedThis.value && !y) return 'You picked'
  if (!y) return 'The song was'
  if (y.status !== 'correct') return isChoice.value && !y.pick ? 'Time’s up. It was' : 'The song was'
  return clips.value ? `Got it in ${formatClip(STAGES[y.stage]!)}! +${y.points}` : `Correct! +${y.points}`
})
</script>

<template>
  <div class="status-row">
    <span>Song {{ round.number }} of {{ round.total }}</span>
    <span v-if="phase === 'playing' && started && timeLeft !== null" class="clock" :class="{ low: timeLeft < 5000 }" role="timer">
      {{ Math.ceil(timeLeft / 1000) }}s
    </span>
  </div>
  <div v-if="isTimed(settings)" class="timebar">
    <div :style="{ width: phase === 'playing' && timeLeft !== null ? (started ? timeLeft / (settings.seconds * 10) : 100) + '%' : '0%' }" />
  </div>

  <button v-if="playsAudio && audioLocked" class="primary wide unlock" @click="unlockAudio()">Tap to turn on sound</button>
  <p v-if="failedUrl && failedUrl === round.previewUrl" class="error">The song couldn’t be loaded on this device.</p>

  <!-- On a shared screen this is how pickers know to keep quiet, so it stays up for the whole round -->
  <p v-if="pickedBy" class="picker" :class="{ big: local && phase !== 'reveal' }">
    Picked by <strong>{{ pickedBy }}</strong>
    <span v-if="local && phase !== 'reveal'">No hints, {{ pickedBy }}!</span>
  </p>

  <section v-if="phase === 'loading'" class="card stage">
    <p class="muted">{{ round.previewUrl ? 'Waiting for everyone to load the song…' : 'Finding a song…' }}</p>
  </section>

  <section v-else-if="!started" class="card stage" aria-live="assertive">
    <p class="muted">Get ready</p>
    <p class="count">{{ countdown }}</p>
  </section>

  <template v-else>
    <SongReveal v-if="phase === 'reveal' && round.answer" :track="round.answer" :won="you ? you.status === 'correct' : null">{{ verdict }}</SongReveal>

    <p v-if="local && !isHost && phase === 'playing'" class="card center muted">Guess together on {{ hostName }}’s device.</p>
    <p v-else-if="pickedThis && !you && phase === 'playing'" class="card center muted">This one’s yours, so sit back while the others guess.</p>
    <p v-else-if="!you && phase === 'playing'" class="card center muted">This song is already playing. You’re in from the next one.</p>

    <p v-if="!playsAudio && !local && phase === 'playing'" class="muted center">Listen to {{ hostName }}’s device</p>

    <!-- Pick from 4 -->
    <template v-if="isChoice">
      <div v-if="round.options && (!local || isHost)" class="options">
        <button v-for="o in round.options" :key="o.id" :class="optionClass(o)" :disabled="!guessing || !!tapped" @click="pick(o)">
          <strong>{{ o.name }}</strong>
          <span>{{ o.artists.join(', ') }}</span>
        </button>
      </div>
    </template>

    <!-- Type the title -->
    <template v-else>
      <StagePills v-if="clips && you" :stage="you.stage" :guesses="you.guesses" :active="guessing" @jump="skipTo" />
      <ClipPlayer
        v-if="clips && playsAudio"
        :playing="isPlaying"
        :progress="progress"
        :elapsed="elapsed"
        :length="clipLength"
        @play="replay"
        @stop="player.stop()"
      />
      <section v-if="guessing && you" class="controls">
        <GuessInput
          ref="guessInput"
          :tracks="room.tracks"
          :catalogue="shared"
          :search-artists="settings.searchArtists"
          @guess="(t) => room.send({ type: 'guess', round: round.number, trackId: t.id, track: shared ? t : undefined })"
        />
        <div class="buttons">
          <button v-if="clips" @click="skipTo(you.stage + 1)">{{ skipLabel(you.stage).replace('reveal', 'give up') }}</button>
          <button class="ghost" @click="room.send({ type: 'giveUp', round: round.number })">Give up</button>
        </div>
      </section>
      <GuessHistory v-if="you" :guesses="you.guesses" :untimed="!clips" />
    </template>

    <p v-if="phase === 'playing' && you && you.status !== 'playing'" class="center result" role="status">
      <strong v-if="you.status === 'correct'" class="good">Correct! +{{ you.points }}</strong>
      <strong v-else>Not this time.</strong>
      Waiting for the others…
    </p>
  </template>

  <section v-if="phase === 'reveal'" class="next">
    <button v-if="isHost" class="primary wide" @click="room.send({ type: 'next' })">
      {{ nextLabel }}<template v-if="nextIn !== null"> ({{ nextIn }})</template>
    </button>
    <p v-else-if="nextIn === null" class="muted center">{{ hostName }} can move on when you’re ready.</p>
    <p v-else class="muted center">{{ round.number < round.total ? 'Next song' : 'Results' }} in {{ nextIn }}s</p>
  </section>

  <p v-if="view.team" class="card center team">
    Score <strong>{{ view.team.score }}</strong> · {{ view.team.guessed }}/{{ view.team.played }} guessed
  </p>
  <section v-else class="card players"><RoomPlayers :view="view" scores /></section>
</template>

<style scoped>
.status-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  min-height: 28px;
  color: var(--muted);
}
.clock {
  font-size: 20px;
  font-weight: 700;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.clock.low {
  color: var(--danger);
}
.timebar {
  height: 6px;
  margin: 4px 0 16px;
  border-radius: 3px;
  background: var(--surface-2);
  overflow: hidden;
}
.timebar div {
  height: 100%;
  background: var(--accent);
}
.unlock {
  margin-bottom: 16px;
}
.stage {
  min-height: 200px;
  display: grid;
  place-content: center;
  text-align: center;
}
.stage p {
  margin: 0;
}
.count {
  font-size: 72px;
  font-weight: 700;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.options {
  display: grid;
  gap: 10px;
  margin-bottom: 16px;
}
.options button {
  display: grid;
  gap: 2px;
  min-height: 68px;
  align-content: center;
  text-align: left;
  opacity: 1;
  touch-action: manipulation; /* no double-tap zoom delay */
  -webkit-tap-highlight-color: transparent; /* .picked shows the tap instead of a gray flash */
}
.options strong {
  font-size: 17px;
}
.options span {
  font-size: 14px;
  color: var(--muted);
}
.options .picked {
  border-color: var(--text);
  background: var(--border);
  box-shadow: 0 0 0 1px var(--text);
}
.options .correct {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.options .wrong {
  border-color: var(--danger);
  color: var(--danger);
}
.options .dim {
  opacity: 0.45;
}
.picker {
  margin: 0 0 16px;
  text-align: center;
  color: var(--muted);
}
.picker strong {
  color: var(--text);
}
.picker.big {
  padding: 14px;
  border: 1px solid var(--warn);
  border-radius: 14px;
  font-size: 20px;
}
.picker.big span {
  display: block;
  margin-top: 2px;
  font-size: 14px;
}
.team {
  margin-top: 0;
  color: var(--muted);
}
.team strong {
  color: var(--text);
}
.controls {
  display: grid;
  gap: 10px;
  margin-bottom: 16px;
}
.buttons {
  display: flex;
  gap: 8px;
}
.buttons button {
  flex: 1;
}
.result {
  color: var(--muted);
  margin: 0 0 16px;
}
.result strong {
  color: var(--text);
}
.result .good {
  color: var(--accent);
}
.next {
  margin-bottom: 16px;
}
.next p {
  margin: 0;
}
.players {
  padding: 10px;
}
</style>
