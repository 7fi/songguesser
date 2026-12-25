<script setup lang="ts">
const props = defineProps<{ count?: number; disabled?: boolean }>()
const model = defineModel<Difficulty>({ required: true })
const hint = computed(() => {
  const { hint } = DIFFICULTIES.find((d) => d.value === model.value)!
  return props.count ? `${hint} ${props.count.toLocaleString()} songs.` : hint
})
</script>

<template>
  <div>
    <SegmentedControl v-model="model" label="Difficulty" :disabled="disabled" :options="DIFFICULTIES" />
    <p class="muted">{{ hint }}</p>
  </div>
</template>

<style scoped>
p {
  margin: 10px 0 0;
  font-size: 14px;
  line-height: 1.45;
}
</style>
