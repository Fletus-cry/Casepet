import { Application, Sprite, Texture, Ticker } from 'pixi.js'
import { Live2DModel, MotionPriority } from 'pixi-live2d-display/cubism4'
import type {
  AutoPlayState,
  ImportResult,
  ModelInfo,
  ModelKind,
  PerformanceMode,
  Rect,
  ThemeConfig,
  WallpaperInfo,
  WallpaperLibrarySnapshot
} from '../../shared/types'
import {
  BUILTIN_WALLPAPER_REGISTRY,
  MAX_WALLPAPER_SLOTS,
  TIMEZONE_OPTIONS,
  createDefaultDynamicWallpaper,
  duplicateSlotTimes,
  formatClockTime,
  minutesInTimezone,
  parseClockTime,
  resolveSlot,
  resolveSlotIndex,
  type DynamicWallpaperConfig,
  type DynamicWallpaperActionResult,
  type DynamicWallpaperState,
  type StandaloneWallpaperMode,
  type WallpaperImage,
  type WallpaperRegistry,
  type WallpaperSlot
} from '../../shared/wallpapers'
import {
  AUTOPLAY_MAX_SECONDS,
  AUTOPLAY_MIN_SECONDS,
  DEFAULT_SPEED,
  SCALE_MAX,
  SCALE_MIN,
  SCALE_STEP,
  SPEED_MAX,
  SPEED_MIN
} from '../../shared/types'
import { SpineRenderer } from './spine-renderer'
import './style.css'

Live2DModel.registerTicker(Ticker)

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!
const spineCanvas = document.querySelector<HTMLCanvasElement>('#spine-stage')!
const statusEl = document.querySelector<HTMLDivElement>('#status')!
const importerEl = document.querySelector<HTMLElement>('#importer')!
const inputEl = document.querySelector<HTMLInputElement>('#model-input')!
const importBtn = document.querySelector<HTMLButtonElement>('#import-btn')!
const localFileBtn = document.querySelector<HTMLButtonElement>('#local-file-btn')!
const localFolderBtn = document.querySelector<HTMLButtonElement>('#local-folder-btn')!
const closeBtn = document.querySelector<HTMLButtonElement>('#close-importer')!
const messageEl = document.querySelector<HTMLParagraphElement>('#importer-msg')!
const optionsEl = document.querySelector<HTMLElement>('#options-panel')!
const closeOptionsBtn = document.querySelector<HTMLButtonElement>('#close-options')!
const scaleSlider = document.querySelector<HTMLInputElement>('#scale-slider')!
const scaleValueEl = document.querySelector<HTMLSpanElement>('#scale-value')!
const scaleMinusBtn = document.querySelector<HTMLButtonElement>('#scale-minus')!
const scalePlusBtn = document.querySelector<HTMLButtonElement>('#scale-plus')!
const desktopModeEl = document.querySelector<HTMLInputElement>('#desktop-mode')!
const visibleToggleEl = document.querySelector<HTMLInputElement>('#visible-toggle')!
const offsetXSlider = document.querySelector<HTMLInputElement>('#offset-x')!
const offsetYSlider = document.querySelector<HTMLInputElement>('#offset-y')!
const offsetXValueEl = document.querySelector<HTMLSpanElement>('#offset-x-value')!
const offsetYValueEl = document.querySelector<HTMLSpanElement>('#offset-y-value')!
const offsetXMinusBtn = document.querySelector<HTMLButtonElement>('#offset-x-minus')!
const offsetXPlusBtn = document.querySelector<HTMLButtonElement>('#offset-x-plus')!
const offsetYMinusBtn = document.querySelector<HTMLButtonElement>('#offset-y-minus')!
const offsetYPlusBtn = document.querySelector<HTMLButtonElement>('#offset-y-plus')!
const speedSlider = document.querySelector<HTMLInputElement>('#speed-slider')!
const speedValueEl = document.querySelector<HTMLSpanElement>('#speed-value')!
const speedMinusBtn = document.querySelector<HTMLButtonElement>('#speed-minus')!
const speedPlusBtn = document.querySelector<HTMLButtonElement>('#speed-plus')!
const modelSelectEl = document.querySelector<HTMLDivElement>('#model-select')!
const modelSelectLabelEl = document.querySelector<HTMLSpanElement>('#model-select-label')!
const modelMenuEl = document.querySelector<HTMLDivElement>('#model-menu')!
const modelMenuListEl = document.querySelector<HTMLDivElement>('#model-menu-list')!
const modelMenuPendingEl = document.querySelector<HTMLSpanElement>('#model-menu-pending')!
const modelUseBtn = document.querySelector<HTMLButtonElement>('#model-use-btn')!
const modelManageBtn = document.querySelector<HTMLButtonElement>('#model-manage-btn')!
const modelContextMenuEl = document.querySelector<HTMLDivElement>('#model-context-menu')!
const modelDeleteActionEl = document.querySelector<HTMLButtonElement>('#model-delete-action')!
const managerEl = document.querySelector<HTMLDivElement>('#model-manager')!
const managerCloseBtn = document.querySelector<HTMLButtonElement>('#manager-close')!
const managerCancelBtn = document.querySelector<HTMLButtonElement>('#manager-cancel')!
const managerSelectAllEl = document.querySelector<HTMLInputElement>('#manager-select-all')!
const managerListEl = document.querySelector<HTMLDivElement>('#manager-list')!
const managerStatusEl = document.querySelector<HTMLParagraphElement>('#manager-status')!
const managerExportBtn = document.querySelector<HTMLButtonElement>('#manager-export')!
const managerDeleteBtn = document.querySelector<HTMLButtonElement>('#manager-delete')!
const confirmDialogEl = document.querySelector<HTMLDivElement>('#confirm-dialog')!
const confirmDetailEl = document.querySelector<HTMLParagraphElement>('#confirm-detail')!
const confirmCancelBtn = document.querySelector<HTMLButtonElement>('#confirm-cancel')!
const confirmDeleteBtn = document.querySelector<HTMLButtonElement>('#confirm-delete')!
const brandVersionEl = document.querySelector<HTMLSpanElement>('#brand-version')!
const modelNameInput = document.querySelector<HTMLInputElement>('#model-name-input')!
const modelRenameBtn = document.querySelector<HTMLButtonElement>('#model-rename-btn')!
const optionsResetBtn = document.querySelector<HTMLButtonElement>('#options-reset')!
const optionsRefreshBtn = document.querySelector<HTMLButtonElement>('#options-refresh')!
const batchFolderBtn = document.querySelector<HTMLButtonElement>('#batch-folder-btn')!
const batchFilesBtn = document.querySelector<HTMLButtonElement>('#batch-files-btn')!
const optionsOpenModelsBtn =
  document.querySelector<HTMLButtonElement>('#options-open-models')!
const autoPlayToggleEl = document.querySelector<HTMLInputElement>('#autoplay-toggle')!
const autoPlayRandomEl = document.querySelector<HTMLInputElement>('#autoplay-random')!
const autoPlayIntervalEl = document.querySelector<HTMLInputElement>('#autoplay-interval')!
const autoPlayMinEl = document.querySelector<HTMLInputElement>('#autoplay-min')!
const autoPlayMaxEl = document.querySelector<HTMLInputElement>('#autoplay-max')!
const autoPlayRandomRowEl =
  document.querySelector<HTMLDivElement>('#autoplay-random-row')!
const themeDialogEl = document.querySelector<HTMLDivElement>('#theme-dialog')!
const themeBackgroundEl = document.querySelector<HTMLInputElement>('#theme-background')!
const themeAccentEl = document.querySelector<HTMLInputElement>('#theme-accent')!
const themeOpacityEl = document.querySelector<HTMLInputElement>('#theme-opacity')!
const themeOpacityValueEl =
  document.querySelector<HTMLSpanElement>('#theme-opacity-value')!
const themeCloseBtn = document.querySelector<HTMLButtonElement>('#theme-close')!
const themeResetBtn = document.querySelector<HTMLButtonElement>('#theme-reset')!
const themeDoneBtn = document.querySelector<HTMLButtonElement>('#theme-done')!
const themeWallpapersEl = document.querySelector<HTMLDivElement>('#theme-wallpapers')!
const themeWallpaperRefreshBtn =
  document.querySelector<HTMLButtonElement>('#theme-wallpaper-refresh')!
const themeWallpaperMoreBtn =
  document.querySelector<HTMLButtonElement>('#theme-wallpaper-more')!
const themeWallpaperStatusEl =
  document.querySelector<HTMLParagraphElement>('#theme-wallpaper-status')!
const optionsOpenThemeBtn =
  document.querySelector<HTMLButtonElement>('#options-open-theme')!
const dynamicEntryBtn =
  document.querySelector<HTMLButtonElement>('#dynamic-wallpaper-entry')!
const dynamicEntryThumb =
  document.querySelector<HTMLImageElement>('#dynamic-entry-thumb')!
const dynamicEntryState =
  document.querySelector<HTMLSpanElement>('#dynamic-entry-state')!
const dynamicEntryDesc =
  document.querySelector<HTMLSpanElement>('#dynamic-entry-desc')!
const dynamicEntryAxis =
  document.querySelector<HTMLSpanElement>('#dynamic-entry-axis')!
const dynamicEnabledEl = document.querySelector<HTMLInputElement>('#dynamic-enabled')!
const dynamicPreviewImgEl =
  document.querySelector<HTMLImageElement>('#dynamic-preview-img')!
const dynamicPreviewTagEl =
  document.querySelector<HTMLSpanElement>('#dynamic-preview-tag')!
const dynamicSubtitleEl =
  document.querySelector<HTMLParagraphElement>('#dynamic-subtitle')!
const dynamicAxisEl = document.querySelector<HTMLDivElement>('#dynamic-axis')!
const dynamicPreviewBtn =
  document.querySelector<HTMLButtonElement>('#dynamic-preview-btn')!
const dynamicApplyBtn = document.querySelector<HTMLButtonElement>('#dynamic-apply-btn')!
const dynamicRestoreBtn =
  document.querySelector<HTMLButtonElement>('#dynamic-restore-btn')!
const dynamicFolderBtn =
  document.querySelector<HTMLButtonElement>('#dynamic-folder-btn')!
const dynamicSettingsToggle =
  document.querySelector<HTMLButtonElement>('#dynamic-settings-toggle')!
const dynamicSettingsBody =
  document.querySelector<HTMLDivElement>('#dynamic-settings-body')!
const dynamicSlotsEl = document.querySelector<HTMLDivElement>('#dynamic-slots')!
const dynamicSlotAddBtn =
  document.querySelector<HTMLButtonElement>('#dynamic-slot-add')!
const dynamicGroupEl = document.querySelector<HTMLSelectElement>('#dynamic-group')!
const dynamicGroupApplyBtn =
  document.querySelector<HTMLButtonElement>('#dynamic-group-apply')!
const dynamicTransitionEl =
  document.querySelector<HTMLInputElement>('#dynamic-transition')!
const dynamicTransitionValueEl =
  document.querySelector<HTMLSpanElement>('#dynamic-transition-value')!
const dynamicTimezoneEl =
  document.querySelector<HTMLSelectElement>('#dynamic-timezone')!
const dynamicStandaloneEl =
  document.querySelector<HTMLSelectElement>('#dynamic-standalone')!
const dynamicStatusEl = document.querySelector<HTMLParagraphElement>('#dynamic-status')!
const previewDialogEl = document.querySelector<HTMLDivElement>('#wallpaper-preview')!
const previewCaptionEl =
  document.querySelector<HTMLParagraphElement>('#preview-caption')!
const previewLayers = Array.from(
  document.querySelectorAll<HTMLDivElement>('.preview-layer')
)
const previewImgA = document.querySelector<HTMLImageElement>('#preview-img-a')!
const previewImgB = document.querySelector<HTMLImageElement>('#preview-img-b')!
const previewTimeEl = document.querySelector<HTMLInputElement>('#preview-time')!
const previewClockEl = document.querySelector<HTMLSpanElement>('#preview-clock')!
const previewSlotEl = document.querySelector<HTMLSpanElement>('#preview-slot')!
const previewNowBtn = document.querySelector<HTMLButtonElement>('#preview-now')!
const previewOpenBtn = document.querySelector<HTMLButtonElement>('#preview-open')!
const previewCloseBtn = document.querySelector<HTMLButtonElement>('#preview-close')!
const previewDoneBtn = document.querySelector<HTMLButtonElement>('#preview-done')!
const performanceModesEl = document.querySelector<HTMLDivElement>('#performance-modes')!
const performanceHintEl = document.querySelector<HTMLParagraphElement>('#performance-hint')!
const autoLaunchEl = document.querySelector<HTMLInputElement>('#auto-launch')!

const isDesktopMode = new URLSearchParams(location.search).get('desktop') === '1'
const optionsMode = new URLSearchParams(location.search).get('options') === '1'
if (isDesktopMode) document.body.classList.add('desktop-mode')
if (optionsMode) document.body.classList.add('options-mode')

interface PerformancePreset {
  idleFps: number
  maxFps: number
  dprCap: number
  hint: string
}

const PERFORMANCE_PRESETS: Record<PerformanceMode, PerformancePreset> = {
  eco: {
    idleFps: 15,
    maxFps: 60,
    dprCap: 1,
    hint: '省电：待机 15 FPS，动作最高 60 FPS'
  },
  balanced: {
    idleFps: 24,
    maxFps: 90,
    dprCap: 1.25,
    hint: '平衡：待机 24 FPS，动作最高 90 FPS'
  },
  smooth: {
    idleFps: 30,
    maxFps: 144,
    dprCap: 1.25,
    hint: '流畅：待机 30 FPS，动作最高 144 FPS'
  }
}

let performanceMode: PerformanceMode = 'eco'
let idleFpsLimit = PERFORMANCE_PRESETS.eco.idleFps
let maxFpsLimit = PERFORMANCE_PRESETS.eco.maxFps

function effectiveDpr(): number {
  const cap = PERFORMANCE_PRESETS[performanceMode].dprCap
  return Math.max(1, Math.min(window.devicePixelRatio || 1, cap))
}

const app = new Application({
  view: canvas,
  backgroundAlpha: 0,
  // 桌面模式关闭抗锯齿以换帧率，但不再降低渲染分辨率
  antialias: !isDesktopMode,
  autoDensity: true,
  // 按性能模式限制最大 DPR，避免高分屏上像素量过大
  resolution: effectiveDpr(),
  resizeTo: window
})

type PetState = 'loading' | 'idle' | 'acting' | 'empty'

type DrawableRow = {
  index: number
  id: string
  vertexCount: number
  indexCount: number
  drawOrder: number
  visible: boolean | undefined
  opacity: number | undefined
  maskCount: number
}

const BASE_WINDOW_WIDTH = 420
const BASE_WINDOW_HEIGHT = 620
const MIN_ACTION_FPS = 30
const MAX_FPS = 144
let activeFpsLimit = maxFpsLimit
let fpsSampleStartedAt = performance.now()
let fpsSampleFrames = 0

function applyTickerFps(): void {
  const cap =
    state === 'acting'
      ? Math.max(MIN_ACTION_FPS, Math.min(maxFpsLimit, activeFpsLimit))
      : idleFpsLimit
  app.ticker.maxFPS = cap
  // Live2D 的动作更新挂在 Ticker.shared 上，需要同步限速
  Ticker.shared.maxFPS = cap
}

function resetFpsSample(): void {
  fpsSampleStartedAt = performance.now()
  fpsSampleFrames = 0
}

function syncTickerRate(): void {
  if (document.hidden) {
    app.ticker.stop()
    spine?.setRunning(false)
    return
  }
  if (activeKind === 'image') {
    app.ticker.stop()
    spine?.setRunning(false)
    return
  }
  if (activeKind === 'spine') {
    app.ticker.stop()
    if (spine) {
      spine.setTargetFps(
        state === 'acting' ? Math.max(MIN_ACTION_FPS, activeFpsLimit) : idleFpsLimit
      )
      spine.setIdleFps(idleFpsLimit)
      spine.setRunning(true)
    }
    return
  }
  spine?.setRunning(false)
  if (!app.ticker.started) app.ticker.start()
  applyTickerFps()
}

// 用实际渲染帧率做闭环：动作播放时不高于模式上限，实测跟不上就逐级降到 30 为止。
function monitorTickerFps(): void {
  fpsSampleFrames += 1
  const now = performance.now()
  const elapsed = now - fpsSampleStartedAt
  if (elapsed < 1200) return
  const actual = (fpsSampleFrames * 1000) / elapsed
  if (state === 'acting' && actual < activeFpsLimit - 5 && activeFpsLimit > MIN_ACTION_FPS) {
    const stepped = Math.max(MIN_ACTION_FPS, Math.floor(actual / 15) * 15)
    const next = Math.max(
      MIN_ACTION_FPS,
      Math.min(activeFpsLimit - 15, stepped, maxFpsLimit)
    )
    console.log(`[pet] fps ${actual.toFixed(1)} -> cap ${next}`)
    activeFpsLimit = next
    applyTickerFps()
  }
  resetFpsSample()
}

function applyRendererResolution(): void {
  const dpr = effectiveDpr()
  if (Math.abs((app.renderer.resolution || 1) - dpr) < 0.01) return
  try {
    app.renderer.resolution = dpr
    app.renderer.resize(app.screen.width, app.screen.height)
    fitModel()
  } catch (error) {
    console.warn('[pet] 调整渲染分辨率失败', error)
  }
}

function updatePerformanceUI(): void {
  const buttons = performanceModesEl.querySelectorAll<HTMLButtonElement>('.perf-option')
  for (const button of buttons) {
    const active = button.dataset.mode === performanceMode
    button.classList.toggle('active', active)
    button.setAttribute('aria-checked', String(active))
  }
  performanceHintEl.textContent = PERFORMANCE_PRESETS[performanceMode].hint
}

function applyPerformanceMode(mode: PerformanceMode, syncUI = true): void {
  performanceMode = PERFORMANCE_PRESETS[mode] ? mode : 'eco'
  const preset = PERFORMANCE_PRESETS[performanceMode]
  idleFpsLimit = preset.idleFps
  maxFpsLimit = preset.maxFps
  activeFpsLimit = maxFpsLimit
  if (syncUI) updatePerformanceUI()
  spine?.setDprCap(preset.dprCap)
  applyRendererResolution()
  syncTickerRate()
  applyTickerFps()
}

app.ticker.add(monitorTickerFps)
app.ticker.maxFPS = idleFpsLimit

let model: Live2DModel | null = null
let activeKind: ModelKind = 'live2d'
let spine: SpineRenderer | null = null
let imageSprite: Sprite | null = null
let lastDrawableDump: DrawableRow[] | null = null
let motionGroups: Record<string, unknown[]> = {}
let idleGroup: string | null = null
let state: PetState = 'loading'
let scaleMultiplier = 1
let normalScale = 1
let playbackSpeed = DEFAULT_SPEED
let pendingDeleteModelId: string | null = null
let confirmResolver: ((ok: boolean) => void) | null = null
let baseModelWidth = 1000
let baseModelHeight = 1000
let actionToken = 0
let actionTimer: number | null = null
let actionStartedAt = 0
let statusTimer: number | null = null
let busy = false
let modelLoadToken = 0
let dragging = false
let dragFrame = 0
let pendingDragPoint: { x: number; y: number } | null = null
let desktopModeEnabled = false
let desktopOffsetX = 0
let desktopOffsetY = 0
let availableModels: ModelInfo[] = []
let activeModelId = ''
let pendingModelId = ''
let autoPlayState: AutoPlayState = {
  enabled: false,
  random: false,
  interval: 60,
  minInterval: 30,
  maxInterval: 120
}
let autoPlayPushTimer: number | null = null
let regionTimer: number | null = null
let scaleApplyTimer: number | null = null
let offsetApplyTimer: number | null = null
let lastRegionKey = ''

const pointer = {
  active: false,
  id: -1,
  startX: 0,
  startY: 0,
  screenX: 0,
  screenY: 0,
  moved: false
}

const smokeMode = new URLSearchParams(location.search).get('smoke') === '1'
const debugDump = new URLSearchParams(location.search).get('dump') === '1'
const showBones = new URLSearchParams(location.search).get('bones') === 'show'

let debugEl: HTMLPreElement | null = null
if (smokeMode) {
  debugEl = document.createElement('pre')
  debugEl.style.cssText =
    'position:fixed;left:4px;top:4px;z-index:99999;margin:0;padding:4px 6px;background:rgba(0,0,0,.75);color:#7CFC00;font:12px/1.4 Consolas,monospace;white-space:pre;pointer-events:none;'
  document.body.appendChild(debugEl)
}

function setDebug(text: string): void {
  if (debugEl) debugEl.textContent = text
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function dumpDrawables(core: any): void {
  if (!core) {
    console.warn('[pet] drawable dump skipped: no coreModel')
    return
  }
  const count = typeof core.getDrawableCount === 'function' ? core.getDrawableCount() : 0
  const renderOrders: Int32Array | undefined = core.getDrawableRenderOrders?.()
  const maskCounts: Int32Array | undefined = core.getDrawableMaskCounts?.()
  const rows: DrawableRow[] = []

  for (let index = 0; index < count; index++) {
    rows.push({
      index,
      id: String(core.getDrawableId?.(index) ?? ''),
      vertexCount: core.getDrawableVertexCount?.(index) ?? -1,
      indexCount: core.getDrawableVertexIndexCount?.(index) ?? -1,
      drawOrder: renderOrders?.[index] ?? -1,
      visible: core.getDrawableDynamicFlagIsVisible?.(index),
      opacity: core.getDrawableOpacity?.(index),
      maskCount: maskCounts?.[index] ?? -1
    })
  }

  lastDrawableDump = rows
  console.log(`[pet] drawable dump count=${count}`)
  for (const row of rows) {
    console.log(`[drawable] ${JSON.stringify(row)}`)
  }

  const bones = rows.filter((row) => /^bone\d*$/i.test(row.id))
  console.log(`[pet] bone 占位块 ${bones.length} 个`)
  for (const row of bones) {
    const uvs = core.getDrawableVertexUvs?.(row.index)
    console.log(
      `[bone] ${JSON.stringify({
        ...row,
        uvs: uvs ? Array.from(uvs as Float32Array) : []
      })}`
    )
  }
}

if (debugDump) {
  ;(window as any).__petDump = () => lastDrawableDump
}

function ensureBoneFilter(instance: Live2DModel): void {
  const core = (instance.internalModel as any)?.coreModel
  if (!core || core.__petBoneChecked) return
  core.__petBoneChecked = true

  const count = typeof core.getDrawableCount === 'function' ? core.getDrawableCount() : 0
  const boneSet = new Set<number>()
  for (let index = 0; index < count; index++) {
    const id = String(core.getDrawableId?.(index) ?? '')
    if (/^bone\d*$/i.test(id)) boneSet.add(index)
  }

  console.log(`[pet] bone 占位块 ${boneSet.size} 个`)
  if (!boneSet.size) return
  if (typeof core.getDrawableDynamicFlagIsVisible !== 'function') {
    console.warn('[pet] 当前 coreModel 不支持可见性过滤')
    return
  }

  const originalVisible = core.getDrawableDynamicFlagIsVisible.bind(core)
  core.getDrawableDynamicFlagIsVisible = (index: number) =>
    boneSet.has(index) ? false : originalVisible(index)
}

function installBoneFilter(instance: Live2DModel): void {
  if (showBones) {
    console.log('[pet] bone 占位块过滤已关闭 (?bones=show)')
    return
  }
  if ((instance as any).__petBoneUpdatePatched) return
  ;(instance as any).__petBoneUpdatePatched = true

  const originalUpdate = instance.update.bind(instance)
  ;(instance as any).update = (dt: number) => {
    ensureBoneFilter(instance)
    originalUpdate(dt)
  }
  ensureBoneFilter(instance)
}

function showStatus(message: string, sticky = false, duration = 2400): void {
  statusEl.textContent = message
  statusEl.classList.add('show')
  scheduleDesktopRegion()
  if (statusTimer) window.clearTimeout(statusTimer)
  if (!sticky) {
    statusTimer = window.setTimeout(() => hideStatus(), duration)
  }
}

function hideStatus(): void {
  statusEl.classList.remove('show')
  scheduleDesktopRegion()
}

function formatScale(scale: number): string {
  return `${Math.round(scale * 100)}%`
}

function updateScaleUI(): void {
  const percent = Math.round(scaleMultiplier * 100)
  scaleSlider.value = String(Math.min(500, Math.max(10, percent)))
  scaleValueEl.textContent = formatScale(scaleMultiplier)
}

function roundSpeed(value: number): number {
  return Math.round(value * 10) / 10
}

function clampSpeed(value: number): number {
  return roundSpeed(Math.min(SPEED_MAX, Math.max(SPEED_MIN, value)))
}

function formatSpeed(value: number): string {
  return Number.isInteger(value) ? `${value}x` : `${value.toFixed(1)}x`
}

function speedFromSlider(position: number): number {
  return position <= 10 ? position / 10 : position - 9
}

function sliderFromSpeed(speed: number): number {
  return speed <= 1 ? Math.round(speed * 10) : Math.round(speed) + 9
}

function updateSpeedUI(): void {
  speedSlider.value = String(sliderFromSpeed(playbackSpeed))
  speedValueEl.textContent = formatSpeed(playbackSpeed)
}

function applyPlaybackSpeed(): void {
  // Live2D 模型更新注册在 PIXI.Ticker.shared，与应用自身的 app.ticker 无关
  Ticker.shared.speed = playbackSpeed
  spine?.setSpeed(playbackSpeed)
}

function setPlaybackSpeed(value: number, persist: boolean): void {
  const next = clampSpeed(value)
  playbackSpeed = next
  applyPlaybackSpeed()
  updateSpeedUI()
  if (persist) void window.petAPI.setSpeed(next)
}

function stepPlaybackSpeed(direction: 1 | -1): void {
  const current = playbackSpeed
  const next =
    direction > 0
      ? current < 1
        ? Math.min(1, roundSpeed(current + 0.1))
        : Math.min(SPEED_MAX, current + 1)
      : current <= 1
        ? Math.max(SPEED_MIN, roundSpeed(current - 0.1))
        : Math.max(1, current - 1)
  setPlaybackSpeed(next, true)
}

function actionTimeoutMs(): number {
  // 慢速时动作实际耗时变长，兜底时间同步放大；快速时保持 12 秒
  return Math.max(12000, Math.ceil(12000 / playbackSpeed))
}

function formatOffset(value: number): string {
  return `${value > 0 ? '+' : ''}${Math.round(value)}%`
}

function updateOffsetUI(): void {
  offsetXSlider.value = String(desktopOffsetX)
  offsetYSlider.value = String(desktopOffsetY)
  offsetXValueEl.textContent = formatOffset(desktopOffsetX)
  offsetYValueEl.textContent = formatOffset(desktopOffsetY)
}

function clampAutoPlaySeconds(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.min(AUTOPLAY_MAX_SECONDS, Math.max(AUTOPLAY_MIN_SECONDS, Math.round(value)))
}

function normalizeAutoPlayUI(value: AutoPlayState): AutoPlayState {
  const minInterval = clampAutoPlaySeconds(value.minInterval, 30)
  return {
    enabled: Boolean(value.enabled),
    random: Boolean(value.random),
    interval: clampAutoPlaySeconds(value.interval, 60),
    minInterval,
    maxInterval: Math.max(minInterval, clampAutoPlaySeconds(value.maxInterval, 120))
  }
}

function updateAutoPlayUI(): void {
  autoPlayToggleEl.checked = autoPlayState.enabled
  autoPlayRandomEl.checked = autoPlayState.random
  autoPlayIntervalEl.value = String(autoPlayState.interval)
  autoPlayMinEl.value = String(autoPlayState.minInterval)
  autoPlayMaxEl.value = String(autoPlayState.maxInterval)
  autoPlayRandomRowEl.classList.toggle('hidden', !autoPlayState.random)
}

function pushAutoPlayState(): void {
  autoPlayState = normalizeAutoPlayUI({
    enabled: autoPlayToggleEl.checked,
    random: autoPlayRandomEl.checked,
    interval: Number(autoPlayIntervalEl.value),
    minInterval: Number(autoPlayMinEl.value),
    maxInterval: Number(autoPlayMaxEl.value)
  })
  updateAutoPlayUI()
  if (autoPlayPushTimer) window.clearTimeout(autoPlayPushTimer)
  autoPlayPushTimer = window.setTimeout(() => {
    autoPlayPushTimer = null
    void window.petAPI.setAutoPlay(autoPlayState)
  }, 200)
}

function applyOffsetValue(x: number, y: number): void {
  desktopOffsetX = Math.min(50, Math.max(-50, Math.round(x)))
  desktopOffsetY = Math.min(50, Math.max(-50, Math.round(y)))
  updateOffsetUI()
  fitModel()
  if (offsetApplyTimer) window.clearTimeout(offsetApplyTimer)
  offsetApplyTimer = window.setTimeout(() => {
    offsetApplyTimer = null
    void window.petAPI.setDesktopOffset(desktopOffsetX, desktopOffsetY)
  }, 80)
}

function activeCanvas(): HTMLCanvasElement {
  return activeKind === 'spine' ? spineCanvas : canvas
}

function modelKindTag(info: ModelInfo): string {
  if (info.kind === 'spine') return 'SPINE'
  if (info.kind === 'image') return 'IMAGE'
  return 'LIVE2D'
}

function modelLabel(info: ModelInfo): string {
  if (info.kind === 'image') return info.name
  return info.kind === 'spine' ? `${info.name} · Spine` : info.name
}

function closeModelMenu(): void {
  modelMenuEl.classList.add('hidden')
  modelSelectEl.setAttribute('aria-expanded', 'false')
}

function closeModelContextMenu(): void {
  modelContextMenuEl.classList.add('hidden')
  pendingDeleteModelId = null
}

function closeFloatingMenus(): void {
  closeModelMenu()
  closeModelContextMenu()
}

function pendingModelName(): string {
  const info = availableModels.find((model) => model.id === pendingModelId)
  return info ? `已选：${info.name}` : '未选择模型'
}

function syncModelMenuState(): void {
  const items = modelMenuListEl.querySelectorAll<HTMLButtonElement>('.model-menu-item')
  for (const item of items) {
    const id = item.dataset.modelId ?? ''
    item.classList.toggle('selected', id === pendingModelId)
    item.classList.toggle('active', id === activeModelId)
    item.setAttribute('aria-selected', String(id === pendingModelId))
  }
  modelMenuPendingEl.textContent = pendingModelName()
  modelUseBtn.disabled = !pendingModelId || pendingModelId === activeModelId
}

function ensurePendingModel(): void {
  if (!availableModels.some((model) => model.id === pendingModelId)) {
    pendingModelId = activeModelId || availableModels[0]?.id || ''
  }
}

function renderModelMenu(): void {
  modelMenuListEl.innerHTML = ''
  const importItem = document.createElement('button')
  importItem.type = 'button'
  importItem.className = 'model-menu-import'
  importItem.textContent = '＋ 导入模型…'
  importItem.addEventListener('click', () => {
    closeModelMenu()
    openImporter()
  })
  modelMenuListEl.appendChild(importItem)

  ensurePendingModel()

  if (!availableModels.length) {
    const empty = document.createElement('div')
    empty.className = 'model-menu-empty'
    empty.textContent = '暂无模型，请先导入'
    modelMenuListEl.appendChild(empty)
  } else {
    let lastPack = ''
    for (const info of availableModels) {
      if (info.packId && info.packId !== lastPack) {
        lastPack = info.packId
        const group = document.createElement('div')
        group.className = 'model-menu-group'
        group.textContent = `${info.packName ?? info.packId} · 角色包`
        modelMenuListEl.appendChild(group)
      } else if (!info.packId) {
        lastPack = ''
      }
      const item = document.createElement('button')
      item.type = 'button'
      item.className = 'model-menu-item'
      item.dataset.modelId = info.id
      if (info.thumbnailUrl) {
        const thumb = document.createElement('img')
        thumb.className = 'model-menu-thumb'
        thumb.src = info.thumbnailUrl
        thumb.alt = ''
        thumb.loading = 'lazy'
        item.appendChild(thumb)
      }
      const label = document.createElement('span')
      label.textContent = info.name
      label.className = 'model-menu-name'
      const tag = document.createElement('span')
      tag.className = 'model-tag'
      const kind = modelKindTag(info)
      tag.textContent = info.id === activeModelId ? `${kind} · 使用中` : kind
      item.append(label, tag)
      item.addEventListener('click', () => {
        pendingModelId = info.id
        syncModelMenuState()
      })
      item.addEventListener('contextmenu', (event) => {
        event.preventDefault()
        event.stopPropagation()
        pendingDeleteModelId = info.id
        const menuWidth = 96
        const menuHeight = 38
        modelContextMenuEl.style.left = `${Math.max(6, Math.min(event.clientX + 6, window.innerWidth - menuWidth - 6))}px`
        modelContextMenuEl.style.top = `${Math.max(6, Math.min(event.clientY + 6, window.innerHeight - menuHeight - 6))}px`
        modelContextMenuEl.classList.remove('hidden')
      })
      modelMenuListEl.appendChild(item)
    }
  }
  syncModelMenuState()
}

function updateModelSelect(): void {
  const current = availableModels.find((info) => info.id === activeModelId)
  modelSelectLabelEl.textContent = current
    ? modelLabel(current)
    : availableModels.length
      ? '请选择模型'
      : '暂无模型'
  ensurePendingModel()
  if (!modelMenuEl.classList.contains('hidden')) {
    renderModelMenu()
    placeModelMenu()
  }
}

function placeModelMenu(): void {
  const rect = modelSelectEl.getBoundingClientRect()
  const width = Math.max(rect.width, 220)
  const maxHeight = Math.min(340, window.innerHeight - 24)
  modelMenuEl.style.width = `${Math.min(width, window.innerWidth - 12)}px`
  modelMenuEl.style.maxHeight = `${maxHeight}px`
  modelMenuEl.style.left = `${Math.max(6, Math.min(rect.left, window.innerWidth - width - 6))}px`
  const below = rect.bottom + 6
  const menuHeight = Math.min(maxHeight, Math.max(36, modelMenuEl.scrollHeight || 120))
  if (below + menuHeight > window.innerHeight - 6 && rect.top - menuHeight - 6 > 6) {
    modelMenuEl.style.top = `${rect.top - menuHeight - 6}px`
  } else {
    modelMenuEl.style.top = `${below}px`
  }
}

function toggleModelMenu(): void {
  if (!modelMenuEl.classList.contains('hidden')) {
    closeModelMenu()
    return
  }
  pendingModelId = activeModelId || availableModels[0]?.id || ''
  renderModelMenu()
  modelMenuEl.classList.remove('hidden')
  modelSelectEl.setAttribute('aria-expanded', 'true')
  placeModelMenu()
}

function useSelectedModel(): void {
  const info = availableModels.find((model) => model.id === pendingModelId)
  if (!info) return
  closeModelMenu()
  if (info.id === activeModelId) return
  activeModelId = info.id
  modelSelectLabelEl.textContent = modelLabel(info)
  modelNameInput.value = info.name
  void window.petAPI.selectModel(info.id)
}

function resolveConfirm(ok: boolean): void {
  confirmDialogEl.classList.add('hidden')
  const resolver = confirmResolver
  confirmResolver = null
  resolver?.(ok)
}

function askConfirm(detail: string): Promise<boolean> {
  closeFloatingMenus()
  confirmDetailEl.textContent = detail
  confirmDeleteBtn.disabled = false
  confirmCancelBtn.disabled = false
  confirmDeleteBtn.textContent = '删除'
  confirmDialogEl.classList.remove('hidden')
  return new Promise((resolve) => {
    confirmResolver = resolve
  })
}

async function deleteModelWithConfirm(id: string): Promise<void> {
  const info = availableModels.find((model) => model.id === id)
  if (!info) return
  closeModelContextMenu()
  closeModelMenu()
  const ok = await askConfirm(`模型：${info.name}`)
  if (!ok) return
  confirmDeleteBtn.disabled = true
  confirmCancelBtn.disabled = true
  confirmDeleteBtn.textContent = '删除中…'
  try {
    const result = await window.petAPI.deleteModel(id)
    if (!result.ok) {
      showStatus(result.error ?? '删除失败', true)
      return
    }
    availableModels = result.models
    if (!availableModels.some((model) => model.id === activeModelId)) {
      activeModelId = availableModels[0]?.id ?? ''
    }
    ensurePendingModel()
    updateModelSelect()
    modelNameInput.value = activeModelName()
    showStatus(`已删除 ${info.name}`)
  } catch (error) {
    showStatus(`删除失败：${errorText(error)}`, true)
  } finally {
    confirmDeleteBtn.disabled = false
    confirmCancelBtn.disabled = false
    confirmDeleteBtn.textContent = '删除'
    confirmDialogEl.classList.add('hidden')
    confirmResolver = null
  }
}

const managerSelected = new Set<string>()
let managerBusy = false

function setManagerStatus(text: string, isError = false): void {
  managerStatusEl.textContent = text
  managerStatusEl.classList.toggle('error', isError)
}

function syncManagerActions(): void {
  const total = availableModels.length
  const selected = availableModels.filter((model) => managerSelected.has(model.id)).length
  const disabled = managerBusy || selected === 0
  managerExportBtn.disabled = disabled
  managerDeleteBtn.disabled = disabled
  managerSelectAllEl.disabled = managerBusy || total === 0
  managerSelectAllEl.checked = total > 0 && selected === total
  managerSelectAllEl.indeterminate = selected > 0 && selected < total
}

function renderModelManager(): void {
  managerListEl.innerHTML = ''
  if (!availableModels.length) {
    const empty = document.createElement('div')
    empty.className = 'model-menu-empty'
    empty.textContent = '暂无模型'
    managerListEl.appendChild(empty)
  }
  for (const info of availableModels) {
    const row = document.createElement('label')
    row.className = 'manager-row'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.checked = managerSelected.has(info.id)
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) managerSelected.add(info.id)
      else managerSelected.delete(info.id)
      syncManagerActions()
    })
    if (info.thumbnailUrl) {
      const thumb = document.createElement('img')
      thumb.className = 'manager-thumb'
      thumb.src = info.thumbnailUrl
      thumb.alt = ''
      thumb.loading = 'lazy'
      row.appendChild(thumb)
    }
    const name = document.createElement('span')
    name.className = 'manager-name'
    name.textContent = info.name
    const meta = document.createElement('span')
    meta.className = 'manager-meta'
    const kind = modelKindTag(info)
    meta.textContent = info.id === activeModelId ? `${kind} · 使用中` : kind
    row.append(checkbox, name, meta)
    managerListEl.appendChild(row)
  }
  syncManagerActions()
}

function openModelManager(): void {
  if (!availableModels.length) {
    showStatus('暂无模型可管理', true, 1600)
    return
  }
  closeModelMenu()
  closeModelContextMenu()
  managerSelected.clear()
  const initial = pendingModelId || activeModelId || availableModels[0]?.id
  if (initial) managerSelected.add(initial)
  managerBusy = false
  setManagerStatus('')
  renderModelManager()
  managerEl.classList.remove('hidden')
  scheduleDesktopRegion()
}

function closeModelManager(): void {
  managerEl.classList.add('hidden')
  scheduleDesktopRegion()
}

async function exportSelectedModels(): Promise<void> {
  if (managerBusy) return
  const ids = [...managerSelected].filter((id) =>
    availableModels.some((model) => model.id === id)
  )
  if (!ids.length) return
  managerBusy = true
  syncManagerActions()
  managerExportBtn.textContent = '导出中…'
  setManagerStatus('请选择导出目录…')
  try {
    const result = await window.petAPI.exportModels(ids)
    if (result.canceled) {
      setManagerStatus('')
      return
    }
    if (!result.ok) {
      setManagerStatus(result.error ?? '导出失败', true)
      return
    }
    const failed = result.failed.length
    setManagerStatus(
      `已导出 ${result.exported} 个模型${failed ? `，失败 ${failed} 个` : ''}${
        result.targetDir ? ` → ${result.targetDir}` : ''
      }`,
      failed > 0
    )
  } catch (error) {
    setManagerStatus(`导出失败：${errorText(error)}`, true)
  } finally {
    managerBusy = false
    managerExportBtn.textContent = '批量导出'
    syncManagerActions()
  }
}

async function deleteSelectedModels(): Promise<void> {
  if (managerBusy) return
  const chosen = availableModels.filter((model) => managerSelected.has(model.id))
  if (!chosen.length) return
  const names = chosen.map((model) => model.name).join('、')
  const ok = await askConfirm(`已选 ${chosen.length} 个模型：${names}`)
  if (!ok) return
  managerBusy = true
  syncManagerActions()
  managerDeleteBtn.textContent = '删除中…'
  setManagerStatus('')
  const ids = chosen.map((model) => model.id)
  try {
    const result = await window.petAPI.deleteModels(ids)
    if (!result.ok) {
      setManagerStatus(result.error ?? '删除失败', true)
      return
    }
    availableModels = result.models
    if (!availableModels.some((model) => model.id === activeModelId)) {
      activeModelId = availableModels[0]?.id ?? ''
    }
    ensurePendingModel()
    for (const id of ids) managerSelected.delete(id)
    modelNameInput.value = activeModelName()
    updateModelSelect()
    renderModelManager()
    const deleted = result.deletedIds?.length ?? ids.length
    setManagerStatus(
      `已删除 ${deleted} 个模型${result.error ? `；${result.error}` : ''}`,
      Boolean(result.error)
    )
    if (!availableModels.length) window.setTimeout(closeModelManager, 900)
  } catch (error) {
    setManagerStatus(`删除失败：${errorText(error)}`, true)
  } finally {
    managerBusy = false
    managerDeleteBtn.textContent = '批量删除'
    syncManagerActions()
  }
}

function applyScaleValue(value: number): void {
  const clamped = Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(value * 100) / 100))
  scaleMultiplier = clamped
  updateScaleUI()
  fitModel()
  if (scaleApplyTimer) window.clearTimeout(scaleApplyTimer)
  scaleApplyTimer = window.setTimeout(() => {
    scaleApplyTimer = null
    if (desktopModeEnabled) void window.petAPI.setDesktopScale(clamped)
    else void window.petAPI.setScale(clamped)
  }, 80)
}

function activeModelName(): string {
  return availableModels.find((model) => model.id === activeModelId)?.name ?? ''
}

function openOptions(): void {
  closeImporter()
  optionsEl.classList.remove('hidden')
  updateScaleUI()
  updateOffsetUI()
  updateSpeedUI()
  modelNameInput.value = activeModelName()
  void window.petAPI.getAutoLaunch().then((enabled) => {
    autoLaunchEl.checked = enabled
  })
  desktopModeEl.checked = desktopModeEnabled
  visibleToggleEl.checked = true
  updateAutoPlayUI()
  updateModelSelect()
  updateDynamicEntry()
  void refreshWallpaperList()
  void refreshDynamicState()
  scheduleDesktopRegion()
}

function closeOptions(): void {
  closeFloatingMenus()
  closeThemeDialog()
  closeModelManager()
  if (confirmResolver) resolveConfirm(false)
  optionsEl.classList.add('hidden')
  scheduleDesktopRegion()
  if (optionsMode) window.petAPI.notifyOptionsClosed()
}

const DEFAULT_THEME_UI: ThemeConfig = {
  background: '#121418',
  accent: '#c56032',
  opacity: 0.9
}
let currentTheme: ThemeConfig = { ...DEFAULT_THEME_UI }
let themeSaveTimer: number | null = null

function hexToRgb(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!match) return [18, 20, 24]
  const value = Number.parseInt(match[1], 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function applyTheme(theme: ThemeConfig, syncControls = true): void {
  currentTheme = theme
  const root = document.documentElement
  const [bgR, bgG, bgB] = hexToRgb(theme.background)
  const [accentR, accentG, accentB] = hexToRgb(theme.accent)
  root.style.setProperty('--panel-rgb', `${bgR}, ${bgG}, ${bgB}`)
  root.style.setProperty('--panel-opacity', String(theme.opacity))
  root.style.setProperty('--accent', theme.accent)
  root.style.setProperty('--accent-rgb', `${accentR}, ${accentG}, ${accentB}`)
  if (syncControls) {
    themeBackgroundEl.value = theme.background
    themeAccentEl.value = theme.accent
    const percent = Math.round(theme.opacity * 100)
    themeOpacityEl.value = String(percent)
    themeOpacityValueEl.textContent = `${percent}%`
  }
}

function previewThemeFromControls(): void {
  const background = themeBackgroundEl.value
  const accent = themeAccentEl.value
  const opacity = Math.min(1, Math.max(0, Number(themeOpacityEl.value) / 100))
  applyTheme({ background, accent, opacity }, false)
  themeOpacityValueEl.textContent = `${Math.round(opacity * 100)}%`
  if (themeSaveTimer) window.clearTimeout(themeSaveTimer)
  themeSaveTimer = window.setTimeout(() => {
    themeSaveTimer = null
    void window.petAPI.setTheme({ background, accent, opacity })
  }, 140)
}

let wallpaperItems: WallpaperInfo[] = []
let wallpaperRegistry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
let currentDynamicState: DynamicWallpaperState | null = null
let dynamicBusy = false
let dynamicSlotsSignature = ''
// 时间输入框草稿值中的重复时间；非空时禁用“应用”。
let dynamicSlotDuplicates: string[] = []
let dynamicClockTimer: number | null = null
let previewSlotId = ''
let previewImageSrc = ''
let previewActiveLayer = 0

function wallpaperImage(id: string): WallpaperImage | undefined {
  return wallpaperRegistry.images.find((item) => item.id === id)
}

function wallpaperPreviewUrl(id: string): string {
  return (
    wallpaperItems.find((item) => item.id === id)?.previewUrl ??
    `wallpaper://local/${encodeURIComponent(id)}`
  )
}

function wallpaperDisplayName(id: string): string {
  return wallpaperImage(id)?.name ?? id
}

// 主选项面板顶部的时间动态壁纸入口：缩略图 + N 节点时间轴 + 启用状态
function updateDynamicEntry(): void {
  const config = currentDynamicState?.config ?? createDefaultDynamicWallpaper(wallpaperRegistry)
  const minutes = minutesInTimezone(new Date(), config.timezone)
  const standalone =
    config.standaloneMode === 'off' ? null : config.standaloneMode
  const slot = standalone ? null : resolveSlot(config.slots, minutes)
  const imageId = standalone ?? slot?.image
  if (imageId) dynamicEntryThumb.src = wallpaperPreviewUrl(imageId)

  const enabled = currentDynamicState?.config.enabled === true
  dynamicEntryState.textContent = enabled ? '已启用' : '未启用'
  dynamicEntryState.classList.toggle('on', enabled)

  if (standalone) {
    dynamicEntryDesc.textContent = `独立图静态 · ${wallpaperDisplayName(standalone)}`
  } else if (slot) {
    dynamicEntryDesc.textContent = `当前 ${slot.label} · 按本地时间自动切换`
  } else {
    dynamicEntryDesc.textContent = '按时间表自动切换'
  }

  dynamicEntryAxis.innerHTML = ''
  for (const item of config.slots) {
    const node = document.createElement('span')
    node.className = `dynamic-entry-node${item.id === slot?.id ? ' active' : ''}`
    const dot = document.createElement('span')
    dot.className = 'dynamic-entry-dot'
    const time = document.createElement('span')
    time.className = 'dynamic-entry-time'
    time.textContent = item.time
    node.append(dot, time)
    dynamicEntryAxis.appendChild(node)
  }
}

function focusDynamicWallpaperCard(): void {
  dynamicSettingsBody.classList.remove('hidden')
  dynamicSettingsToggle.textContent = '时间表与选项 ▴'
  window.requestAnimationFrame(() => {
    const card = document.querySelector<HTMLElement>('#dynamic-card')
    if (!card) return
    card.scrollIntoView({ block: 'center', behavior: 'auto' })
    card.classList.remove('highlight')
    void card.offsetWidth
    card.classList.add('highlight')
    window.setTimeout(() => card.classList.remove('highlight'), 1200)
  })
}

function renderWallpapers(items: WallpaperInfo[]): void {
  themeWallpapersEl.innerHTML = ''
  if (!items.length) {
    themeWallpaperStatusEl.textContent = '未找到内置壁纸'
    return
  }
  themeWallpaperStatusEl.textContent = ''
  const groups: Array<{ category: string; items: WallpaperInfo[] }> = []
  for (const item of items) {
    const category = item.category || item.groupName || '壁纸'
    let group = groups.find((entry) => entry.category === category)
    if (!group) {
      group = { category, items: [] }
      groups.push(group)
    }
    group.items.push(item)
  }
  for (const group of groups) {
    const node = document.createElement('div')
    node.className = 'wallpaper-group'
    const title = document.createElement('p')
    title.className = 'wallpaper-group-title'
    title.textContent = group.category
    const grid = document.createElement('div')
    grid.className = 'wallpaper-grid'
    for (const item of group.items) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'wallpaper-card'
      button.dataset.wallpaperId = item.id
      button.title = `应用「${item.name}」`
      const image = document.createElement('img')
      image.src = item.previewUrl
      image.alt = item.name
      image.loading = 'lazy'
      const label = document.createElement('span')
      label.className = 'wallpaper-card-name'
      label.textContent = item.name
      button.append(image, label)
      button.addEventListener('click', () => void applyWallpaperItem(item, button))
      grid.appendChild(button)
    }
    node.append(title, grid)
    themeWallpapersEl.appendChild(node)
  }
}

function setThemeWallpaperStatus(message: string, isError = false): void {
  themeWallpaperStatusEl.textContent = message
  themeWallpaperStatusEl.classList.toggle('error', isError)
}

/** 应用主进程返回的壁纸库快照（面板打开、手动刷新、文件监听推送共用）。 */
function applyWallpaperSnapshot(snapshot: WallpaperLibrarySnapshot): void {
  const previousNames = new Map(wallpaperItems.map((item) => [item.id, item.name]))
  wallpaperItems = snapshot.list
  wallpaperRegistry = snapshot.registry
  renderWallpapers(wallpaperItems)
  updateDynamicEntry()
  if (currentDynamicState) {
    // 壁纸库变化后图片下拉选项也要重建，不能只比较配置签名。
    dynamicSlotsSignature = ''
    renderDynamicSlots(currentDynamicState.config)
    renderGroupPresets()
    renderStandaloneOptions(currentDynamicState.config.standaloneMode)
    updateDynamicPreview(currentDynamicState.config)
    renderTimeAxis(currentDynamicState.config)
  }
  const issues = snapshot.registry.issues.map((issue) => issue.message)
  if (issues.length) {
    setThemeWallpaperStatus(issues.join(' '), true)
  }
  if (snapshot.missing.length) {
    const names = snapshot.missing.map((id) => previousNames.get(id) ?? id)
    const message = `已应用的壁纸已被删除：${names.join(
      '、'
    )}；当前配置已回退，请重新选择壁纸。`
    setThemeWallpaperStatus(message, true)
    setDynamicStatus(message, true)
  }
}

async function refreshWallpaperList(notice = ''): Promise<void> {
  try {
    applyWallpaperSnapshot(await window.petAPI.reloadWallpaperLibrary())
    if (notice && !wallpaperRegistry.issues.length) {
      setThemeWallpaperStatus(notice)
    }
  } catch (error) {
    setThemeWallpaperStatus(`壁纸列表读取失败：${errorText(error)}`, true)
  }
}

async function applyWallpaperItem(
  item: WallpaperInfo,
  button: HTMLButtonElement
): Promise<void> {
  button.disabled = true
  themeWallpaperStatusEl.textContent = `正在更换为「${item.name}」…`
  try {
    const result = await window.petAPI.applyWallpaper(item.id)
    themeWallpaperStatusEl.textContent = result.ok
      ? `已更换为「${item.name}」，动态壁纸已停用`
      : result.error ?? '更换壁纸失败'
    if (result.ok) await refreshDynamicState()
  } catch (error) {
    themeWallpaperStatusEl.textContent = `更换壁纸失败：${errorText(error)}`
  } finally {
    button.disabled = false
  }
}

function setDynamicStatus(message: string, isError = false): void {
  dynamicStatusEl.textContent = message
  dynamicStatusEl.classList.toggle('error', isError)
}

function describeHostStatus(state: DynamicWallpaperState): string {
  const status = state.status
  if (!status.supported) {
    return '内置动态壁纸宿主目前仅支持 Windows；仍可使用面板内的时段预览。'
  }
  if (!status.running) {
    return status.lastAppliedAt
      ? `未启用 · 上次应用：${new Date(status.lastAppliedAt).toLocaleString()}`
      : '未启用 · 启用后壁纸窗口会挂到桌面图标下方'
  }
  const parts = [
    '宿主运行中',
    status.attached
      ? `已挂载：${status.hostClass || 'WorkerW'}`
      : '挂载状态异常，正在自动恢复'
  ]
  if (status.lastAppliedAt) {
    parts.push(`上次应用：${new Date(status.lastAppliedAt).toLocaleString()}`)
  }
  return parts.join(' · ')
}

function renderTimezoneOptions(selected: string): void {
  const values = TIMEZONE_OPTIONS.map((option) => option.value)
  dynamicTimezoneEl.innerHTML = ''
  for (const option of TIMEZONE_OPTIONS) {
    const element = document.createElement('option')
    element.value = option.value
    element.textContent = option.label
    dynamicTimezoneEl.appendChild(element)
  }
  if (!values.includes(selected)) {
    const custom = document.createElement('option')
    custom.value = selected
    custom.textContent = `${selected}（自定义）`
    dynamicTimezoneEl.appendChild(custom)
  }
  dynamicTimezoneEl.value = selected
}

function renderStandaloneOptions(selected: StandaloneWallpaperMode): void {
  dynamicStandaloneEl.innerHTML = ''
  const off = document.createElement('option')
  off.value = 'off'
  off.textContent = '关闭（每日轮换）'
  dynamicStandaloneEl.appendChild(off)
  const staticImages = wallpaperRegistry.images.filter((image) => !image.rotationEligible)
  for (const image of staticImages) {
    const option = document.createElement('option')
    option.value = image.id
    option.textContent = `静态 · ${image.name}`
    dynamicStandaloneEl.appendChild(option)
  }
  if (selected !== 'off' && !staticImages.some((image) => image.id === selected)) {
    const custom = document.createElement('option')
    custom.value = selected
    custom.textContent = `静态 · ${wallpaperDisplayName(selected)}（自定义）`
    dynamicStandaloneEl.appendChild(custom)
  }
  dynamicStandaloneEl.value = selected
}

function renderGroupPresets(): void {
  const previous = dynamicGroupEl.value
  dynamicGroupEl.innerHTML = ''
  for (const group of wallpaperRegistry.groups) {
    if (group.mode === 'static') {
      // 静态组的每个 slot 都是一张独立壁纸：逐张列出，而不是只取第一张。
      for (const slot of group.slots) {
        const option = document.createElement('option')
        option.value = `static:${slot.image}`
        option.textContent =
          group.slots.length === 1
            ? `${group.name} · 静态`
            : `${group.name} · ${slot.label}`
        dynamicGroupEl.appendChild(option)
      }
      continue
    }
    const option = document.createElement('option')
    option.value = `group:${group.id}`
    option.textContent = `${group.name} · ${group.slots.length} 个时段`
    dynamicGroupEl.appendChild(option)
  }
  if (previous && [...dynamicGroupEl.options].some((option) => option.value === previous)) {
    dynamicGroupEl.value = previous
  }
  dynamicGroupApplyBtn.disabled = dynamicGroupEl.options.length === 0
}

function renderTimeAxis(config: DynamicWallpaperConfig): void {
  const nowMinutes = minutesInTimezone(new Date(), config.timezone)
  const activeIndex =
    config.standaloneMode === 'off'
      ? resolveSlotIndex(config.slots, nowMinutes)
      : -1
  dynamicAxisEl.innerHTML = ''
  config.slots.forEach((slot, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `time-node${index === activeIndex ? ' active' : ''}`
    button.dataset.slotId = slot.id
    button.title = `预览 ${slot.time} ${slot.label}`
    button.setAttribute('aria-label', `时段 ${index + 1}：${slot.time} ${slot.label}`)
    const dot = document.createElement('span')
    dot.className = 'time-node-dot'
    const time = document.createElement('span')
    time.className = 'time-node-time'
    time.textContent = slot.time
    const label = document.createElement('span')
    label.className = 'time-node-label'
    label.textContent = slot.label
    button.append(dot, time, label)
    const minutes = parseClockTime(slot.time)
    button.addEventListener('click', () => openWallpaperPreview(minutes ?? nowMinutes))
    dynamicAxisEl.appendChild(button)
  })
}

function slotImageOptions(slot: WallpaperSlot): WallpaperImage[] {
  const rotation = wallpaperRegistry.images.filter((image) => image.rotationEligible)
  const current = wallpaperImage(slot.image)
  if (current && !rotation.some((image) => image.id === current.id)) {
    return [current, ...rotation]
  }
  return rotation
}

function renderDynamicSlots(config: DynamicWallpaperConfig): void {
  const signature = config.slots
    .map((slot) => `${slot.id}:${slot.label}:${slot.time}:${slot.image}`)
    .join('|')
  if (signature === dynamicSlotsSignature) return
  dynamicSlotsSignature = signature
  dynamicSlotsEl.innerHTML = ''
  const duplicates = duplicateSlotTimes(config.slots)
  dynamicSlotDuplicates = duplicates
  if (duplicates.length) {
    const warning = document.createElement('p')
    warning.id = 'dynamic-slot-warning'
    warning.className = 'dynamic-slots-warning'
    warning.textContent = `检测到重复时间：${duplicates.join(
      '、'
    )}；旧配置按靠后的时段生效，请修改后再保存/应用。`
    dynamicSlotsEl.appendChild(warning)
  }
  for (const slot of config.slots) {
    const row = document.createElement('div')
    row.className = 'dynamic-slot-row'
    row.dataset.slotId = slot.id

    const label = document.createElement('input')
    label.type = 'text'
    label.className = 'theme-select dynamic-slot-label'
    label.value = slot.label
    label.maxLength = 24
    label.dataset.slotId = slot.id
    label.dataset.field = 'label'
    label.setAttribute('aria-label', `${slot.label}名称`)

    const time = document.createElement('input')
    time.type = 'time'
    time.className = 'theme-select dynamic-slot-time'
    time.value = slot.time
    time.dataset.slotId = slot.id
    time.dataset.field = 'time'
    time.setAttribute('aria-label', `${slot.label}时间`)

    const image = document.createElement('select')
    image.className = 'theme-select dynamic-slot-image'
    image.dataset.slotId = slot.id
    image.dataset.field = 'image'
    image.setAttribute('aria-label', `${slot.label}壁纸`)
    const options = slotImageOptions(slot)
    for (const item of options) {
      const option = document.createElement('option')
      option.value = item.id
      option.textContent = item.name
      image.appendChild(option)
    }
    if (!options.some((item) => item.id === slot.image)) {
      const option = document.createElement('option')
      option.value = slot.image
      option.textContent = wallpaperDisplayName(slot.image)
      image.appendChild(option)
    }
    image.value = slot.image

    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'dynamic-slot-remove'
    remove.textContent = '×'
    remove.title = `删除时段「${slot.label}」`
    remove.dataset.slotId = slot.id
    remove.dataset.action = 'remove'
    remove.disabled = config.slots.length <= 1

    const duplicated = duplicates.includes(slot.time)
    if (duplicated) time.classList.add('invalid')

    const error = document.createElement('span')
    error.className = 'dynamic-slot-error'
    error.textContent = '该时间已存在'
    error.hidden = !duplicated

    row.append(label, time, image, remove, error)
    dynamicSlotsEl.appendChild(row)
  }
  dynamicSlotAddBtn.disabled = config.slots.length >= MAX_WALLPAPER_SLOTS
  syncDynamicActionAvailability()
}

function syncDynamicActionAvailability(): void {
  dynamicApplyBtn.disabled = dynamicBusy || dynamicSlotDuplicates.length > 0
}

/**
 * 读取时间输入框的“草稿值”，标出重复时间并更新应用按钮。
 * 返回的 slots 仅在无重复时才允许持久化。
 */
function validateDynamicSlotTimes(): WallpaperSlot[] {
  const state = currentDynamicState
  if (!state) return []
  const inputs = [
    ...dynamicSlotsEl.querySelectorAll<HTMLInputElement>('.dynamic-slot-time')
  ]
  const values = new Map<string, string>()
  for (const input of inputs) {
    if (input.dataset.slotId) values.set(input.dataset.slotId, input.value)
  }
  const slots = state.config.slots.map((slot) =>
    values.has(slot.id) ? { ...slot, time: values.get(slot.id) ?? slot.time } : slot
  )
  // 空时间不参与重复判断，由调用方提示用户选择时间。
  const filled = slots.filter((slot) => slot.time)
  const duplicates = duplicateSlotTimes(filled)
  dynamicSlotDuplicates = duplicates
  for (const input of inputs) {
    const invalid = Boolean(input.value) && duplicates.includes(input.value)
    input.classList.toggle('invalid', invalid)
    const row = input.closest('.dynamic-slot-row')
    const error = row?.querySelector<HTMLElement>('.dynamic-slot-error')
    if (error) {
      error.hidden = !invalid
      error.textContent = '该时间已存在'
    }
  }
  updateSlotWarning(duplicates)
  syncDynamicActionAvailability()
  return duplicates.length ? [] : slots
}

function updateSlotWarning(duplicates: readonly string[]): void {
  let warning = document.querySelector<HTMLParagraphElement>('#dynamic-slot-warning')
  if (!duplicates.length) {
    warning?.remove()
    return
  }
  if (!warning) {
    warning = document.createElement('p')
    warning.id = 'dynamic-slot-warning'
    warning.className = 'dynamic-slots-warning'
    dynamicSlotsEl.prepend(warning)
  }
  warning.textContent = `该时间已存在：${duplicates.join('、')}；请修改为唯一时间后再保存/应用。`
}

function updateDynamicPreview(config: DynamicWallpaperConfig): void {
  if (config.standaloneMode !== 'off') {
    dynamicPreviewImgEl.src = wallpaperPreviewUrl(config.standaloneMode)
    dynamicPreviewTagEl.textContent = '独立图静态'
    dynamicSubtitleEl.textContent = `${wallpaperDisplayName(config.standaloneMode)}；独立图不参与每日轮换`
    return
  }
  const minutes = minutesInTimezone(new Date(), config.timezone)
  const slot = resolveSlot(config.slots, minutes)
  if (slot) {
    dynamicPreviewImgEl.src = wallpaperPreviewUrl(slot.image)
    dynamicPreviewTagEl.textContent = `${slot.label} · ${slot.time}`
  } else {
    dynamicPreviewTagEl.textContent = '无时段'
  }
  dynamicSubtitleEl.textContent = config.slots.length
    ? config.slots.map((item) => `${item.time} ${item.label}`).join(' · ')
    : '尚未配置时段'
}

function nextSlotTime(slots: readonly WallpaperSlot[]): string {
  const used = new Set(slots.map((slot) => slot.time))
  const latest = slots.reduce(
    (max, slot) => Math.max(max, parseClockTime(slot.time) ?? 0),
    -120
  )
  // 从最晚时段 +2 小时开始找空位，避免新增时直接撞上已有时间。
  for (let step = 0; step < 48; step += 1) {
    const candidate = formatClockTime(latest + 120 + step * 30)
    if (!used.has(candidate)) return candidate
  }
  return formatClockTime(latest + 120)
}

function nextSlotId(slots: readonly WallpaperSlot[]): string {
  const used = new Set(slots.map((slot) => slot.id))
  let index = 1
  while (used.has(`slot-${index}`)) index += 1
  return `slot-${index}`
}

async function addDynamicSlot(): Promise<void> {
  const state = currentDynamicState
  if (!state || state.config.slots.length >= MAX_WALLPAPER_SLOTS) return
  const fallbackImage =
    wallpaperRegistry.images.find((image) => image.rotationEligible)?.id ??
    state.config.slots[0]?.image ??
    ''
  const slot: WallpaperSlot = {
    id: nextSlotId(state.config.slots),
    label: `时段 ${state.config.slots.length + 1}`,
    time: nextSlotTime(state.config.slots),
    image: fallbackImage
  }
  await persistDynamicConfig({
    ...state.config,
    slots: [...state.config.slots, slot]
  })
}

async function removeDynamicSlot(slotId: string): Promise<void> {
  const state = currentDynamicState
  if (!state || state.config.slots.length <= 1) return
  await persistDynamicConfig({
    ...state.config,
    slots: state.config.slots.filter((slot) => slot.id !== slotId)
  })
}

async function loadSelectedGroup(): Promise<void> {
  const state = currentDynamicState
  if (!state) return
  const value = dynamicGroupEl.value
  if (value.startsWith('static:')) {
    // 静态组的一个 slot = 一张全天壁纸，直接切换独立图静态模式。
    const imageId = value.slice('static:'.length)
    if (!wallpaperImage(imageId)) {
      setDynamicStatus('该静态壁纸已被删除，请刷新壁纸库后重试。', true)
      return
    }
    await persistDynamicConfig({ ...state.config, standaloneMode: imageId })
    return
  }
  const groupId = value.startsWith('group:') ? value.slice('group:'.length) : value
  const group = wallpaperRegistry.groups.find((item) => item.id === groupId)
  if (!group) return
  await persistDynamicConfig({
    ...state.config,
    slots: group.slots.map((slot) => ({ ...slot }))
  })
}

function applyDynamicState(state: DynamicWallpaperState): void {
  currentDynamicState = state
  const config = state.config
  dynamicEnabledEl.checked = config.enabled
  dynamicTransitionEl.value = String(config.transitionMs / 1000)
  dynamicTransitionValueEl.textContent = `${(config.transitionMs / 1000).toFixed(1)} 秒`
  renderTimezoneOptions(config.timezone)
  renderStandaloneOptions(config.standaloneMode)
  renderDynamicSlots(config)
  renderGroupPresets()
  updateDynamicPreview(config)
  renderTimeAxis(config)
  updateDynamicEntry()
  setDynamicStatus(describeHostStatus(state), !state.status.supported)
}

async function refreshDynamicState(): Promise<void> {
  try {
    applyDynamicState(await window.petAPI.getDynamicWallpaperState())
  } catch (error) {
    setDynamicStatus(`读取动态壁纸状态失败：${errorText(error)}`, true)
  }
}

async function persistDynamicConfig(next: DynamicWallpaperConfig): Promise<void> {
  const duplicates = duplicateSlotTimes(next.slots)
  if (duplicates.length) {
    dynamicSlotDuplicates = duplicates
    updateSlotWarning(duplicates)
    syncDynamicActionAvailability()
    setDynamicStatus(
      `该时间已存在：${duplicates.join('、')}；请修改为唯一时间后再保存/应用。`,
      true
    )
    return
  }
  const fallback = currentDynamicState?.config
  try {
    applyDynamicState(await window.petAPI.saveDynamicWallpaperConfig(next))
  } catch (error) {
    if (fallback) applyDynamicState({ ...currentDynamicState!, config: fallback })
    setDynamicStatus(`保存动态壁纸设置失败：${errorText(error)}`, true)
  }
}

function setDynamicBusy(value: boolean): void {
  dynamicBusy = value
  dynamicEnabledEl.disabled = value
  dynamicPreviewBtn.disabled = value
  dynamicRestoreBtn.disabled = value
  dynamicFolderBtn.disabled = value
  syncDynamicActionAvailability()
}

async function runDynamicAction(
  action: () => Promise<DynamicWallpaperActionResult>,
  busyMessage: string
): Promise<void> {
  if (dynamicBusy) return
  setDynamicBusy(true)
  setDynamicStatus(busyMessage)
  try {
    const result = await action()
    if (result.state) applyDynamicState(result.state)
    if (result.ok) {
      setDynamicStatus(result.hint ?? '操作完成')
      if (result.exportDir) {
        themeWallpaperStatusEl.textContent = `导出目录：${result.exportDir}`
      }
    } else {
      setDynamicStatus(
        [result.error, result.hint].filter(Boolean).join(' — ') || '操作失败',
        true
      )
    }
  } catch (error) {
    setDynamicStatus(`操作失败：${errorText(error)}`, true)
  } finally {
    setDynamicBusy(false)
  }
}

function previewImages(): HTMLImageElement[] {
  return [previewImgA, previewImgB]
}

function setPreviewImage(src: string, immediate: boolean): void {
  if (!src) return
  const images = previewImages()
  if (immediate) {
    images[previewActiveLayer].src = src
    previewLayers[previewActiveLayer].classList.add('active')
    previewLayers[1 - previewActiveLayer].classList.remove('active')
    return
  }
  const next = 1 - previewActiveLayer
  images[next].src = src
  void previewLayers[next].offsetWidth
  previewLayers[next].classList.add('active')
  previewLayers[previewActiveLayer].classList.remove('active')
  previewActiveLayer = next
}

function updatePreviewAt(minutes: number, immediate = false): void {
  const state = currentDynamicState
  if (!state) return
  const config = state.config
  previewTimeEl.value = String(minutes)
  previewClockEl.textContent = formatClockTime(minutes)
  previewDialogEl.style.setProperty(
    '--preview-transition',
    `${config.transitionMs}ms`
  )
  if (config.standaloneMode !== 'off') {
    setPreviewImage(wallpaperPreviewUrl(config.standaloneMode), immediate)
    previewSlotEl.textContent = '独立图静态'
    previewCaptionEl.textContent = `${wallpaperDisplayName(config.standaloneMode)} · 独立图不参与每日轮换`
    return
  }
  const slot = resolveSlot(config.slots, minutes)
  if (!slot) return
  previewSlotEl.textContent = `${slot.label} · ${slot.time}`
  previewCaptionEl.textContent = `${wallpaperDisplayName(slot.image)} · 交叉淡入 ${(config.transitionMs / 1000).toFixed(1)} 秒`
  const src = wallpaperPreviewUrl(slot.image)
  if (slot.id !== previewSlotId || src !== previewImageSrc) {
    previewSlotId = slot.id
    previewImageSrc = src
    setPreviewImage(src, immediate)
  }
}

function openWallpaperPreview(minutes?: number): void {
  if (!currentDynamicState) return
  const config = currentDynamicState.config
  previewSlotId = ''
  previewImageSrc = ''
  previewDialogEl.classList.remove('hidden')
  updatePreviewAt(
    minutes ?? minutesInTimezone(new Date(), config.timezone),
    true
  )
}

function closeWallpaperPreview(): void {
  previewDialogEl.classList.add('hidden')
}

function refreshDynamicClock(): void {
  if (!currentDynamicState || themeDialogEl.classList.contains('hidden')) return
  renderTimeAxis(currentDynamicState.config)
  updateDynamicPreview(currentDynamicState.config)
  updateDynamicEntry()
}

function openThemeDialog(): void {
  applyTheme(currentTheme)
  closeFloatingMenus()
  themeDialogEl.classList.remove('hidden')
  void refreshWallpaperList()
  void refreshDynamicState()
  if (dynamicClockTimer) window.clearInterval(dynamicClockTimer)
  dynamicClockTimer = window.setInterval(refreshDynamicClock, 60000)
}

function closeThemeDialog(): void {
  themeDialogEl.classList.add('hidden')
  closeWallpaperPreview()
  if (dynamicClockTimer) {
    window.clearInterval(dynamicClockTimer)
    dynamicClockTimer = null
  }
}

function toggleOptions(): void {
  if (optionsEl.classList.contains('hidden')) openOptions()
  else closeOptions()
}

function setImporterMessage(message: string, isError = false): void {
  messageEl.textContent = message
  messageEl.classList.toggle('error', isError)
}

function setBusy(value: boolean): void {
  busy = value
  importBtn.disabled = value
  localFileBtn.disabled = value
  localFolderBtn.disabled = value
  batchFolderBtn.disabled = value
  batchFilesBtn.disabled = value
  importBtn.textContent = value ? '导入中…' : '导入'
}

// 选项面板与导入面板同为 #hud 下的绝对定位面板，选项面板在 DOM 中靠后，
// 会盖住导入面板；从选项面板进入导入时先隐藏选项面板，关闭导入后再恢复。
let importerReturnToOptions = false

function openImporter(payload?: {
  error?: string
  prefill?: string
  notice?: string
}): void {
  setBusy(false)
  if (!optionsEl.classList.contains('hidden')) {
    importerReturnToOptions = true
    optionsEl.classList.add('hidden')
  }
  importerEl.classList.remove('hidden')
  if (payload?.prefill) inputEl.value = payload.prefill
  const message = payload?.error ?? payload?.notice ?? ''
  setImporterMessage(message, Boolean(payload?.error))
  if (payload?.error) hideStatus()
  inputEl.focus()
  inputEl.select()
  scheduleDesktopRegion()
}

function closeImporter(): void {
  importerEl.classList.add('hidden')
  if (importerReturnToOptions) {
    importerReturnToOptions = false
    openOptions()
    return
  }
  scheduleDesktopRegion()
}

function clearTimers(): void {
  if (actionTimer) {
    window.clearTimeout(actionTimer)
    actionTimer = null
  }
  actionStartedAt = 0
}

function motionDefinitions(): Record<string, unknown[]> {
  const manager = (model?.internalModel as any)?.motionManager
  const definitions = manager?.definitions
  if (definitions && typeof definitions === 'object') {
    const filtered: Record<string, unknown[]> = {}
    for (const [group, motions] of Object.entries(definitions)) {
      if (Array.isArray(motions) && motions.length) filtered[group] = motions
    }
    if (Object.keys(filtered).length) return filtered
  }
  const settingsMotions = (model?.internalModel as any)?.settings?.motions
  if (settingsMotions && typeof settingsMotions === 'object') {
    const filtered: Record<string, unknown[]> = {}
    for (const [group, motions] of Object.entries(settingsMotions)) {
      if (Array.isArray(motions) && motions.length) filtered[group] = motions
    }
    return filtered
  }
  return {}
}

function chooseIdleGroup(): string | null {
  const groups = Object.keys(motionGroups)
  if (!groups.length) return null
  const fromManager = (model?.internalModel as any)?.motionManager?.groups?.idle
  if (typeof fromManager === 'string' && motionGroups[fromManager]?.length) {
    return fromManager
  }
  return (
    groups.find((group) => /idle/i.test(group)) ??
    groups.find((group) => /standby|wait/i.test(group)) ??
    null
  )
}

type LocalBounds = {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

function visibleLocalBounds(): LocalBounds | null {
  if (!model) return null
  const internal = model.internalModel as any
  const core = internal?.coreModel
  const transform = internal?.localTransform
  if (!core || !transform) return null

  const count = typeof core.getDrawableCount === 'function' ? core.getDrawableCount() : 0
  const ppu = Number(internal.pixelsPerUnit) || 1
  const originX = Number(internal.originalWidth) / 2
  const originY = Number(internal.originalHeight) / 2
  if (!count || !Number.isFinite(originX) || !Number.isFinite(originY)) return null

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (let index = 0; index < count; index++) {
    const id = String(core.getDrawableId?.(index) ?? '')
    if (/^bone\d*$/i.test(id)) continue
    if (
      typeof core.getDrawableDynamicFlagIsVisible === 'function' &&
      !core.getDrawableDynamicFlagIsVisible(index)
    ) {
      continue
    }
    const opacity = core.getDrawableOpacity?.(index)
    if (typeof opacity === 'number' && opacity <= 0.01) continue

    const vertices: ArrayLike<number> | undefined = core.getDrawableVertexPositions?.(index)
    if (!vertices || vertices.length < 6) continue
    for (let cursor = 0; cursor + 1 < vertices.length; cursor += 2) {
      const x = vertices[cursor] * ppu + originX
      const y = -vertices[cursor + 1] * ppu + originY
      const localX = transform.a * x + transform.c * y + transform.tx
      const localY = transform.b * x + transform.d * y + transform.ty
      if (!Number.isFinite(localX) || !Number.isFinite(localY)) continue
      if (localX < minX) minX = localX
      if (localY < minY) minY = localY
      if (localX > maxX) maxX = localX
      if (localY > maxY) maxY = localY
    }
  }

  if (![minX, minY, maxX, maxY].every(Number.isFinite) || maxX <= minX || maxY <= minY) {
    return null
  }
  return { minX, minY, maxX, maxY }
}

function visibleScreenRect(): Rect | null {
  if (activeKind === 'spine') return spine?.getVisibleScreenRect() ?? null
  if (activeKind === 'image') {
    if (!imageSprite) return null
    const bounds = imageSprite.getBounds()
    return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
  }
  if (!model) return null
  const local = visibleLocalBounds()
  if (!local) return null
  const scale = model.scale.x
  const anchorX = model.anchor.x * model.width
  const anchorY = model.anchor.y * model.height
  return {
    x: model.x + (local.minX - anchorX) * scale,
    y: model.y + (local.minY - anchorY) * scale,
    width: (local.maxX - local.minX) * scale,
    height: (local.maxY - local.minY) * scale
  }
}

function rectFromDom(rect: DOMRect, pad = 0): Rect {
  return {
    x: Math.floor(rect.left - pad),
    y: Math.floor(rect.top - pad),
    width: Math.ceil(rect.width + pad * 2),
    height: Math.ceil(rect.height + pad * 2)
  }
}

function scheduleDesktopRegion(): void {
  if (!isDesktopMode || regionTimer !== null) return
  regionTimer = window.setTimeout(() => {
    regionTimer = null
    reportDesktopRegion()
  }, 50)
}

function reportDesktopRegion(): void {
  if (!isDesktopMode) return
  const rects: Rect[] = []
  const pet = visibleScreenRect()
  if (pet && pet.width > 0 && pet.height > 0) {
    rects.push(rectFromDom(new DOMRect(pet.x, pet.y, pet.width, pet.height), 14))
  }
  if (!optionsEl.classList.contains('hidden')) {
    rects.push(rectFromDom(optionsEl.getBoundingClientRect(), 2))
  }
  if (statusEl.classList.contains('show')) {
    rects.push(rectFromDom(statusEl.getBoundingClientRect(), 2))
  }
  if (!importerEl.classList.contains('hidden')) {
    rects.push(rectFromDom(importerEl.getBoundingClientRect(), 2))
  }
  if (debugEl) {
    rects.push(rectFromDom(debugEl.getBoundingClientRect(), 2))
  }
  const key = JSON.stringify(rects)
  if (key !== lastRegionKey) {
    lastRegionKey = key
    console.log(`[pet] desktop region ${key}`)
  }
  const interactive =
    !optionsEl.classList.contains('hidden') || !importerEl.classList.contains('hidden')
  window.petAPI.setDesktopRegion(rects, interactive)
}

function fitModel(): void {
  if (activeKind === 'image') {
    if (!imageSprite) return
    if (!isDesktopMode && dragging) return
    const fitWidth = isDesktopMode ? 0.98 : 0.88
    const fitHeight = isDesktopMode ? 0.99 : 0.88
    const fit = isDesktopMode
      ? Math.min(
          (BASE_WINDOW_WIDTH * fitWidth) / baseModelWidth,
          (BASE_WINDOW_HEIGHT * fitHeight) / baseModelHeight
        )
      : Math.min(
          (app.screen.width * fitWidth) / baseModelWidth,
          (app.screen.height * fitHeight) / baseModelHeight
        )
    imageSprite.scale.set(fit * scaleMultiplier)
    const scale = imageSprite.scale.x
    if (isDesktopMode) {
      const targetX = app.screen.width * (0.5 + desktopOffsetX / 100)
      const targetY = app.screen.height * (0.7 + desktopOffsetY / 100)
      imageSprite.position.set(
        targetX - (baseModelWidth / 2) * scale,
        targetY - (baseModelHeight / 2) * scale
      )
    } else {
      imageSprite.position.set(
        app.screen.width / 2 - (baseModelWidth / 2) * scale,
        app.screen.height - 2 - baseModelHeight * scale
      )
    }
    scheduleDesktopRegion()
    return
  }
  if (activeKind === 'spine') {
    if (!isDesktopMode && dragging) return
    spine?.fit({
      width: app.screen.width,
      height: app.screen.height,
      scale: scaleMultiplier,
      desktopMode: isDesktopMode,
      offsetX: desktopOffsetX,
      offsetY: desktopOffsetY
    })
    scheduleDesktopRegion()
    return
  }
  if (!model) return
  if (!isDesktopMode && dragging) return
  // 普通窗口额外预留动作外扩空间；桌面模式画布本身已是整屏
  const fitWidth = isDesktopMode ? 0.98 : 0.88
  const fitHeight = isDesktopMode ? 0.99 : 0.88
  const fit = isDesktopMode
    ? Math.min(
        (BASE_WINDOW_WIDTH * fitWidth) / baseModelWidth,
        (BASE_WINDOW_HEIGHT * fitHeight) / baseModelHeight
      )
    : Math.min(
        (app.screen.width * fitWidth) / baseModelWidth,
        (app.screen.height * fitHeight) / baseModelHeight
      )
  model.scale.set(fit * scaleMultiplier)

  if (isDesktopMode) {
    model.anchor.set(0, 0)
    const local = visibleLocalBounds()
    const scale = model.scale.x
    const targetX = app.screen.width * (0.5 + desktopOffsetX / 100)
    const targetY = app.screen.height * (0.7 + desktopOffsetY / 100)
    if (local) {
      const centerX = (local.minX + local.maxX) / 2
      const centerY = (local.minY + local.maxY) / 2
      model.position.set(targetX - centerX * scale, targetY - centerY * scale)
    } else {
      model.position.set(
        targetX - (baseModelWidth / 2) * scale,
        targetY - (baseModelHeight / 2) * scale
      )
    }
  } else {
    model.anchor.set(0, 0)
    const local = visibleLocalBounds()
    const scale = model.scale.x
    if (local) {
      const centerX = (local.minX + local.maxX) / 2
      model.position.set(
        app.screen.width / 2 - centerX * scale,
        app.screen.height - 2 - local.maxY * scale
      )
    } else {
      model.position.set(
        app.screen.width / 2 - (baseModelWidth / 2) * scale,
        app.screen.height - 2 - baseModelHeight * scale
      )
    }
  }

  if (smokeMode) {
    const bounds = model.getBounds()
    const visible = visibleScreenRect()
    document.title = `scale=${scaleMultiplier} model=${model.scale.x.toFixed(2)} win=${window.innerWidth}x${window.innerHeight} app=${app.screen.width}x${app.screen.height}${isDesktopMode ? ' desktop' : ''}`
    const rect = canvas.getBoundingClientRect()
    setDebug(
      `fit scale=${scaleMultiplier} model=${model.scale.x.toFixed(3)} fit=${fit.toFixed(3)}\n` +
        `pos=${model.x.toFixed(0)},${model.y.toFixed(0)} anchor=${model.anchor.x},${model.anchor.y}\n` +
        `base=${baseModelWidth.toFixed(0)}x${baseModelHeight.toFixed(0)} bounds=${bounds.x.toFixed(0)},${bounds.y.toFixed(0)} ${bounds.width.toFixed(0)}x${bounds.height.toFixed(0)}\n` +
        `visible=${visible ? `${visible.x.toFixed(0)},${visible.y.toFixed(0)} ${visible.width.toFixed(0)}x${visible.height.toFixed(0)}` : 'none'}\n` +
        `canvas=${canvas.width}x${canvas.height} css=${rect.width.toFixed(0)}x${rect.height.toFixed(0)} style=${canvas.style.width}x${canvas.style.height}\n` +
        `win=${window.innerWidth}x${window.innerHeight} app=${app.screen.width}x${app.screen.height}`
    )
  }
  try {
    app.renderer.render(app.stage)
  } catch (error) {
    console.error('[pet] render after fit failed', error)
    setDebug(`render error ${String(error)}`)
  }
  scheduleDesktopRegion()
}

function queueDragMove(x: number, y: number): void {
  pendingDragPoint = { x, y }
  if (dragFrame) return
  dragFrame = window.requestAnimationFrame(() => {
    dragFrame = 0
    const point = pendingDragPoint
    pendingDragPoint = null
    if (point) window.petAPI.dragMove(point.x, point.y)
  })
}

function cancelPendingDragMove(): void {
  if (dragFrame) {
    window.cancelAnimationFrame(dragFrame)
    dragFrame = 0
  }
  pendingDragPoint = null
}

function resetExpressionState(instance: Live2DModel | null): void {
  const manager = (instance?.internalModel as any)?.motionManager?.expressionManager
  if (!manager) return
  try {
    // 先把“当前表情”指回默认表情，否则库在 motionFinish 后会 restoreExpression 把旧表情贴回来
    if (manager.defaultExpression) manager.currentExpression = manager.defaultExpression
    manager.reserveExpressionIndex = -1
    manager.stopAllExpressions?.()
    manager.resetExpression?.()
  } catch (error) {
    console.warn('[pet] reset expression failed', error)
  }
}

function startIdleMotion(): void {
  if (activeKind === 'spine') {
    spine?.playIdle()
    return
  }
  if (activeKind === 'image') return
  if (!model || !idleGroup || state !== 'idle') return
  const motions = motionGroups[idleGroup]
  if (!motions?.length) return
  const index = Math.floor(Math.random() * motions.length)
  void model.motion(idleGroup, index, MotionPriority.IDLE).catch(() => {
    // 动作播放失败时保持当前姿态
  })
}

function attachMotionFinish(instance: Live2DModel): void {
  const manager = (instance.internalModel as any).motionManager
  if (!manager?.on || manager.__petMotionFinishBound) return
  manager.__petMotionFinishBound = true
  manager.on('motionFinish', () => {
    if (model !== instance || state !== 'acting') return
    // 高倍速下动作可能在 120ms 内结束，判定阈值同步缩短
    const settleDelay = Math.max(10, 120 / playbackSpeed)
    if (!actionStartedAt || performance.now() - actionStartedAt < settleDelay) return
    finishAction(instance, actionToken)
  })
}

function pickAction(): { group: string; index: number } | null {
  const groups = Object.keys(motionGroups).filter((group) => motionGroups[group]?.length)
  if (!groups.length) return null
  const blocked = /idle|standby|loop|exp|expression|face/i
  const composite = /(^|_)(start|end|loop)$/i
  const body = /(^|_)(b|body|motion|action|tap)(_|$)/i
  const usable = groups.filter((group) => group !== idleGroup && !blocked.test(group))
  const oneShot = usable.filter((group) => !composite.test(group))
  const preferred = oneShot.filter((group) => body.test(group))
  const candidates = preferred.length ? preferred : oneShot.length ? oneShot : usable.length ? usable : groups
  const group = candidates[Math.floor(Math.random() * candidates.length)]
  const index = Math.floor(Math.random() * motionGroups[group].length)
  return { group, index }
}

async function bounce(): Promise<void> {
  if (!model) return
  const currentModel = model
  const baseY = currentModel.y
  const token = ++actionToken
  state = 'acting'
  syncTickerRate()
  resetFpsSample()
  const start = performance.now()
  const duration = Math.max(120, 360 / playbackSpeed)
  await new Promise<void>((resolveBounce) => {
    const step = (): void => {
      if (token !== actionToken || model !== currentModel) {
        currentModel.y = baseY
        resolveBounce()
        return
      }
      const elapsed = performance.now() - start
      currentModel.y = baseY - Math.sin(Math.min(1, elapsed / duration) * Math.PI) * 12
      if (elapsed >= duration) {
        currentModel.y = baseY
        resolveBounce()
        return
      }
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  })
  if (token === actionToken && model === currentModel) {
    state = 'idle'
    resetExpressionState(currentModel)
    syncTickerRate()
    resetFpsSample()
  }
}

function finishAction(currentModel: Live2DModel, token: number): void {
  if (token !== actionToken || model !== currentModel) return
  clearTimers()
  state = 'idle'
  resetExpressionState(currentModel)
  syncTickerRate()
  resetFpsSample()
  console.log('[pet] motion finished, back to idle')
  startIdleMotion()
}

function finishSpineAction(): void {
  clearTimers()
  if (state !== 'acting') return
  state = 'idle'
  spine?.playIdle()
  syncTickerRate()
  resetFpsSample()
  console.log('[pet] spine action finished, back to idle')
  scheduleDesktopRegion()
}

async function triggerRandomMotion(): Promise<void> {
  if (!model || state !== 'idle' || busy) return
  const currentModel = model
  const action = pickAction()
  if (!action) {
    await bounce()
    startIdleMotion()
    return
  }

  state = 'acting'
  syncTickerRate()
  resetFpsSample()
  const token = ++actionToken
  clearTimers()
  console.log(`[pet] motion ${action.group}#${action.index}`)

  const manager = (currentModel.internalModel as any).motionManager
  const motion = manager?.loadMotion
    ? await manager.loadMotion(action.group, action.index).catch(() => null)
    : null
  motion?.setIsLoop?.(false)

  const started = await currentModel
    .motion(action.group, action.index, MotionPriority.NORMAL)
    .catch(() => false)
  if (token !== actionToken || model !== currentModel) return
  if (!started) {
    console.warn(`[pet] motion ${action.group}#${action.index} failed, fallback bounce`)
    state = 'idle'
    await bounce()
    startIdleMotion()
    return
  }

  actionStartedAt = performance.now()
  actionTimer = window.setTimeout(() => {
    if (token !== actionToken || state !== 'acting' || model !== currentModel) return
    console.warn('[pet] motion timeout, back to idle')
    manager?.stopAllMotions?.()
    finishAction(currentModel, token)
  }, actionTimeoutMs())
}

async function triggerRandomAction(): Promise<void> {
  if (activeKind === 'image') return
  if (activeKind === 'spine') {
    if (!spine?.hasSkeleton || state !== 'idle' || busy) return
    const action = spine.playRandomAction()
    if (!action) {
      showStatus('这个 Spine 模型没有可播放的身体动作', false, 1800)
      return
    }
    state = 'acting'
    actionToken += 1
    clearTimers()
    syncTickerRate()
    resetFpsSample()
    actionStartedAt = performance.now()
    console.log(`[pet] spine action ${action.name}`)
    actionTimer = window.setTimeout(() => {
      if (state !== 'acting' || activeKind !== 'spine') return
      console.warn('[pet] spine action timeout, back to idle')
      finishSpineAction()
    }, actionTimeoutMs())
    scheduleDesktopRegion()
    return
  }
  await triggerRandomMotion()
}

function handleClick(): void {
  if (activeKind === 'image') {
    if (!imageSprite) openImporter()
    return
  }
  if (activeKind === 'spine' ? !spine?.hasSkeleton : !model) {
    openImporter()
    return
  }
  void triggerRandomAction()
}

function ensureSpineRenderer(): SpineRenderer {
  if (!spine) {
    spine = new SpineRenderer(spineCanvas)
    spine.onActionComplete = () => finishSpineAction()
    spine.onLayoutChanged = () => scheduleDesktopRegion()
  }
  spine.setSpeed(playbackSpeed)
  spine.setDprCap(PERFORMANCE_PRESETS[performanceMode].dprCap)
  return spine
}

function disposeImageSprite(): void {
  if (!imageSprite) return
  app.stage.removeChild(imageSprite)
  // 纹理可能仍被 PIXI 的 TextureCache 复用，不在这里销毁
  imageSprite.destroy({ texture: false, baseTexture: false })
  imageSprite = null
}

function loadTexture(url: string): Promise<Texture> {
  return new Promise((resolve, reject) => {
    const texture = Texture.from(url)
    const base = texture.baseTexture
    if (base.valid) {
      resolve(texture)
      return
    }
    const cleanup = (): void => {
      base.off('loaded', onLoaded)
      base.off('error', onError)
    }
    const onLoaded = (): void => {
      cleanup()
      resolve(texture)
    }
    const onError = (): void => {
      cleanup()
      texture.destroy(true)
      reject(new Error(`图片加载失败：${url}`))
    }
    base.once('loaded', onLoaded)
    base.once('error', onError)
  })
}

async function loadImageModel(info: ModelInfo, token: number): Promise<void> {
  const texture = await loadTexture(info.url)
  if (token !== modelLoadToken) return

  if (model) {
    app.stage.removeChild(model)
    model.destroy()
    model = null
  }
  spine?.unload()
  disposeImageSprite()

  const sprite = new Sprite(texture)
  sprite.anchor.set(0, 0)
  app.stage.addChild(sprite)
  imageSprite = sprite
  activeKind = 'image'
  canvas.style.display = 'block'
  spineCanvas.style.display = 'none'
  motionGroups = {}
  idleGroup = null
  lastDrawableDump = null
  baseModelWidth = texture.width || 1000
  baseModelHeight = texture.height || 1000

  state = 'idle'
  fitModel()
  syncTickerRate()
  closeImporter()
  hideStatus()
  showStatus(isDesktopMode ? '左键互动 · 右键选项' : '拖动移动 · 点击互动', false, 2600)
  console.log(`[pet] image model ready: ${info.name}; ${baseModelWidth}x${baseModelHeight}`)
  window.setTimeout(() => {
    fitModel()
    scheduleDesktopRegion()
  }, 260)
}

async function loadModel(info: ModelInfo): Promise<void> {
  const token = ++modelLoadToken
  const previousKind = activeKind
  const hadModel = Boolean(model) || Boolean(spine?.hasSkeleton) || Boolean(imageSprite)
  clearTimers()
  actionToken += 1
  state = 'loading'
  showStatus(`正在加载 ${info.name}…`, true)

  if (info.kind === 'image') {
    try {
      await loadImageModel(info, token)
    } catch (error) {
      console.error('[pet] load image model failed', error)
      state = hadModel ? 'idle' : 'empty'
      syncTickerRate()
      if (!hadModel) openImporter({ error: `图片加载失败：${errorText(error)}` })
    }
    return
  }

  if (info.kind === 'spine') {
    try {
      const renderer = ensureSpineRenderer()
      await renderer.load(info)
      if (token !== modelLoadToken) return

      spineCanvas.style.display = 'block'
      canvas.style.display = 'none'
      activeKind = 'spine'
      applyPlaybackSpeed()
      app.ticker.stop()
      disposeImageSprite()
      if (model) {
        app.stage.removeChild(model)
        model.destroy()
        model = null
      }
      motionGroups = {}
      idleGroup = null
      lastDrawableDump = null

      state = 'idle'
      fitModel()
      syncTickerRate()
      closeImporter()
      hideStatus()
      showStatus(isDesktopMode ? '左键互动 · 右键选项' : '拖动移动 · 点击互动', false, 2600)
      console.log(
        `[pet] spine model ready: ${info.name}; idle=${renderer.idle ?? 'none'}; actions=${renderer.actionCount}`
      )
      window.setTimeout(() => {
        fitModel()
        scheduleDesktopRegion()
      }, 260)
      startIdleMotion()

      if (smokeMode) {
        window.setTimeout(() => {
          console.log('[pet] smoke click spine')
          handleClick()
        }, 1500)
        window.setTimeout(() => {
          console.log(`[pet] smoke state=${state}`)
        }, 4500)
      }
    } catch (error) {
      console.error('[pet] load spine model failed', error)
      if (previousKind === 'spine' && spine?.hasSkeleton) {
        spineCanvas.style.display = 'block'
        canvas.style.display = 'none'
        activeKind = 'spine'
        state = 'idle'
        syncTickerRate()
      } else if (previousKind === 'image' && imageSprite) {
        activeKind = 'image'
        canvas.style.display = 'block'
        spineCanvas.style.display = 'none'
        state = 'idle'
        syncTickerRate()
      } else if (model) {
        activeKind = 'live2d'
        canvas.style.display = 'block'
        spineCanvas.style.display = 'none'
        state = 'idle'
        syncTickerRate()
      } else {
        state = 'empty'
        app.ticker.stop()
        spine?.setRunning(false)
      }
      openImporter({ error: `模型加载失败：${errorText(error)}` })
    }
    return
  }

  try {
    const next = await Live2DModel.from(info.url, { autoInteract: false })
    if (token !== modelLoadToken) {
      next.destroy()
      return
    }
    if (model) {
      app.stage.removeChild(model)
      model.destroy()
    }
    model = next
    app.stage.addChild(model)
    activeKind = 'live2d'
    applyPlaybackSpeed()
    disposeImageSprite()
    spine?.unload()
    canvas.style.display = 'block'
    spineCanvas.style.display = 'none'
    if (debugDump) dumpDrawables((next.internalModel as any)?.coreModel)
    installBoneFilter(next)
    model.anchor.set(0.5, 1)
    model.scale.set(1)
    baseModelWidth = model.width || 1000
    baseModelHeight = model.height || 1000
    fitModel()
    motionGroups = motionDefinitions()
    idleGroup = chooseIdleGroup()
    const manager = (next.internalModel as any).motionManager
    if (idleGroup && manager?.groups) manager.groups.idle = idleGroup
    attachMotionFinish(next)
    resetExpressionState(next)
    state = 'idle'
    syncTickerRate()
    closeImporter()
    hideStatus()
    showStatus(isDesktopMode ? '左键互动 · 右键选项' : '拖动移动 · 点击互动', false, 2600)
    console.log(
      `[pet] model ready: ${info.name}; idle=${idleGroup ?? 'none'}; groups=${Object.keys(
        motionGroups
      ).join(',')}`
    )
    window.setTimeout(() => {
      fitModel()
      scheduleDesktopRegion()
    }, 260)
    startIdleMotion()

    if (smokeMode) {
      window.setTimeout(() => {
        if (!model) return
        const bounds = model.getBounds()
        const x = bounds.x + bounds.width / 2
        const y = bounds.y + bounds.height * 0.62
        console.log(`[pet] smoke click ${x},${y}`)
        handleClick()
      }, 1500)
      window.setTimeout(() => {
        console.log(`[pet] smoke state=${state}`)
      }, 4500)
    }
  } catch (error) {
    console.error('[pet] load model failed', error)
    if (hadModel) {
      state = 'idle'
      syncTickerRate()
    } else {
      state = 'empty'
      app.ticker.stop()
    }
    openImporter({ error: `模型加载失败：${errorText(error)}` })
  }
}

async function importRemote(): Promise<void> {
  if (busy) return
  const value = inputEl.value.trim()
  if (!value) {
    setImporterMessage('请输入模型 ID 或资源链接', true)
    return
  }
  setBusy(true)
  setImporterMessage('准备导入…')
  try {
    const result = await window.petAPI.importRemote(value)
    handleImportResult(result)
  } finally {
    setBusy(false)
  }
}

function handleImportResult(result: ImportResult): void {
  const imported = result.imported?.length
    ? result.imported
    : result.meta
      ? [result.meta]
      : []
  if (result.ok && imported.length) {
    const meta = result.meta ?? imported[0]
    if (imported.length > 1) {
      const summary = `已导入 ${imported.length} 个模型 / 资源`
      setImporterMessage(summary)
      showStatus(summary, false, 2600)
      void window.petAPI.listModels().then((list) => {
        availableModels = list
        updateModelSelect()
      })
    } else {
      setImporterMessage('')
    }
    // 桌面模式由主进程通知桌面窗口加载，隐藏的主窗口不再保留第二份模型
    if (!isDesktopMode && desktopModeEnabled) return
    void loadModel(meta)
    return
  }
  if (result.canceled) return
  setImporterMessage(result.error ?? '导入失败', true)
}

async function importLocal(kind: 'file' | 'folder'): Promise<void> {
  if (busy) return
  setBusy(true)
  setImporterMessage(kind === 'file' ? '请选择模型文件…' : '请选择模型文件夹…')
  try {
    const result =
      kind === 'file'
        ? await window.petAPI.importLocalFile()
        : await window.petAPI.importLocalFolder()
    handleImportResult(result)
  } finally {
    setBusy(false)
  }
}

async function importBatch(kind: 'folder' | 'files'): Promise<void> {
  if (busy) return
  setBusy(true)
  setImporterMessage(
    kind === 'folder' ? '请选择包含多个模型的根文件夹…' : '请选择要批量导入的模型文件…'
  )
  try {
    const result =
      kind === 'folder'
        ? await window.petAPI.importLocalBatchFolder()
        : await window.petAPI.importLocalBatchFiles()
    if (result.canceled) {
      setImporterMessage('')
      return
    }
    if (!result.ok) {
      setImporterMessage(result.error ?? '批量导入失败', true)
      return
    }
    const failed = result.failed.length
    const summary = `已导入 ${result.imported.length} 个模型${failed ? `，失败 ${failed} 个` : ''}`
    setImporterMessage(
      failed ? `${summary}：${result.failed[0]?.error ?? ''}` : summary,
      failed > 0
    )
    if (failed) console.warn('[pet] batch import failures', result.failed)
    showStatus(summary, false, 2600)
    availableModels = await window.petAPI.listModels()
    updateModelSelect()
  } catch (error) {
    setImporterMessage(`批量导入失败：${String(error)}`, true)
  } finally {
    setBusy(false)
  }
}

async function renameActiveModel(): Promise<void> {
  const id = activeModelId
  if (!id) {
    showStatus('请先选择模型', true, 1800)
    return
  }
  const name = modelNameInput.value.trim()
  if (!name) {
    showStatus('名称不能为空', true, 1800)
    modelNameInput.focus()
    return
  }
  const result = await window.petAPI.renameModel(id, name)
  if (!result.ok || !result.info) {
    showStatus(result.error ?? '重命名失败', true, 2200)
    return
  }
  const index = availableModels.findIndex((model) => model.id === result.info!.id)
  if (index >= 0) availableModels[index] = result.info
  else availableModels = [result.info, ...availableModels]
  updateModelSelect()
  modelNameInput.value = result.info.name
  showStatus(`已重命名为 ${result.info.name}`, false, 2000)
}

async function resetDisplay(): Promise<void> {
  const result = await window.petAPI.resetDisplay()
  scaleMultiplier = desktopModeEnabled ? result.desktopScale : result.scale
  desktopOffsetX = result.offsetX
  desktopOffsetY = result.offsetY
  playbackSpeed = clampSpeed(result.speed)
  updateScaleUI()
  updateOffsetUI()
  updateSpeedUI()
  applyPlaybackSpeed()
  fitModel()
  showStatus('已恢复默认显示设置', false, 1800)
}

function formatVersion(version: string): string {
  const parts = version.split('.')
  return `v${parts.slice(0, 2).join('.')}`
}

window.petAPI.onInit((initial) => {
  desktopModeEnabled = initial.config.desktopMode
  desktopModeEl.checked = desktopModeEnabled
  document.body.classList.toggle('desktop-mode', desktopModeEnabled)
  normalScale = initial.config.scale
  scaleMultiplier = desktopModeEnabled ? initial.config.desktopScale : initial.config.scale
  desktopOffsetX = initial.config.desktopOffsetX
  desktopOffsetY = initial.config.desktopOffsetY
  autoPlayState = normalizeAutoPlayUI(initial.config.autoPlay)
  playbackSpeed = clampSpeed(initial.config.speed ?? DEFAULT_SPEED)
  availableModels = initial.models
  activeModelId = initial.config.modelId ?? ''
  brandVersionEl.textContent = formatVersion(initial.version)
  applyTheme(initial.theme ?? DEFAULT_THEME_UI)
  applyPerformanceMode(initial.performanceMode ?? 'eco')
  updateScaleUI()
  updateOffsetUI()
  updateSpeedUI()
  applyPlaybackSpeed()
  updateAutoPlayUI()
  updateModelSelect()
  if (optionsMode) openOptions()
  if (!initial.models.length) {
    showStatus('还没有模型，请点击「导入模型…」', true)
  }
})

window.petAPI.onLoadModel((info) => {
  activeModelId = info.id
  if (!availableModels.some((item) => item.id === info.id)) {
    availableModels = [info, ...availableModels]
  }
  updateModelSelect()
  void loadModel(info)
})

window.petAPI.onOpenImporter((payload) => {
  openImporter(payload)
})

window.petAPI.onImportProgress((progress) => {
  if (!importerEl.classList.contains('hidden')) {
    setImporterMessage(progress.message)
  }
  if (progress.stage === 'done') {
    showStatus(progress.message, false, 1600)
  } else {
    showStatus(progress.message, true)
  }
})

window.petAPI.onScale((state) => {
  setDebug(`scale event ${state.scale} ${state.width}x${state.height}`)
  scaleMultiplier = state.scale
  updateScaleUI()
  fitModel()
  try {
    app.renderer.resize(state.width, state.height)
    fitModel()
    window.setTimeout(fitModel, 120)
  } catch (error) {
    console.error('[pet] resize after scale failed', error)
    setDebug(`resize error ${String(error)}`)
  }
  scheduleDesktopRegion()
})

window.petAPI.onDesktopState((state) => {
  desktopModeEnabled = state.enabled
  desktopModeEl.checked = state.enabled
  document.body.classList.toggle('desktop-mode', state.enabled)
  desktopOffsetX = state.offsetX
  desktopOffsetY = state.offsetY
  updateOffsetUI()
  if (state.enabled) {
    scaleMultiplier = state.scale
    updateScaleUI()
    if (isDesktopMode) fitModel()
    scheduleDesktopRegion()
  } else {
    scaleMultiplier = normalScale
    updateScaleUI()
    if (isDesktopMode) fitModel()
  }
})

window.petAPI.onOpenOptions(() => openOptions())

window.petAPI.onOpenTheme(() => {
  if (!optionsMode) return
  openOptions()
  openThemeDialog()
})

window.petAPI.onThemeUpdated((theme) => {
  applyTheme(theme)
})

window.petAPI.onPerformanceMode((mode) => {
  applyPerformanceMode(mode)
})

window.petAPI.onDesktopInput((button) => {
  if (button === 'right') window.petAPI.requestOptions()
  else handleClick()
})

window.petAPI.onAutoPlay(() => {
  void triggerRandomAction()
})

window.petAPI.onAutoPlayState((state) => {
  autoPlayState = normalizeAutoPlayUI(state)
  updateAutoPlayUI()
})

window.petAPI.onSpeed((speed) => {
  playbackSpeed = clampSpeed(speed)
  applyPlaybackSpeed()
  updateSpeedUI()
})

window.petAPI.onModelsUpdated((list) => {
  availableModels = list
  if (activeModelId && !list.some((model) => model.id === activeModelId)) {
    activeModelId = list[0]?.id ?? ''
  }
  ensurePendingModel()
  updateModelSelect()
  if (!optionsEl.classList.contains('hidden')) {
    modelNameInput.value = activeModelName()
  }
  if (!managerEl.classList.contains('hidden')) {
    for (const id of [...managerSelected]) {
      if (!list.some((model) => model.id === id)) managerSelected.delete(id)
    }
    renderModelManager()
  }
})

// 主进程 fs.watch 检测到壁纸包变化后主动推送快照，无需重启 Casepet。
window.petAPI.onWallpaperLibraryChanged((snapshot) => {
  applyWallpaperSnapshot(snapshot)
  if (!snapshot.missing.length && !snapshot.registry.issues.length) {
    setThemeWallpaperStatus('检测到壁纸库变化，已自动刷新。')
  }
})

window.petAPI.onUnload(() => {
  modelLoadToken += 1
  actionToken += 1
  clearTimers()
  state = 'empty'
  app.ticker.stop()
  if (model) {
    app.stage.removeChild(model)
    model.destroy()
    model = null
  }
  disposeImageSprite()
  spine?.dispose()
  spine = null
  activeKind = 'live2d'
  canvas.style.display = 'block'
  spineCanvas.style.display = 'none'
  motionGroups = {}
  idleGroup = null
  lastDrawableDump = null
  closeOptions()
  closeImporter()
  hideStatus()
})

importBtn.addEventListener('click', () => void importRemote())
localFileBtn.addEventListener('click', () => void importLocal('file'))
localFolderBtn.addEventListener('click', () => void importLocal('folder'))
batchFolderBtn.addEventListener('click', () => void importBatch('folder'))
batchFilesBtn.addEventListener('click', () => void importBatch('files'))
closeBtn.addEventListener('click', () => closeImporter())
inputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') void importRemote()
})

closeOptionsBtn.addEventListener('click', () => closeOptions())
scaleSlider.addEventListener('input', () => applyScaleValue(Number(scaleSlider.value) / 100))
scaleMinusBtn.addEventListener('click', () => applyScaleValue(scaleMultiplier - SCALE_STEP))
scalePlusBtn.addEventListener('click', () => applyScaleValue(scaleMultiplier + SCALE_STEP))
speedSlider.addEventListener('input', () =>
  setPlaybackSpeed(speedFromSlider(Number(speedSlider.value)), false)
)
speedSlider.addEventListener('change', () => void window.petAPI.setSpeed(playbackSpeed))
speedMinusBtn.addEventListener('click', () => stepPlaybackSpeed(-1))
speedPlusBtn.addEventListener('click', () => stepPlaybackSpeed(1))
desktopModeEl.addEventListener('change', () => {
  desktopModeEnabled = desktopModeEl.checked
  void window.petAPI.setDesktopMode(desktopModeEnabled)
})
visibleToggleEl.addEventListener('change', () => {
  void window.petAPI.setVisible(visibleToggleEl.checked)
})
autoPlayToggleEl.addEventListener('change', pushAutoPlayState)
autoPlayRandomEl.addEventListener('change', pushAutoPlayState)
for (const input of [autoPlayIntervalEl, autoPlayMinEl, autoPlayMaxEl]) {
  input.addEventListener('change', pushAutoPlayState)
  input.addEventListener('focus', () => input.select())
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      pushAutoPlayState()
      input.blur()
    }
  })
}
offsetXSlider.addEventListener('input', () =>
  applyOffsetValue(Number(offsetXSlider.value), desktopOffsetY)
)
offsetYSlider.addEventListener('input', () =>
  applyOffsetValue(desktopOffsetX, Number(offsetYSlider.value))
)
offsetXMinusBtn.addEventListener('click', () => applyOffsetValue(desktopOffsetX - 1, desktopOffsetY))
offsetXPlusBtn.addEventListener('click', () => applyOffsetValue(desktopOffsetX + 1, desktopOffsetY))
offsetYMinusBtn.addEventListener('click', () => applyOffsetValue(desktopOffsetX, desktopOffsetY - 1))
offsetYPlusBtn.addEventListener('click', () => applyOffsetValue(desktopOffsetX, desktopOffsetY + 1))
modelSelectEl.addEventListener('click', () => toggleModelMenu())
modelSelectEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    toggleModelMenu()
  }
})
modelDeleteActionEl.addEventListener('click', () => {
  const id = pendingDeleteModelId
  closeModelContextMenu()
  if (id) void deleteModelWithConfirm(id)
})
modelUseBtn.addEventListener('click', useSelectedModel)
modelManageBtn.addEventListener('click', openModelManager)
managerCloseBtn.addEventListener('click', closeModelManager)
managerCancelBtn.addEventListener('click', closeModelManager)
managerEl.addEventListener('click', (event) => {
  if (event.target === managerEl) closeModelManager()
})
managerSelectAllEl.addEventListener('change', () => {
  managerSelected.clear()
  if (managerSelectAllEl.checked) {
    for (const model of availableModels) managerSelected.add(model.id)
  }
  renderModelManager()
})
managerExportBtn.addEventListener('click', () => void exportSelectedModels())
managerDeleteBtn.addEventListener('click', () => void deleteSelectedModels())
performanceModesEl.addEventListener('click', (event) => {
  const target = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.perf-option')
  if (!target) return
  const mode = target.dataset.mode as PerformanceMode | undefined
  if (!mode || mode === performanceMode) return
  applyPerformanceMode(mode, false)
  window.petAPI
    .setPerformanceMode(mode)
    .then((saved) => applyPerformanceMode(saved))
    .catch((error) => {
      console.warn('[pet] 保存性能模式失败', error)
      updatePerformanceUI()
    })
})
confirmCancelBtn.addEventListener('click', () => resolveConfirm(false))
confirmDeleteBtn.addEventListener('click', () => resolveConfirm(true))
confirmDialogEl.addEventListener('click', (event) => {
  if (event.target === confirmDialogEl) resolveConfirm(false)
})
modelRenameBtn.addEventListener('click', () => void renameActiveModel())
autoLaunchEl.addEventListener('change', () => {
  const wanted = autoLaunchEl.checked
  window.petAPI
    .setAutoLaunch(wanted)
    .then((saved) => {
      autoLaunchEl.checked = saved
      if (saved !== wanted) showStatus('开机自启动仅在安装版中可用', false, 2400)
    })
    .catch((error) => {
      console.warn('[pet] 设置开机自启动失败', error)
      autoLaunchEl.checked = !wanted
    })
})
modelNameInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault()
    void renameActiveModel()
  }
})
optionsResetBtn.addEventListener('click', () => void resetDisplay())
optionsRefreshBtn.addEventListener('click', () => {
  showStatus('正在刷新…', true)
  void window.petAPI.refresh()
})
optionsOpenModelsBtn.addEventListener('click', () => {
  void window.petAPI.openModelsDir()
})
optionsOpenThemeBtn.addEventListener('click', () => openThemeDialog())
dynamicEntryBtn.addEventListener('click', () => {
  openThemeDialog()
  focusDynamicWallpaperCard()
})
themeBackgroundEl.addEventListener('input', previewThemeFromControls)
themeAccentEl.addEventListener('input', previewThemeFromControls)
themeOpacityEl.addEventListener('input', previewThemeFromControls)
themeCloseBtn.addEventListener('click', closeThemeDialog)
themeDoneBtn.addEventListener('click', closeThemeDialog)
themeWallpaperRefreshBtn.addEventListener('click', () => {
  themeWallpaperRefreshBtn.disabled = true
  setThemeWallpaperStatus('正在重新扫描内置、用户与 packs 壁纸包…')
  void refreshWallpaperList('壁纸库已刷新').finally(() => {
    themeWallpaperRefreshBtn.disabled = false
  })
})
themeWallpaperMoreBtn.addEventListener('click', () => {
  void window.petAPI.openWallpaperGallery()
})
themeResetBtn.addEventListener('click', () => {
  if (themeSaveTimer) {
    window.clearTimeout(themeSaveTimer)
    themeSaveTimer = null
  }
  void window.petAPI.resetTheme()
})
themeDialogEl.addEventListener('click', (event) => {
  if (event.target === themeDialogEl) closeThemeDialog()
})

dynamicSettingsToggle.addEventListener('click', () => {
  const hidden = dynamicSettingsBody.classList.toggle('hidden')
  dynamicSettingsToggle.textContent = hidden ? '时间表与选项 ▾' : '时间表与选项 ▴'
})
dynamicSlotsEl.addEventListener('input', (event) => {
  const target = event.target as HTMLInputElement | null
  if (target?.dataset.field === 'time') validateDynamicSlotTimes()
})
dynamicSlotsEl.addEventListener('change', (event) => {
  const target = event.target as HTMLInputElement | HTMLSelectElement | null
  if (!currentDynamicState || !target?.dataset.slotId) return
  const slotId = target.dataset.slotId
  const field = target.dataset.field
  if (field !== 'label' && field !== 'time' && field !== 'image') return
  if (field === 'time') {
    // 先按输入框草稿值校验重复时间；有重复时保留用户输入但不保存。
    const slots = validateDynamicSlotTimes()
    if (!slots.length) return
    if (slots.some((slot) => !slot.time)) {
      setDynamicStatus('请为每个时段选择有效时间。', true)
      return
    }
    void persistDynamicConfig({ ...currentDynamicState.config, slots })
    return
  }
  const slots = currentDynamicState.config.slots.map((slot) => {
    if (slot.id !== slotId) return slot
    if (field === 'image') return { ...slot, image: target.value }
    return { ...slot, label: target.value.slice(0, 24) }
  })
  void persistDynamicConfig({ ...currentDynamicState.config, slots })
})
dynamicSlotsEl.addEventListener('click', (event) => {
  const target = (event.target as HTMLElement).closest<HTMLButtonElement>(
    '[data-action="remove"]'
  )
  if (!target?.dataset.slotId) return
  void removeDynamicSlot(target.dataset.slotId)
})
dynamicSlotAddBtn.addEventListener('click', () => void addDynamicSlot())
dynamicGroupApplyBtn.addEventListener('click', () => void loadSelectedGroup())
dynamicTransitionEl.addEventListener('input', () => {
  dynamicTransitionValueEl.textContent = `${Number(dynamicTransitionEl.value).toFixed(1)} 秒`
})
dynamicTransitionEl.addEventListener('change', () => {
  if (!currentDynamicState) return
  void persistDynamicConfig({
    ...currentDynamicState.config,
    transitionMs: Math.round(Number(dynamicTransitionEl.value) * 1000)
  })
})
dynamicTimezoneEl.addEventListener('change', () => {
  if (!currentDynamicState) return
  void persistDynamicConfig({
    ...currentDynamicState.config,
    timezone: dynamicTimezoneEl.value
  })
})
dynamicStandaloneEl.addEventListener('change', () => {
  if (!currentDynamicState) return
  void persistDynamicConfig({
    ...currentDynamicState.config,
    standaloneMode: dynamicStandaloneEl.value as StandaloneWallpaperMode
  })
})
dynamicEnabledEl.addEventListener('change', () => {
  if (dynamicEnabledEl.checked) {
    if (dynamicSlotDuplicates.length) {
      dynamicEnabledEl.checked = false
      setDynamicStatus(
        `该时间已存在：${dynamicSlotDuplicates.join(
          '、'
        )}；请修改为唯一时间后再启用/应用。`,
        true
      )
      return
    }
    void runDynamicAction(
      () => window.petAPI.applyDynamicWallpaper(),
      '正在启用内置动态壁纸…'
    )
  } else {
    void runDynamicAction(
      () => window.petAPI.stopDynamicWallpaper(),
      '正在停止动态壁纸…'
    )
  }
})
dynamicPreviewBtn.addEventListener('click', () => openWallpaperPreview())
dynamicApplyBtn.addEventListener('click', () => {
  void runDynamicAction(
    () => window.petAPI.applyDynamicWallpaper(),
    '正在启用内置动态壁纸…'
  )
})
dynamicRestoreBtn.addEventListener('click', () => {
  void runDynamicAction(
    () => window.petAPI.restoreStaticWallpaper(),
    '正在恢复静态壁纸…'
  )
})
dynamicFolderBtn.addEventListener('click', () => {
  void runDynamicAction(
    () => window.petAPI.openDynamicWallpaperExportFolder(),
    '正在导出 Lively 包…'
  )
})
previewTimeEl.addEventListener('input', () =>
  updatePreviewAt(Number(previewTimeEl.value))
)
previewNowBtn.addEventListener('click', () => {
  if (!currentDynamicState) return
  previewSlotId = ''
  previewImageSrc = ''
  updatePreviewAt(
    minutesInTimezone(new Date(), currentDynamicState.config.timezone),
    true
  )
})
previewOpenBtn.addEventListener('click', () => {
  void runDynamicAction(
    () => window.petAPI.openDynamicWallpaperPreview(),
    '正在导出并打开浏览器预览…'
  )
})
previewCloseBtn.addEventListener('click', closeWallpaperPreview)
previewDoneBtn.addEventListener('click', closeWallpaperPreview)
previewDialogEl.addEventListener('click', (event) => {
  if (event.target === previewDialogEl) closeWallpaperPreview()
})
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  if (!confirmDialogEl.classList.contains('hidden')) {
    resolveConfirm(false)
    return
  }
  if (!managerEl.classList.contains('hidden')) {
    closeModelManager()
    return
  }
  if (!previewDialogEl.classList.contains('hidden')) {
    closeWallpaperPreview()
    return
  }
  if (!themeDialogEl.classList.contains('hidden')) {
    closeThemeDialog()
    return
  }
  if (
    !modelMenuEl.classList.contains('hidden') ||
    !modelContextMenuEl.classList.contains('hidden')
  ) {
    closeFloatingMenus()
    return
  }
  if (!importerEl.classList.contains('hidden')) {
    closeImporter()
    return
  }
  closeOptions()
})

document.addEventListener('pointerdown', (event) => {
  const target = event.target as HTMLElement | null
  if (!target) return
  if (
    target.closest(
      '#model-menu, #model-select, #model-context-menu, #confirm-dialog, #model-manager'
    )
  ) {
    return
  }
  closeFloatingMenus()
})

window.addEventListener('pointerdown', (event) => {
  if (optionsMode) return
  const target = event.target as HTMLElement | null
  if (target?.closest('.panel')) return
  if (event.button !== 0) return
  cancelPendingDragMove()
  pointer.active = true
  pointer.id = event.pointerId
  pointer.startX = event.clientX
  pointer.startY = event.clientY
  pointer.screenX = event.screenX
  pointer.screenY = event.screenY
  pointer.moved = false
  dragging = false
  if (isDesktopMode) return
  try {
    activeCanvas().setPointerCapture(event.pointerId)
  } catch {
    // 某些环境不支持指针捕获，不影响点击
  }
  window.petAPI.dragStart(event.screenX, event.screenY)
})

window.addEventListener('pointermove', (event) => {
  if (!pointer.active || event.pointerId !== pointer.id) return
  const distance = Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY)
  if (!pointer.moved && distance > 5) {
    pointer.moved = true
    if (!isDesktopMode) {
      dragging = true
      document.body.classList.add('dragging')
    }
  }
  if (pointer.moved && !isDesktopMode) {
    event.preventDefault()
    queueDragMove(event.screenX, event.screenY)
  }
})

window.addEventListener('pointerup', (event) => {
  if (!pointer.active || event.pointerId !== pointer.id) return
  const wasMoved = pointer.moved
  pointer.active = false
  if (isDesktopMode) {
    handleClick()
    return
  }
  document.body.classList.remove('dragging')
  cancelPendingDragMove()
  window.petAPI.dragEnd()
  try {
    activeCanvas().releasePointerCapture(event.pointerId)
  } catch {
    // 指针可能已经被系统释放
  }
  if (wasMoved) {
    dragging = false
    console.log(
      `[pet] drag end scale=${model ? model.scale.x.toFixed(3) : 'none'} window=${window.innerWidth}x${window.innerHeight}`
    )
    window.requestAnimationFrame(fitModel)
  } else {
    handleClick()
  }
})

window.addEventListener('pointercancel', () => {
  if (!pointer.active) return
  const pointerId = pointer.id
  pointer.active = false
  if (isDesktopMode) return
  document.body.classList.remove('dragging')
  cancelPendingDragMove()
  window.petAPI.dragEnd()
  dragging = false
  try {
    activeCanvas().releasePointerCapture(pointerId)
  } catch {
    // 指针可能已经被系统释放
  }
  window.requestAnimationFrame(fitModel)
})

window.addEventListener('resize', () => {
  if (dragging) return
  window.requestAnimationFrame(fitModel)
  scheduleDesktopRegion()
})

document.addEventListener('visibilitychange', () => {
  syncTickerRate()
  resetFpsSample()
  if (!isDesktopMode || document.hidden) return
  window.setTimeout(() => {
    fitModel()
    scheduleDesktopRegion()
  }, 80)
})

window.addEventListener('contextmenu', (event) => {
  event.preventDefault()
  const target = event.target as HTMLElement | null
  if (target?.closest('.panel')) return
  if (optionsMode || isDesktopMode) return
  window.petAPI.requestOptions()
})

if (!(window as any).Live2DCubismCore) {
  console.error('[pet] Live2DCubismCore 未加载')
  showStatus('Cubism Core 未加载，无法渲染模型', true)
}

updateScaleUI()
updateSpeedUI()
updatePerformanceUI()

if (smokeMode) {
  ;(window as any).__petState = () => ({
    scale: scaleMultiplier,
    speed: playbackSpeed,
    tickerSpeed: Ticker.shared.speed,
    kind: activeKind,
    modelScale: model ? model.scale.x : null,
    spine: spine ? { idle: spine.idle, actions: spine.actionCount } : null,
    spineDebug: spine?.getDebugInfo() ?? null,
    image: imageSprite
      ? {
          width: imageSprite.texture.width,
          height: imageSprite.texture.height,
          scale: imageSprite.scale.x,
          x: imageSprite.x,
          y: imageSprite.y
        }
      : null,
    windowWidth: window.innerWidth,
    windowHeight: window.innerHeight,
    appWidth: app.screen.width,
    appHeight: app.screen.height,
    desktopMode: isDesktopMode,
    optionsOpen: !optionsEl.classList.contains('hidden'),
    visible: visibleScreenRect(),
    modelPosition: model ? { x: model.x, y: model.y } : null,
    dragging
  })
}

window.petAPI.ready()
