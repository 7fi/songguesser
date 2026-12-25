<script setup lang="ts">
defineProps<{ disabled?: boolean }>()
const model = defineModel<boolean>({ required: true })
</script>

<template>
  <label class="toggle" :class="{ disabled }">
    <input v-model="model" type="checkbox" :disabled="disabled" />
    <span><slot /></span>
  </label>
</template>

<style scoped>
.toggle {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 40px;
  cursor: pointer;
  user-select: none;
}
.toggle.disabled {
  cursor: default;
}
input {
  width: 18px;
  height: 18px;
  flex: none;
  accent-color: var(--accent);
  margin: 0;
}
</style>
