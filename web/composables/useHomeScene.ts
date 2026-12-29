import { onBeforeUnmount, onMounted, ref } from 'vue'

type ColorKey = 'sage' | 'mist' | 'sand'
type Rgb = readonly [number, number, number]
type BendVariant = 'chevron' | 'zigzag'

interface LineSpec {
  x: number
  y: number
  length: number
  speed: number
  angle: number
  color: ColorKey
  alpha: number
  width: number
  phase: number
  bob: number
  variant: 'single' | 'pair' | BendVariant
  gap?: number
}

interface RingSpec {
  x: number
  y: number
  size: number
  speed: number
  color: ColorKey
  alpha: number
  phase: number
  bob: number
  twinkle: number
  breathe: number
}

const LINE_TOKENS: Record<ColorKey, string> = {
  sage: '--home-line-sage',
  mist: '--home-line-mist',
  sand: '--home-line-sand',
}

const HALO_TOKENS: Record<ColorKey, string> = {
  sage: '--home-halo-sage',
  mist: '--home-halo-mist',
  sand: '--home-halo-sand',
}

/** Sparse hairlines, all drifting left-to-right at different slow speeds. */
const LINE_SPECS: LineSpec[] = [
  {
    x: 0.04, y: 0.11, length: 0.34, speed: 10, angle: -0.12,
    color: 'sage', alpha: 0.17, width: 0.8, phase: 0.2, bob: 0.007, variant: 'single',
  },
  {
    x: 0.28, y: 0.24, length: 0.22, speed: 14, angle: 0.08,
    color: 'mist', alpha: 0.14, width: 0.75, phase: 1.4, bob: 0.006, variant: 'pair', gap: 9,
  },
  {
    x: 0.52, y: 0.38, length: 0.42, speed: 7, angle: -0.04,
    color: 'sand', alpha: 0.14, width: 0.9, phase: 2.1, bob: 0.009, variant: 'single',
  },
  {
    x: 0.84, y: 0.48, length: 0.27, speed: 12, angle: 0.16,
    color: 'mist', alpha: 0.16, width: 0.8, phase: 0.9, bob: 0.007, variant: 'single',
  },
  {
    x: 0.16, y: 0.6, length: 0.5, speed: 6, angle: -0.06,
    color: 'sage', alpha: 0.12, width: 0.75, phase: 2.7, bob: 0.011, variant: 'single',
  },
  {
    x: 0.64, y: 0.69, length: 0.31, speed: 11, angle: 0.12,
    color: 'sand', alpha: 0.15, width: 0.8, phase: 3.6, bob: 0.008, variant: 'pair', gap: 8,
  },
  {
    x: 0.4, y: 0.78, length: 0.27, speed: 9, angle: -0.15,
    color: 'mist', alpha: 0.14, width: 0.8, phase: 1.9, bob: 0.01, variant: 'single',
  },
  {
    x: 0.1, y: 0.88, length: 0.23, speed: 13, angle: 0.05,
    color: 'sage', alpha: 0.13, width: 0.75, phase: 4.1, bob: 0.006, variant: 'single',
  },
  {
    x: 0.75, y: 0.9, length: 0.21, speed: 8, angle: -0.1,
    color: 'sand', alpha: 0.13, width: 0.75, phase: 5, bob: 0.008, variant: 'single',
  },
  {
    x: 0.9, y: 0.1, length: 0.25, speed: 7, angle: 0.06,
    color: 'sand', alpha: 0.12, width: 0.7, phase: 0.6, bob: 0.006, variant: 'single',
  },
  {
    x: 0.44, y: 0.18, length: 0.21, speed: 10, angle: 0.03,
    color: 'sage', alpha: 0.13, width: 0.75, phase: 3, bob: 0.007, variant: 'chevron',
  },
  {
    x: 0.2, y: 0.43, length: 0.29, speed: 8, angle: -0.08,
    color: 'sand', alpha: 0.15, width: 0.8, phase: 1.1, bob: 0.009, variant: 'chevron',
  },
  {
    x: 0.72, y: 0.56, length: 0.25, speed: 9, angle: 0.08,
    color: 'mist', alpha: 0.13, width: 0.75, phase: 2.3, bob: 0.008, variant: 'zigzag',
  },
  {
    x: 0.57, y: 0.84, length: 0.23, speed: 10, angle: -0.05,
    color: 'sage', alpha: 0.12, width: 0.7, phase: 4.7, bob: 0.008, variant: 'single',
  },
  {
    x: 0.34, y: 0.66, length: 0.19, speed: 12, angle: 0.1,
    color: 'mist', alpha: 0.13, width: 0.7, phase: 5.6, bob: 0.006, variant: 'single',
  },
  {
    x: 0.82, y: 0.33, length: 0.21, speed: 9, angle: -0.11,
    color: 'sage', alpha: 0.12, width: 0.7, phase: 2.9, bob: 0.006, variant: 'single',
  },
]

/** Small low-saturation halo rings floating with the same left-to-right current. */
const RING_SPECS: RingSpec[] = [
  {
    x: 0.08, y: 0.2, size: 46, speed: 7, color: 'sage', alpha: 0.27,
    phase: 0.3, bob: 0.014, twinkle: 0.55, breathe: 0.08,
  },
  {
    x: 0.24, y: 0.76, size: 30, speed: 5, color: 'mist', alpha: 0.22,
    phase: 1.7, bob: 0.012, twinkle: 0.75, breathe: 0.07,
  },
  {
    x: 0.39, y: 0.14, size: 56, speed: 9, color: 'sand', alpha: 0.2,
    phase: 2.5, bob: 0.01, twinkle: 0.5, breathe: 0.09,
  },
  {
    x: 0.53, y: 0.64, size: 34, speed: 8, color: 'sage', alpha: 0.25,
    phase: 4.1, bob: 0.015, twinkle: 0.7, breathe: 0.06,
  },
  {
    x: 0.67, y: 0.3, size: 42, speed: 6, color: 'mist', alpha: 0.24,
    phase: 0.9, bob: 0.012, twinkle: 0.6, breathe: 0.08,
  },
  {
    x: 0.8, y: 0.82, size: 28, speed: 8, color: 'sand', alpha: 0.2,
    phase: 3.3, bob: 0.013, twinkle: 0.9, breathe: 0.07,
  },
  {
    x: 0.93, y: 0.48, size: 48, speed: 5, color: 'sage', alpha: 0.22,
    phase: 5.2, bob: 0.011, twinkle: 0.48, breathe: 0.09,
  },
  {
    x: 0.16, y: 0.52, size: 26, speed: 9, color: 'mist', alpha: 0.21,
    phase: 2.2, bob: 0.01, twinkle: 0.82, breathe: 0.07,
  },
  {
    x: 0.31, y: 0.34, size: 38, speed: 7, color: 'sand', alpha: 0.19,
    phase: 4.8, bob: 0.016, twinkle: 0.58, breathe: 0.08,
  },
  {
    x: 0.47, y: 0.88, size: 52, speed: 6, color: 'mist', alpha: 0.18,
    phase: 0.2, bob: 0.012, twinkle: 0.5, breathe: 0.08,
  },
  {
    x: 0.6, y: 0.16, size: 24, speed: 10, color: 'sage', alpha: 0.24,
    phase: 3.9, bob: 0.011, twinkle: 0.96, breathe: 0.06,
  },
  {
    x: 0.73, y: 0.57, size: 40, speed: 7, color: 'sage', alpha: 0.21,
    phase: 1.2, bob: 0.014, twinkle: 0.62, breathe: 0.08,
  },
  {
    x: 0.87, y: 0.22, size: 32, speed: 8, color: 'sand', alpha: 0.2,
    phase: 5.6, bob: 0.013, twinkle: 0.74, breathe: 0.07,
  },
]

const BEND_POINTS: Record<BendVariant, readonly (readonly [number, number])[]> = {
  chevron: [
    [-0.5, 0.05],
    [-0.06, -0.085],
    [0.5, 0.04],
  ],
  zigzag: [
    [-0.5, 0.03],
    [-0.24, -0.065],
    [0.01, 0.065],
    [0.26, -0.055],
    [0.5, 0.02],
  ],
}

const TAU = Math.PI * 2
const SPRITE_SIZE = 128

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function wrap(value: number) {
  return ((value % 1) + 1) % 1
}

function hexToRgb(value: string): Rgb {
  const hex = value.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return [parseInt(`${hex[0]}${hex[0]}`, 16), parseInt(`${hex[1]}${hex[1]}`, 16), parseInt(`${hex[2]}${hex[2]}`, 16)]
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]
  }
  return [0, 0, 0]
}

function rgba([red, green, blue]: Rgb, alpha: number) {
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

function createRingSprite(color: Rgb) {
  const sprite = document.createElement('canvas')
  sprite.width = SPRITE_SIZE
  sprite.height = SPRITE_SIZE
  const context = sprite.getContext('2d')
  if (!context) return sprite
  const center = SPRITE_SIZE / 2
  const radius = SPRITE_SIZE * 0.32
  const glow = context.createRadialGradient(center, center, radius * 0.38, center, center, radius * 1.52)
  glow.addColorStop(0, rgba(color, 0))
  glow.addColorStop(0.56, rgba(color, 0.014))
  glow.addColorStop(0.72, rgba(color, 0.075))
  glow.addColorStop(0.8, rgba(color, 0.03))
  glow.addColorStop(1, rgba(color, 0))
  context.fillStyle = glow
  context.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE)

  context.beginPath()
  context.arc(center, center, radius, 0, TAU)
  context.strokeStyle = rgba(color, 0.58)
  context.lineWidth = 2
  context.stroke()

  context.beginPath()
  context.arc(center, center, radius, -2.5, -1.25)
  context.strokeStyle = rgba(color, 0.9)
  context.lineWidth = 2.4
  context.lineCap = 'round'
  context.stroke()
  return sprite
}

export function useHomeScene() {
  const stageRef = ref<HTMLElement | null>(null)
  const canvasRef = ref<HTMLCanvasElement | null>(null)

  let context: CanvasRenderingContext2D | null = null
  let width = 0
  let height = 0
  let pixelRatio = 1
  let animationFrame = 0
  let resizeFrame = 0
  let lastFrame = 0
  let flowTime = 0
  let calm = false
  let lineColors: Record<ColorKey, Rgb> | null = null
  let haloSprites: Partial<Record<ColorKey, HTMLCanvasElement>> = {}
  let observer: ResizeObserver | null = null
  let motionQuery: MediaQueryList | null = null
  let colorQuery: MediaQueryList | null = null

  function refreshColors() {
    const stage = stageRef.value
    if (!stage) return
    const computed = getComputedStyle(stage)
    lineColors = {
      sage: hexToRgb(computed.getPropertyValue(LINE_TOKENS.sage)),
      mist: hexToRgb(computed.getPropertyValue(LINE_TOKENS.mist)),
      sand: hexToRgb(computed.getPropertyValue(LINE_TOKENS.sand)),
    }
    haloSprites = {
      sage: createRingSprite(hexToRgb(computed.getPropertyValue(HALO_TOKENS.sage))),
      mist: createRingSprite(hexToRgb(computed.getPropertyValue(HALO_TOKENS.mist))),
      sand: createRingSprite(hexToRgb(computed.getPropertyValue(HALO_TOKENS.sand))),
    }
  }

  function streamX(start: number, speed: number, margin: number, span: number, time: number) {
    return wrap((margin + start * width + time * speed) / span) * span - margin
  }

  function drawLineSegment(
    centerX: number,
    centerY: number,
    length: number,
    angle: number,
    color: Rgb,
    alpha: number,
    lineWidth: number,
    normalOffset = 0,
  ) {
    if (!context) return
    const cosine = Math.cos(angle)
    const sine = Math.sin(angle)
    const offsetX = -sine * normalOffset
    const offsetY = cosine * normalOffset
    const halfX = cosine * (length / 2)
    const halfY = sine * (length / 2)
    const x1 = centerX + offsetX - halfX
    const y1 = centerY + offsetY - halfY
    const x2 = centerX + offsetX + halfX
    const y2 = centerY + offsetY + halfY
    const gradient = context.createLinearGradient(x1, y1, x2, y2)
    gradient.addColorStop(0, rgba(color, 0))
    gradient.addColorStop(0.16, rgba(color, alpha * 0.42))
    gradient.addColorStop(0.5, rgba(color, alpha))
    gradient.addColorStop(0.84, rgba(color, alpha * 0.45))
    gradient.addColorStop(1, rgba(color, 0))
    context.strokeStyle = gradient
    context.lineWidth = lineWidth
    context.beginPath()
    context.moveTo(x1, y1)
    context.lineTo(x2, y2)
    context.stroke()
  }

  function drawBentLine(
    centerX: number,
    centerY: number,
    spec: LineSpec,
    points: readonly (readonly [number, number])[],
    length: number,
    color: Rgb,
    alpha: number,
  ) {
    if (!context) return
    const cosine = Math.cos(spec.angle)
    const sine = Math.sin(spec.angle)
    context.beginPath()
    points.forEach(([pointX, pointY], index) => {
      const localX = pointX * length
      const localY = pointY * length
      const x = centerX + localX * cosine - localY * sine
      const y = centerY + localX * sine + localY * cosine
      if (index === 0) context!.moveTo(x, y)
      else context!.lineTo(x, y)
    })
    const halfX = cosine * (length / 2)
    const halfY = sine * (length / 2)
    const gradient = context.createLinearGradient(centerX - halfX, centerY - halfY, centerX + halfX, centerY + halfY)
    gradient.addColorStop(0, rgba(color, 0))
    gradient.addColorStop(0.16, rgba(color, alpha * 0.42))
    gradient.addColorStop(0.5, rgba(color, alpha))
    gradient.addColorStop(0.84, rgba(color, alpha * 0.45))
    gradient.addColorStop(1, rgba(color, 0))
    context.strokeStyle = gradient
    context.lineWidth = spec.width
    context.stroke()
  }

  function drawLines(time: number) {
    if (!context || !lineColors) return
    const lengthBasis = clamp(Math.max(width, 720), 720, 1800)
    const speedScale = clamp(width / 1440, 0.82, 1.18)
    const margin = Math.max(width * 0.42, lengthBasis * 0.32)
    const span = width + margin * 2
    const alphaScale = calm ? 0.85 : 1
    for (const spec of LINE_SPECS) {
      const length = spec.length * lengthBasis
      const centerX = streamX(spec.x, spec.speed * speedScale, margin, span, time)
      const centerY = spec.y * height + Math.sin(time * 0.22 + spec.phase) * spec.bob * height
      const color = lineColors[spec.color]
      const alpha = spec.alpha * alphaScale * 1.16
      if (spec.variant === 'single' || spec.variant === 'pair') {
        drawLineSegment(centerX, centerY, length, spec.angle, color, alpha, spec.width)
        if (spec.variant === 'pair') {
          const gap = (spec.gap ?? 8) * clamp(width / 1440, 0.78, 1.16)
          drawLineSegment(centerX, centerY, length, spec.angle, color, alpha * 0.58, spec.width * 0.9, gap)
        }
      } else {
        drawBentLine(centerX, centerY, spec, BEND_POINTS[spec.variant], length, color, alpha)
      }
    }
  }

  function drawSprite(sprite: HTMLCanvasElement | undefined, x: number, y: number, size: number, alpha: number) {
    if (!sprite || !context) return
    context.globalAlpha = clamp(alpha, 0, 1)
    context.drawImage(sprite, x - size / 2, y - size / 2, size, size)
  }

  function drawRings(time: number) {
    if (!context) return
    const sizeScale = clamp(Math.min(width, height) / 820, 0.74, 1.12)
    const speedScale = clamp(width / 1440, 0.82, 1.18)
    const margin = Math.max(width * 0.42, clamp(Math.max(width, 720), 720, 1800) * 0.32)
    const span = width + margin * 2
    for (let index = 0; index < RING_SPECS.length; index += 1) {
      if (calm && index % 3 === 2) continue
      const spec = RING_SPECS[index]!
      const centerX = streamX(spec.x, spec.speed * speedScale, margin, span, time)
      const centerY = spec.y * height + Math.sin(time * 0.22 + spec.phase) * spec.bob * height
      const breathe = 1 + Math.sin(time * spec.twinkle * 0.42 + spec.phase) * spec.breathe
      const shimmer = 0.58 + 0.42 * Math.pow(0.5 + 0.5 * Math.sin(time * spec.twinkle + spec.phase * 1.4), 2)
      const alpha = spec.alpha * shimmer * (calm ? 0.82 : 1) * 1.65
      drawSprite(haloSprites[spec.color], centerX, centerY, spec.size * sizeScale * breathe, alpha)
    }
  }

  function draw(time: number) {
    if (!context || width < 2 || height < 2) return
    context.clearRect(0, 0, width, height)
    context.save()
    context.lineCap = 'round'
    context.lineJoin = 'round'
    drawLines(time)
    drawRings(time)
    context.restore()
  }

  function frame(now: number) {
    animationFrame = requestAnimationFrame(frame)
    if (!lastFrame) lastFrame = now
    const delta = Math.min((now - lastFrame) / 1000, 0.05)
    lastFrame = now
    flowTime += delta * (calm ? 0.62 : 1)
    draw(flowTime)
  }

  function resize() {
    resizeFrame = 0
    const canvas = canvasRef.value
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return
    width = rect.width
    height = rect.height
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(width * pixelRatio)
    canvas.height = Math.round(height * pixelRatio)
    context = canvas.getContext('2d')
    context?.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
  }

  function scheduleResize() {
    if (!resizeFrame) resizeFrame = requestAnimationFrame(resize)
  }

  function handleMotionChange(event: MediaQueryListEvent) {
    calm = event.matches
  }

  onMounted(() => {
    const stage = stageRef.value
    const canvas = canvasRef.value
    if (!stage || !canvas) return

    motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    calm = motionQuery.matches
    motionQuery.addEventListener('change', handleMotionChange)
    colorQuery = window.matchMedia('(prefers-color-scheme: dark)')
    colorQuery.addEventListener('change', refreshColors)
    refreshColors()

    observer = new ResizeObserver(scheduleResize)
    observer.observe(stage)
    resize()
    animationFrame = requestAnimationFrame(frame)
  })

  onBeforeUnmount(() => {
    cancelAnimationFrame(animationFrame)
    if (resizeFrame) cancelAnimationFrame(resizeFrame)
    observer?.disconnect()
    motionQuery?.removeEventListener('change', handleMotionChange)
    colorQuery?.removeEventListener('change', refreshColors)
  })

  return { stageRef, canvasRef }
}
