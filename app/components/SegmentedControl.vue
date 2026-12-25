<script setup lang="ts" generic="T extends string | number">
defineProps<{ label: string; options: { value: T; label: string }[]; disabled?: boolean }>()
const model = defineModel<T>({ required: true })
const name = useId()
</script>

<template>
  <fieldset :disabled="disabled">
    <legend>{{ label }}</legend>
    <div class="options">
      <label v-for="o in options" :key="o.value" :class="{ selected: o.value === model }">
        <input type="radio" :name="name" :value="o.value" :checked="o.value === model" @change="model = o.value" />
        {{ o.label }}
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
fieldset {
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
}
legend {
  padding: 0;
  margin-bottom: 6px;
  font-size: 14px;
  color: var(--muted);
}
.options {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 4px;
  padding: 4px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 10px;
}
label {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 40px;
  padding: 4px 6px;
  border-radius: 7px;
  text-align: center;
  font-size: 15px;
  color: var(--muted);
  cursor: pointer;
}
fieldset:disabled label {
  cursor: default;
}
label.selected {
  background: var(--surface-2);
  color: var(--text);
  font-weight: 600;
}
label:has(:focus-visible) {
  outline: 2px solid var(--accent);
}
input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}
</style>
