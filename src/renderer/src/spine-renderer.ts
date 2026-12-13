import type { ModelInfo, Rect } from '../../shared/types'

type SpineRuntime = any

interface FitOptions {
  width: number
  height: number
  scale: number
  desktopMode: boolean
  offsetX: number
  offsetY: number
}

export interface SpineActionPlayback {
  name: string
  duration: number
}

interface WorldBounds {
  x: number
  y: number
  w: number
  h: number
}

const MIN_FPS = 15
const MAX_FPS = 144
const MIN_ACTION_FPS = 30
const IDLE_FPS = 30
// 与旧播放器一致的“纯面部动画”识别词
const FACE_TOKENS = new Set([
  'lian',
  'biaoqing',
  'bq',
  'yan',
  'yanjing',
  'zui',
  'mei',
  'bi',
  'tou',
  'face',
  'eye',
  'eyes',
  'brow',
  'mouth',
  'head',
  'cheek',
  'nose',
  'jaw',
  'eyeball',
  'pupil',
  'eyelid',
  'tongue',
  'teeth'
])
const FACE_RE = /(eye|brow|mouth|face|cheek|pupil|eyelid|eyeball)/
const IDLE_BLOCK = /^(idle|standby|loop|wait)/i

function clampFps(value: number): number {
  if (!Number.isFinite(value)) return MAX_FPS
  return Math.max(MIN_ACTION_FPS, Math.min(MAX_FPS, value))
}

function isFaceName(name: string): boolean {
  if (!name) return false
  const lower = name.toLowerCase()
  if (FACE_RE.test(lower)) return true
  for (const token of lower.split(/[^a-z0-9]+/)) {
    if (token && FACE_TOKENS.has(token)) return true
  }
  return false
}

function joinModelUrl(base: string, rel: string): string {
  const encoded = rel
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  return new URL(encoded, base).toString()
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`贴图加载失败：${url}`))
    image.src = url
  })
}

export class SpineRenderer {
  private readonly canvas: HTMLCanvasElement
  private readonly gl: WebGLRenderingContext | null
  private runtime: SpineRuntime | null = null
  private renderer: SpineRuntime | null = null

  private skeleton: SpineRuntime | null = null
  private skeletonData: SpineRuntime | null = null
  private state: SpineRuntime | null = null
  private stateData: SpineRuntime | null = null
  private textures: SpineRuntime[] = []

  private pma = false
  private idleName: string | null = null
  private actionNames: string[] = []
  private lastActionName: string | null = null

  private currentEntry: SpineRuntime | null = null
  private idleEntry: SpineRuntime | null = null
  private actionFallback: number | null = null

  private raf = 0
  private running = false
  private acting = false
  private speed = 1
  private lastTickAt = 0
  private fpsCap = MAX_FPS
  private idleFps = IDLE_FPS
  private dprCap = 0
  private fpsWindowStart = 0
  private fpsFrames = 0

  private fitState: FitOptions | null = null
  private visibleRect: Rect | null = null
  private boundsSampleAt = 0
  private refineTimer: number | null = null

  onActionComplete: (() => void) | null = null
  onLayoutChanged: (() => void) | null = null

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.gl = canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: true
    }) as WebGLRenderingContext | null
  }

  get hasSkeleton(): boolean {
    return Boolean(this.skeleton && this.state)
  }

  get actionCount(): number {
    return this.actionNames.length
  }

  get idle(): string | null {
    return this.idleName
  }

  private ensureRuntime(): SpineRuntime {
    if (!this.runtime) {
      if (!window.spine) throw new Error('Spine 运行时未加载')
      this.runtime = window.spine
    }
    if (!this.gl) throw new Error('WebGL 不可用，无法渲染 Spine 模型')
    if (!this.renderer) {
      try {
        const renderer = new this.runtime.SceneRenderer(this.canvas, this.gl)
        if (this.dprCap > 0 && typeof renderer.getSafeDevicePixelRatio === 'function') {
          const original = renderer.getSafeDevicePixelRatio.bind(renderer)
          renderer.getSafeDevicePixelRatio = (width: number, height: number) =>
            Math.min(original(width, height), this.dprCap)
        }
        this.renderer = renderer
      } catch (error) {
        throw new Error(
          `Spine 渲染器初始化失败：${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
    return this.runtime
  }

  async load(info: ModelInfo): Promise<void> {
    const spine = this.ensureRuntime()
    const atlasUrl = info.atlasUrl ?? info.url.replace(/\.[^./]+$/, '.atlas')

    const atlasResponse = await fetch(atlasUrl)
    if (!atlasResponse.ok) throw new Error(`atlas 读取失败（HTTP ${atlasResponse.status}）`)
    const atlasText = await atlasResponse.text()

    const pages: string[] = []
    for (const line of atlasText.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      if (trimmed.includes(':')) break
      pages.push(trimmed)
    }
    if (!pages.length) throw new Error('atlas 中没有找到贴图页')

    const base = atlasUrl.slice(0, atlasUrl.lastIndexOf('/') + 1)
    const textureMap = new Map<string, SpineRuntime>()
    const created: SpineRuntime[] = []
    try {
      for (const page of pages) {
        const image = await loadImage(joinModelUrl(base, page))
        const texture = new spine.GLTexture(this.gl, image)
        created.push(texture)
        textureMap.set(page, texture)
      }

      const atlas = new spine.TextureAtlas(atlasText)
      if (typeof atlas.setTextures === 'function') atlas.setTextures(textureMap)

      const response = await fetch(info.url)
      if (!response.ok) throw new Error(`骨架读取失败（HTTP ${response.status}）`)
      const loader = new spine.AtlasAttachmentLoader(atlas)

      let skeletonData: SpineRuntime
      if (/\.json$/i.test(info.url)) {
        const text = await response.text()
        skeletonData = new spine.SkeletonJson(loader).readSkeletonData(text)
      } else {
        const buffer = await response.arrayBuffer()
        skeletonData = new spine.SkeletonBinary(loader).readSkeletonData(new Uint8Array(buffer))
      }

      const skeleton = new spine.Skeleton(skeletonData)
      const stateData = new spine.AnimationStateData(skeletonData)
      stateData.defaultMix = 0.22
      const state = new spine.AnimationState(stateData)

      this.releaseModel()
      this.skeleton = skeleton
      this.skeletonData = skeletonData
      this.state = state
      this.stateData = stateData
      this.textures = created
      this.pma = /^\s*pma:\s*true/im.test(atlasText)
      this.idleName = this.pickIdleName()
      this.classifyAnimations()

      skeleton.setToSetupPose()
      this.playIdle()
      try {
        state.update(0)
        state.apply(skeleton)
      } catch {
        // 首次应用失败时保留 setup pose
      }
      this.visibleRect = null
      this.renderOnce()
    } catch (error) {
      if (this.textures === created) {
        this.releaseModel()
      } else {
        for (const texture of created) {
          try {
            texture.dispose?.()
          } catch {
            // 忽略释放失败
          }
        }
      }
      throw error
    }
  }

  private classifyAnimations(): void {
    const data = this.skeletonData
    if (!data) return
    const animations: SpineRuntime[] = data.animations ?? []
    const body: string[] = []
    const face: string[] = []

    for (const animation of animations) {
      let faceCount = 0
      let bodyCount = 0
      for (const timeline of animation.timelines ?? []) {
        let name = ''
        try {
          if (timeline.boneIndex != null && data.bones?.[timeline.boneIndex]) {
            name = data.bones[timeline.boneIndex].name ?? ''
          } else if (timeline.slotIndex != null && data.slots?.[timeline.slotIndex]) {
            name = data.slots[timeline.slotIndex].name ?? ''
          }
        } catch {
          name = ''
        }
        if (name && isFaceName(name)) faceCount += 1
        else bodyCount += 1
      }
      const onlyFace = faceCount > 0 && bodyCount === 0
      if (!onlyFace) body.push(animation.name)
      else face.push(animation.name)
    }

    this.actionNames = body.filter((name) => name !== this.idleName && !IDLE_BLOCK.test(name))
    if (!this.actionNames.length) {
      this.actionNames = body.filter((name) => name !== this.idleName)
    }
    console.log(
      `[pet] spine animations: idle=${this.idleName ?? 'none'} actions=${this.actionNames.length} face=${face.length}`
    )
  }

  private pickIdleName(): string | null {
    const data = this.skeletonData
    if (!data) return null
    const names: string[] = (data.animations ?? []).map((animation: SpineRuntime) => animation.name)
    if (!names.length) return null
    const lower = names.map((name) => name.toLowerCase())
    let index = lower.indexOf('idle')
    if (index < 0) index = lower.findIndex((name) => name.includes('idle'))
    if (index < 0) index = lower.indexOf('posture')
    if (index < 0) index = lower.findIndex((name) => name.includes('posture'))
    if (index < 0) index = lower.findIndex((name) => /^(stand|default|normal|loop|wait)/.test(name))
    if (index >= 0) return names[index]

    // 没有明显的 idle 时，退回第一个身体动画
    const body = names.find((name) => {
      const animation = (data.animations as SpineRuntime[]).find((item) => item.name === name)
      if (!animation) return false
      let hasBody = false
      for (const timeline of animation.timelines ?? []) {
        let boneName = ''
        try {
          if (timeline.boneIndex != null && data.bones?.[timeline.boneIndex]) {
            boneName = data.bones[timeline.boneIndex].name ?? ''
          }
        } catch {
          boneName = ''
        }
        if (!boneName || !isFaceName(boneName)) hasBody = true
      }
      return hasBody
    })
    return body ?? names[0]
  }

  playIdle(): void {
    if (!this.state || !this.skeleton) return
    if (!this.idleName) {
      this.skeleton.setToSetupPose()
      return
    }
    if (this.idleEntry && this.currentEntry === this.idleEntry) return
    try {
      const entry = this.state.setAnimation(0, this.idleName, true)
      this.idleEntry = entry
      this.currentEntry = entry
    } catch (error) {
      console.warn('[pet] spine idle failed', error)
    }
  }

  playRandomAction(): SpineActionPlayback | null {
    if (!this.state || !this.skeleton || !this.actionNames.length) return null
    let pool = this.actionNames
    if (pool.length > 1 && this.lastActionName) {
      pool = pool.filter((name) => name !== this.lastActionName)
    }
    const name = pool[Math.floor(Math.random() * pool.length)]
    try {
      const entry = this.state.setAnimation(0, name, false)
      if (!entry) return null
      const duration = Number(entry.animation?.duration ?? 0)
      this.lastActionName = name
      this.currentEntry = entry
      this.acting = true
      this.clearActionFallback()
      entry.listener = {
        complete: () => this.completeAction(entry),
        end: () => this.completeAction(entry)
      }
      // complete 不触发时的兜底，随播放速度缩放
      this.actionFallback = window.setTimeout(
        () => this.completeAction(entry),
        Math.max(1000, ((duration + 2) * 1000) / this.speed)
      )
      return { name, duration }
    } catch (error) {
      console.warn(`[pet] spine action ${name} failed`, error)
      return null
    }
  }

  private completeAction(entry: SpineRuntime): void {
    if (entry !== this.currentEntry || !this.acting) return
    this.clearActionFallback()
    this.acting = false
    this.currentEntry = null
    this.playIdle()
    this.updateVisibleRect()
    this.onActionComplete?.()
  }

  private clearActionFallback(): void {
    if (this.actionFallback !== null) {
      window.clearTimeout(this.actionFallback)
      this.actionFallback = null
    }
  }

  fit(options: FitOptions): void {
    const spine = this.ensureRuntime()
    if (!this.renderer || !this.skeleton) return
    this.fitState = options
    this.renderer.resize(1)

    const width = this.canvas.width
    const height = this.canvas.height
    if (!width || !height) return
    const cssWidth = this.canvas.clientWidth || options.width || width
    const dpr = width / Math.max(1, cssWidth)

    const bounds = this.worldBounds()
    if (!bounds) {
      this.renderer.camera.position.set(0, 0, 0)
      this.renderer.camera.zoom = Math.max(40, 300 / Math.max(width, height))
      this.renderer.camera.update()
      this.renderOnce()
      return
    }

    const fitWidth = options.desktopMode ? 0.98 : 0.88
    const fitHeight = options.desktopMode ? 0.99 : 0.88
    const baseZoom = Math.max(bounds.w / (width * fitWidth), bounds.h / (height * fitHeight))
    const zoom = baseZoom / Math.max(0.05, options.scale)
    const centerX = bounds.x + bounds.w / 2
    const centerY = bounds.y + bounds.h / 2

    let targetX: number
    let targetY: number
    if (options.desktopMode) {
      targetX = cssWidth * (0.5 + options.offsetX / 100) * dpr
      targetY = (this.canvas.clientHeight || options.height) * (0.7 + options.offsetY / 100) * dpr
    } else {
      targetX = width / 2
      targetY = height - 2 * dpr - (bounds.h / zoom) / 2
    }

    const camera = this.renderer.camera
    camera.zoom = zoom
    camera.position.x = centerX - (targetX - width / 2) * zoom
    camera.position.y = centerY + (targetY - height / 2) * zoom
    camera.update()

    this.renderOnce()
    this.updateVisibleRect()
    this.scheduleRefine()
  }

  getVisibleScreenRect(): Rect | null {
    return this.visibleRect ? { ...this.visibleRect } : null
  }

  getDebugInfo(): Record<string, unknown> | null {
    if (!this.renderer || !this.skeleton) return null
    const camera = this.renderer.camera
    return {
      zoom: camera.zoom,
      position: { x: camera.position.x, y: camera.position.y },
      width: this.canvas.width,
      height: this.canvas.height,
      cssWidth: this.canvas.clientWidth,
      cssHeight: this.canvas.clientHeight,
      bounds: this.worldBounds(),
      speed: this.speed
    }
  }

  setRunning(running: boolean): void {
    if (running === this.running) return
    this.running = running
    if (running) {
      this.lastTickAt = 0
      this.fpsWindowStart = performance.now()
      this.fpsFrames = 0
      this.raf = window.requestAnimationFrame(this.frame)
    } else if (this.raf) {
      window.cancelAnimationFrame(this.raf)
      this.raf = 0
    }
  }

  setTargetFps(fps: number): void {
    this.fpsCap = clampFps(fps)
  }

  setIdleFps(fps: number): void {
    if (!Number.isFinite(fps)) return
    this.idleFps = Math.max(MIN_FPS, Math.min(MAX_FPS, fps))
  }

  setDprCap(cap: number): void {
    const normalized = Math.max(1, cap)
    if (this.dprCap === normalized) return
    this.dprCap = normalized
    if (!this.renderer) return
    try {
      // Spine 运行时按 devicePixelRatio 设置画布尺寸，这里通过上限重新计算
      this.renderer.resize(1)
      if (this.fitState) this.fit(this.fitState)
      else this.renderOnce()
    } catch (error) {
      console.warn('[pet] spine 分辨率调整失败', error)
    }
  }

  setSpeed(value: number): void {
    if (!Number.isFinite(value)) return
    this.speed = Math.round(Math.min(10, Math.max(0.1, value)) * 10) / 10
  }

  unload(): void {
    this.setRunning(false)
    this.releaseModel()
    this.visibleRect = null
  }

  dispose(): void {
    this.unload()
    if (this.refineTimer !== null) {
      window.clearTimeout(this.refineTimer)
      this.refineTimer = null
    }
    try {
      this.renderer?.dispose?.()
    } catch {
      // 忽略释放失败
    }
    this.renderer = null
  }

  private releaseModel(): void {
    this.clearActionFallback()
    this.state = null
    this.stateData = null
    this.skeleton = null
    this.skeletonData = null
    this.idleEntry = null
    this.currentEntry = null
    this.acting = false
    this.idleName = null
    this.actionNames = []
    this.lastActionName = null
    for (const texture of this.textures) {
      try {
        texture.dispose?.()
      } catch {
        // 忽略释放失败
      }
    }
    this.textures = []
  }

  private frame = (): void => {
    this.raf = window.requestAnimationFrame(this.frame)
    if (!this.running || !this.state || !this.skeleton) return

    const now = performance.now()
    const targetFps = this.acting ? this.fpsCap : Math.min(this.idleFps, this.fpsCap)
    if (this.lastTickAt && now - this.lastTickAt < 1000 / targetFps - 0.6) return
    // 先按真实时间限幅，再乘播放速度，避免高倍速被削平
    let delta = this.lastTickAt ? Math.min(0.1, (now - this.lastTickAt) / 1000) : 0
    delta *= this.speed
    this.lastTickAt = now
    this.sampleFps(now)

    try {
      this.state.update(delta)
      this.state.apply(this.skeleton)
      const spine = this.runtime
      this.skeleton.updateWorldTransform(spine?.Physics ? spine.Physics.none : 0)
    } catch (error) {
      console.warn('[pet] spine update failed', error)
    }
    this.renderOnce()

    if (now - this.boundsSampleAt > 500) {
      this.boundsSampleAt = now
      this.updateVisibleRect()
    }
  }

  private sampleFps(now: number): void {
    this.fpsFrames += 1
    const elapsed = now - this.fpsWindowStart
    if (elapsed < 1200) return
    const actual = (this.fpsFrames * 1000) / elapsed
    if (this.acting && actual < this.fpsCap - 5 && this.fpsCap > MIN_ACTION_FPS) {
      const stepped = Math.max(MIN_ACTION_FPS, Math.floor(actual / 15) * 15)
      this.fpsCap = Math.max(MIN_ACTION_FPS, Math.min(this.fpsCap - 15, stepped))
      console.log(`[pet] spine fps ${actual.toFixed(1)} -> cap ${this.fpsCap}`)
    }
    this.fpsWindowStart = now
    this.fpsFrames = 0
  }

  private renderOnce(): void {
    if (!this.renderer || !this.skeleton || !this.gl) return
    try {
      this.gl.clearColor(0, 0, 0, 0)
      this.gl.clear(this.gl.COLOR_BUFFER_BIT)
      this.renderer.begin()
      this.renderer.drawSkeleton(this.skeleton, this.pma)
      this.renderer.end()
    } catch (error) {
      console.warn('[pet] spine render failed', error)
    }
  }

  private worldBounds(): WorldBounds | null {
    const spine = this.runtime
    if (!spine || !this.skeleton) return null
    try {
      this.skeleton.updateWorldTransform(spine.Physics ? spine.Physics.none : 0)
      const offset = new spine.Vector2()
      const size = new spine.Vector2()
      this.skeleton.getBounds(offset, size, [])
      if (!(size.x > 0) || !(size.y > 0) || !Number.isFinite(size.x) || !Number.isFinite(size.y)) {
        return null
      }
      return { x: offset.x, y: offset.y, w: size.x, h: size.y }
    } catch {
      return null
    }
  }

  private updateVisibleRect(): void {
    if (!this.renderer || !this.skeleton) return
    const width = this.canvas.width
    const height = this.canvas.height
    const cssWidth = this.canvas.clientWidth
    if (!width || !height || !cssWidth) return
    const dpr = width / cssWidth
    const bounds = this.worldBounds()
    if (!bounds) return
    const camera = this.renderer.camera
    const zoom = camera.zoom || 1
    const left = (bounds.x - camera.position.x) / zoom + width / 2
    const right = (bounds.x + bounds.w - camera.position.x) / zoom + width / 2
    const top = (camera.position.y - (bounds.y + bounds.h)) / zoom + height / 2
    const bottom = (camera.position.y - bounds.y) / zoom + height / 2
    if (![left, right, top, bottom].every(Number.isFinite)) return
    if (right <= left || bottom <= top) return
    this.visibleRect = {
      x: left / dpr,
      y: top / dpr,
      width: (right - left) / dpr,
      height: (bottom - top) / dpr
    }
  }

  private scheduleRefine(): void {
    if (this.refineTimer !== null) window.clearTimeout(this.refineTimer)
    this.refineTimer = window.setTimeout(() => {
      this.refineTimer = null
      this.refineWithAlpha()
    }, 320)
  }

  // 只在取景后执行一次，用真实 alpha 范围修正骨架 bounds 的偏差，动画循环里不读像素
  private refineWithAlpha(): void {
    const options = this.fitState
    if (!options || !this.renderer || !this.skeleton || !this.gl || this.acting) return
    if (options.scale > 1.01) return
    const width = this.canvas.width
    const height = this.canvas.height
    if (!width || !height) return
    if (this.canvas.clientWidth < 50 || this.canvas.clientHeight < 50) return

    let box = this.alphaBoundingBox()
    if (!box) return
    // 像素读取异常时会得到极小的包围盒，避免把相机放大到失控
    if (box.w * box.h < width * height * 0.02) return
    // 底部对齐时 alpha 本就贴着画布底边，只检查左右和顶部是否被裁切
    if (box.x <= 2 || box.x + box.w >= width - 3 || box.y + box.h >= height - 3) {
      return
    }

    const camera = this.renderer.camera
    const fitWidth = options.desktopMode ? 0.98 : 0.88
    const fitHeight = options.desktopMode ? 0.99 : 0.88

    for (let attempt = 0; attempt < 2; attempt++) {
      const scale = Math.min((width * fitWidth) / box.w, (height * fitHeight) / box.h)
      if (!Number.isFinite(scale) || scale <= 0) return
      if (scale < 0.5 || scale > 2) {
        console.warn(`[pet] spine alpha refine skipped: scale=${scale.toFixed(3)}`)
        return
      }
      if (Math.abs(scale - 1) > 0.02) {
        console.log(
          `[pet] spine alpha refine zoom=${camera.zoom.toFixed(3)} scale=${scale.toFixed(3)} box=${box.x},${box.y},${box.w},${box.h} canvas=${width}x${height}`
        )
        camera.zoom /= scale
        camera.update()
        this.renderOnce()
        const next = this.alphaBoundingBox()
        if (!next) return
        box = next
      }

      const cssWidth = this.canvas.clientWidth || options.width
      const dpr = width / Math.max(1, cssWidth)
      let targetX: number
      let targetY: number
      if (options.desktopMode) {
        targetX = cssWidth * (0.5 + options.offsetX / 100) * dpr
        targetY = (this.canvas.clientHeight || options.height) * (0.7 + options.offsetY / 100) * dpr
      } else {
        targetX = width / 2
        targetY = height - 2 * dpr - box.h / 2
      }
      const centerX = box.x + box.w / 2
      const centerY = height - box.y - box.h / 2
      const dx = centerX - targetX
      const dy = centerY - targetY
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) break
      camera.position.x += dx * camera.zoom
      camera.position.y -= dy * camera.zoom
      camera.update()
      this.renderOnce()
      const next = this.alphaBoundingBox()
      if (!next) break
      if (next.x <= 2 || next.x + next.w >= width - 3 || next.y + next.h >= height - 3) {
        break
      }
      box = next
    }

    this.updateVisibleRect()
    this.onLayoutChanged?.()
  }

  private alphaBoundingBox(): { x: number; y: number; w: number; h: number } | null {
    const gl = this.gl
    const width = this.canvas.width
    const height = this.canvas.height
    if (!gl || !width || !height) return null
    const pixels = new Uint8Array(width * height * 4)
    try {
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    } catch {
      return null
    }
    const columns = new Float64Array(width)
    const rows = new Float64Array(height)
    let total = 0
    for (let y = 0; y < height; y += 2) {
      const rowBase = y * width * 4
      for (let x = 0; x < width; x += 2) {
        if (pixels[rowBase + x * 4 + 3] > 10) {
          columns[x] += 1
          rows[y] += 1
          total += 1
        }
      }
    }
    if (total < 12) return null
    const range = (values: Float64Array, size: number): [number, number] | null => {
      let sum = 0
      for (let i = 0; i < size; i++) sum += values[i]
      if (sum <= 0) return null
      let acc = 0
      let start = -1
      let end = -1
      for (let i = 0; i < size; i++) {
        acc += values[i]
        if (start < 0 && acc >= sum * 0.01) start = i
        if (acc >= sum * 0.99) {
          end = i
          break
        }
      }
      if (start < 0) start = 0
      if (end < 0) end = size - 1
      return [start, Math.max(start, end)]
    }
    const rx = range(columns, width)
    const ry = range(rows, height)
    if (!rx || !ry) return null
    const x0 = Math.max(0, rx[0] - 2)
    const x1 = Math.min(width - 1, rx[1] + 2)
    const y0 = Math.max(0, ry[0] - 2)
    const y1 = Math.min(height - 1, ry[1] + 2)
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
  }
}
