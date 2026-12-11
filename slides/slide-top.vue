<script setup lang="ts">
import { useSlideContext } from '@slidev/client';

const { $nav, $page } = useSlideContext();
</script>

<template>
  <img class="corner-qr" src="/img/join-qr.svg" alt="QR code for https://xrp.eco/join" />
  <footer v-if="$page > 1" class="foot">
    <span>xrp.eco</span>
    <span class="bar"><i :style="{ width: `${($page / $nav.total) * 100}%` }" /></span>
    <span>{{ $page }} / {{ $nav.total }}</span>
  </footer>
</template>
