<script setup lang="ts">
import { useHomeScene } from '../composables/useHomeScene'

const { stageRef, canvasRef } = useHomeScene()
</script>

<template>
  <section ref="stageRef" class="home-stage" aria-labelledby="home-title">
    <h1 id="home-title" class="sr-only">首页</h1>
    <div class="home-scene" aria-hidden="true">
      <canvas ref="canvasRef" class="home-canvas"></canvas>
    </div>
  </section>
</template>
