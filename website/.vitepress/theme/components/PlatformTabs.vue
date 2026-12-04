<script setup lang="ts">
import {onMounted, ref} from 'vue';

const props = defineProps<{tabs: string[]}>();
const active = ref(0);
const KEY = 'loom-platform-tab';

onMounted(() => {
  try {
    const saved = Number(localStorage.getItem(KEY));
    if (saved >= 0 && saved < props.tabs.length) active.value = saved;
  } catch {}
});
function pick(i: number) {
  active.value = i;
  try {
    localStorage.setItem(KEY, String(i));
  } catch {}
}
</script>

<template>
  <div class="pt">
    <div class="pt-bar" role="tablist">
      <button
        v-for="(t, i) in tabs"
        :key="t"
        role="tab"
        :aria-selected="active === i"
        :class="{on: active === i}"
        @click="pick(i)">
        {{ t }}
      </button>
    </div>
    <div v-for="(t, i) in tabs" v-show="active === i" :key="t" class="pt-panel" role="tabpanel">
      <slot :name="'tab' + i" />
    </div>
  </div>
</template>
