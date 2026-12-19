// 壁纸目录、动态时间表与内部壁纸宿主共用的纯数据模型。
// 本文件不能依赖 Electron 或 Node，渲染进程、主进程与单测都会引用。

export type WallpaperScene = 'wave' | 'garden' | 'standalone'

export interface WallpaperCatalogItem {
  id: string
  name: string
  file: string
  scene: WallpaperScene
  // 独立图只用于静态模式，不参与每日轮换
  rotationEligible: boolean
}

export const WALLPAPER_CATALOG: readonly WallpaperCatalogItem[] = [
  { id: 'wave-morning', name: '浪潮之初 · 清晨', file: '01-wave-morning.png', scene: 'wave', rotationEligible: true },
  { id: 'wave-dusk', name: '浪潮之初 · 黄昏', file: '02-wave-dusk.png', scene: 'wave', rotationEligible: true },
  { id: 'wave-night', name: '浪潮之初 · 夜晚', file: '03-wave-night.png', scene: 'wave', rotationEligible: true },
  { id: 'wave-rain', name: '浪潮之初 · 阴雨', file: '04-wave-rain.png', scene: 'wave', rotationEligible: true },
  { id: 'garden-morning', name: '信风花园 · 清晨', file: '05-garden-morning.png', scene: 'garden', rotationEligible: true },
  { id: 'garden-day', name: '信风花园 · 白天', file: '06-garden-day.png', scene: 'garden', rotationEligible: true },
  { id: 'garden-dusk', name: '信风花园 · 黄昏', file: '07-garden-dusk.png', scene: 'garden', rotationEligible: true },
  { id: 'garden-night', name: '信风花园 · 夜晚', file: '08-garden-night.png', scene: 'garden', rotationEligible: true },
  { id: 'spinning-wheel-1', name: '湖中纺车 · 一', file: '09-spinning-wheel-1.png', scene: 'standalone', rotationEligible: false },
  { id: 'spinning-wheel-2', name: '湖中纺车 · 二', file: '10-spinning-wheel-2.png', scene: 'standalone', rotationEligible: false }
]

export const WALLPAPER_SCENE_LABELS: Record<WallpaperScene, string> = {
  wave: '浪潮之初',
  garden: '信风花园',
  standalone: '独立图 · 静态'
}

export const DEFAULT_STATIC_WALLPAPER_ID = 'wave-morning'

export type WallpaperTimeSlotId = 'morning' | 'day' | 'dusk' | 'night'

export interface WallpaperTimeSlot {
  id: WallpaperTimeSlotId
  label: string
  // HH:MM，本地时间（或配置时区）
  time: string
  wallpaperId: string
}

export const WALLPAPER_SLOT_IDS: readonly WallpaperTimeSlotId[] = [
  'morning',
  'day',
  'dusk',
  'night'
]

export const STANDALONE_WALLPAPER_IDS = [
  'spinning-wheel-1',
  'spinning-wheel-2'
] as const

export type StandaloneWallpaperMode = 'off' | (typeof STANDALONE_WALLPAPER_IDS)[number]

export const MINUTES_PER_DAY = 24 * 60
export const SECONDS_PER_DAY = MINUTES_PER_DAY * 60
export const TRANSITION_MIN_MS = 0
export const TRANSITION_MAX_MS = 15000
export const DEFAULT_TRANSITION_MS = 4000

export const TIMEZONE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'Asia/Shanghai', label: '中国标准时间 (UTC+8)' },
  { value: 'Asia/Tokyo', label: '日本标准时间 (UTC+9)' },
  { value: 'Europe/London', label: '伦敦 (UTC+0/+1)' },
  { value: 'America/New_York', label: '纽约 (UTC-5/-4)' },
  { value: 'UTC', label: 'UTC' }
]

export interface DynamicWallpaperConfig {
  enabled: boolean
  // 交叉淡入淡出时长（毫秒）
  transitionMs: number
  // 'system' 或 IANA 时区
  timezone: string
  // 固定四个时段，按时间升序存储
  slots: WallpaperTimeSlot[]
  // 独立图静态模式，开启后不参与每日轮换
  standaloneMode: StandaloneWallpaperMode
}

const DEFAULT_SLOTS: readonly WallpaperTimeSlot[] = [
  { id: 'morning', label: '清晨', time: '05:30', wallpaperId: 'wave-morning' },
  // 04 阴雨暂映射为白天，可在 UI 或配置文件中改为任意轮换图片
  { id: 'day', label: '白天', time: '11:00', wallpaperId: 'wave-rain' },
  { id: 'dusk', label: '黄昏', time: '17:30', wallpaperId: 'wave-dusk' },
  { id: 'night', label: '夜晚', time: '20:30', wallpaperId: 'wave-night' }
]

export function createDefaultDynamicWallpaper(): DynamicWallpaperConfig {
  return {
    enabled: false,
    transitionMs: DEFAULT_TRANSITION_MS,
    timezone: 'system',
    standaloneMode: 'off',
    slots: DEFAULT_SLOTS.map((slot) => ({ ...slot }))
  }
}

export const DEFAULT_DYNAMIC_WALLPAPER: DynamicWallpaperConfig = createDefaultDynamicWallpaper()

export function findWallpaper(id: string): WallpaperCatalogItem | undefined {
  return WALLPAPER_CATALOG.find((item) => item.id === id)
}

export function isRotationWallpaper(id: string): boolean {
  return findWallpaper(id)?.rotationEligible === true
}

export function isStandaloneWallpaper(id: string): boolean {
  return (STANDALONE_WALLPAPER_IDS as readonly string[]).includes(id)
}

export function standaloneWallpaperId(mode: StandaloneWallpaperMode): string | null {
  return mode === 'off' ? null : mode
}

export function parseClockTime(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null
  return hours * 60 + minutes
}

export function formatClockTime(minutes: number): string {
  const safe = ((Math.round(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
  const hours = Math.floor(safe / 60)
  const rest = safe % 60
  return `${String(hours).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

export function isValidTimezone(timezone: string): boolean {
  if (timezone === 'system') return true
  if (!timezone.trim()) return false
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: timezone }).format(new Date())
    return true
  } catch {
    return false
  }
}

function clampTransition(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(TRANSITION_MAX_MS, Math.max(TRANSITION_MIN_MS, Math.round(value)))
}

export function normalizeDynamicWallpaper(value: unknown): DynamicWallpaperConfig {
  const defaults = createDefaultDynamicWallpaper()
  if (!value || typeof value !== 'object') return defaults
  const source = value as Partial<DynamicWallpaperConfig>
  const result: DynamicWallpaperConfig = {
    enabled: source.enabled === true,
    transitionMs: clampTransition(source.transitionMs, defaults.transitionMs),
    timezone:
      typeof source.timezone === 'string' && isValidTimezone(source.timezone)
        ? source.timezone
        : defaults.timezone,
    standaloneMode: (STANDALONE_WALLPAPER_IDS as readonly string[]).includes(
      source.standaloneMode as string
    )
      ? (source.standaloneMode as StandaloneWallpaperMode)
      : 'off',
    slots: []
  }

  const rawSlots = Array.isArray(source.slots)
    ? (source.slots as unknown[]).filter(
        (item): item is Partial<WallpaperTimeSlot> =>
          Boolean(item && typeof item === 'object')
      )
    : []
  const usedTimes = new Set<number>()

  for (const [index, id] of WALLPAPER_SLOT_IDS.entries()) {
    const fallback = defaults.slots[index]
    const byId = rawSlots.find((item) => item.id === id)
    const byIndex = rawSlots[index] && !rawSlots[index].id ? rawSlots[index] : undefined
    const candidate = byId ?? byIndex ?? {}
    let minutes = typeof candidate.time === 'string' ? parseClockTime(candidate.time) : null
    if (minutes == null || usedTimes.has(minutes)) {
      minutes = parseClockTime(fallback.time) as number
    }
    // 多个时段被改成同一时间时，从默认时间起顺延，保证时间轴节点唯一
    let guard = 0
    while (usedTimes.has(minutes) && guard < MINUTES_PER_DAY) {
      minutes = (minutes + 1) % MINUTES_PER_DAY
      guard += 1
    }
    usedTimes.add(minutes)

    const wallpaperId =
      typeof candidate.wallpaperId === 'string' && isRotationWallpaper(candidate.wallpaperId)
        ? candidate.wallpaperId
        : fallback.wallpaperId
    const label =
      typeof candidate.label === 'string' && candidate.label.trim()
        ? candidate.label.trim().slice(0, 12)
        : fallback.label

    result.slots.push({
      id,
      label,
      time: formatClockTime(minutes),
      wallpaperId
    })
  }

  result.slots.sort(
    (a, b) => (parseClockTime(a.time) ?? 0) - (parseClockTime(b.time) ?? 0)
  )
  return result
}

export function slotMinutes(slot: WallpaperTimeSlot): number {
  return parseClockTime(slot.time) ?? 0
}

export function resolveSlotIndex(slots: readonly WallpaperTimeSlot[], minutes: number): number {
  if (!slots.length) return 0
  let active = -1
  for (const [index, slot] of slots.entries()) {
    if (minutes >= slotMinutes(slot)) active = index
  }
  // 早于第一个节点时，沿用前一天最后一个时段（例如凌晨仍显示夜晚）
  return active === -1 ? slots.length - 1 : active
}

export function resolveSlot(
  slots: readonly WallpaperTimeSlot[],
  minutes: number
): WallpaperTimeSlot | null {
  if (!slots.length) return null
  return slots[resolveSlotIndex(slots, minutes)] ?? null
}

export function resolveWallpaperIdAt(
  config: DynamicWallpaperConfig,
  minutes: number
): string {
  const standalone = standaloneWallpaperId(config.standaloneMode)
  if (standalone) return standalone
  return resolveSlot(config.slots, minutes)?.wallpaperId ?? DEFAULT_STATIC_WALLPAPER_ID
}

export function millisecondsUntilNextSlot(
  slots: readonly WallpaperTimeSlot[],
  secondsIntoDay: number
): number {
  if (!slots.length) return SECONDS_PER_DAY * 1000
  const boundaries = slots
    .map((slot) => slotMinutes(slot) * 60)
    .sort((a, b) => a - b)
  const next = boundaries.find((seconds) => seconds > secondsIntoDay)
  const target = next ?? (boundaries[0] + SECONDS_PER_DAY)
  return Math.max(0, target - secondsIntoDay) * 1000
}

export function secondsInTimezone(now: Date, timezone: string): number {
  if (!timezone || timezone === 'system') {
    return now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()
  }
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(now)
    const read = (type: string): number =>
      Number(parts.find((part) => part.type === type)?.value ?? '0')
    return (read('hour') % 24) * 3600 + read('minute') * 60 + read('second')
  } catch {
    return now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()
  }
}

export function minutesInTimezone(now: Date, timezone: string): number {
  return Math.floor(secondsInTimezone(now, timezone) / 60)
}

export interface DynamicWallpaperSettings {
  version: 1
  dynamic: DynamicWallpaperConfig
  // 恢复静态壁纸时使用；null 表示回退到默认壁纸
  lastStaticWallpaperId: string | null
  lastAppliedAt: number | null
}

export function createDefaultDynamicWallpaperSettings(): DynamicWallpaperSettings {
  return {
    version: 1,
    dynamic: createDefaultDynamicWallpaper(),
    lastStaticWallpaperId: null,
    lastAppliedAt: null
  }
}

export interface WallpaperHostStatus {
  // 当前系统是否支持内置桌面壁纸宿主（目前仅 Windows）
  supported: boolean
  // 壁纸窗口是否在运行
  running: boolean
  // 是否成功挂接到 WorkerW / Progman
  attached: boolean
  hostClass: string
  hwnd: string | null
  lastAppliedAt: number | null
  lastStaticWallpaperId: string | null
}

export interface DynamicWallpaperState {
  config: DynamicWallpaperConfig
  status: WallpaperHostStatus
}

export interface DynamicWallpaperActionResult {
  ok: boolean
  state?: DynamicWallpaperState
  // 可选导出 Lively 包时返回的目录
  exportDir?: string
  error?: string
  hint?: string
}
