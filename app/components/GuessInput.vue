<script setup lang="ts">
const props = defineProps<{
  tracks: Track[]
  disabled?: boolean
  searchArtists?: boolean
  /** Search every song there is instead of just `tracks`. */
  catalogue?: boolean
  /** With `catalogue`: list remixes, live takes etc. separately. */
  versions?: boolean
  placeholder?: string
}>()
const emit = defineEmits<{ guess: [track: Track] }>()

const query = ref('')
const open = ref(false)
const active = ref(0)
const input = useTemplateRef<HTMLInputElement>('input')

// Precompute search strings once per track list
const index = computed(() =>
  props.tracks.map((t) => ({
    track: t,
    title: normalizeText(t.name),
    full: normalizeText(`${t.name} ${t.artists.join(' ')}`),
  })),
)

const { results, searching, error } = useSongSearch(query, () => ({
  enabled: props.catalogue,
  artists: props.searchArtists,
  versions: props.versions,
}))

const matches = computed(() => {
  if (props.catalogue) return query.value.trim() ? results.value : []
  const q = normalizeText(query.value)
  if (!q) return []
  const words = q.split(' ')
  const field = props.searchArtists ? 'full' : 'title'
  const hits = index.value.filter((e) => words.every((w) => e[field].includes(w)))
  // Titles that start with the query rank first
  hits.sort((a, b) => Number(b.title.startsWith(q)) - Number(a.title.startsWith(q)))
  return hits.slice(0, 20).map((e) => e.track)
})

const dropdown = useTemplateRef<HTMLUListElement>('dropdown')

watch(matches, () => {
  active.value = 0
  if (dropdown.value) dropdown.value.scrollTop = 0
})

// Keep the keyboard-highlighted option visible as the list scrolls
watch(active, async () => {
  await nextTick()
  dropdown.value?.querySelector('li.active')?.scrollIntoView({ block: 'nearest' })
})

// Rows highlight on mousemove, not mouseenter: the list often opens under a resting pointer, and Enter should still
// pick the top result
function choose(track: Track) {
  emit('guess', track)
  query.value = ''
  open.value = false
  input.value?.focus()
}

function onKeydown(e: KeyboardEvent) {
  if (!matches.value.length) return
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    open.value = true
    active.value = (active.value + 1) % matches.value.length
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    active.value = (active.value - 1 + matches.value.length) % matches.value.length
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const t = matches.value[active.value]
    if (t && !searching.value) choose(t)
  } else if (e.key === 'Escape') {
    open.value = false
  }
}

defineExpose({ focus: () => input.value?.focus() })
</script>

<template>
  <div class="guess">
    <input
      ref="input"
      v-model="query"
      type="text"
      :disabled="disabled"
      :placeholder="placeholder ?? (searchArtists ? 'Know it? Start typing the title or artist…' : 'Know it? Start typing the title…')"
      autocomplete="off"
      spellcheck="false"
      role="combobox"
      :aria-expanded="open && matches.length > 0"
      @input="open = true"
      @focus="open = true"
      @blur="open = false"
      @keydown="onKeydown"
    />
    <ul v-if="open && matches.length" ref="dropdown" class="dropdown" :class="{ stale: searching }" role="listbox">
      <li
        v-for="(t, i) in matches"
        :key="t.id"
        role="option"
        :aria-selected="i === active"
        :class="{ active: i === active }"
        @mousedown.prevent="choose(t)"
        @mousemove="active = i"
      >
        <img v-if="catalogue && t.albumArt" :src="t.albumArt" alt="" />
        <div>
          <span class="title">{{ t.name }}</span>
          <span class="artist">{{ t.artists.join(', ') }}</span>
        </div>
      </li>
    </ul>
    <p v-else-if="open && query.trim() && !matches.length" class="none">
      {{ error ?? (searching ? 'Searching…' : catalogue ? 'No songs found.' : 'No matching songs on this list.') }}
    </p>
  </div>
</template>

<style scoped>
.guess {
  position: relative;
}
input {
  width: 100%;
  padding: 14px 16px;
  font-size: 16px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  outline: none;
}
input:focus {
  border-color: var(--accent);
}
input:disabled {
  opacity: 0.5;
}
.dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  margin: 0;
  padding: 4px;
  list-style: none;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 10px;
  max-height: 420px;
  overflow-y: auto;
  z-index: 10;
  box-shadow: 0 10px 30px rgb(0 0 0 / 0.35);
}
/* Results for what was typed a moment ago */
.dropdown.stale {
  color: var(--muted);
}
li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  border-radius: 6px;
  cursor: pointer;
}
li div {
  display: grid;
  min-width: 0;
}
li img {
  width: 40px;
  height: 40px;
  flex: none;
  border-radius: 4px;
}
li.active {
  background: var(--accent-soft);
}
.title {
  font-weight: 600;
}
.artist {
  font-size: 13px;
  color: var(--muted);
}
.none {
  position: absolute;
  top: calc(100% + 6px);
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}
</style>
