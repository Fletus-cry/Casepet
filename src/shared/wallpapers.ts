// 壁纸目录、动态时间表与内部壁纸宿主共用的纯数据模型。
// 本文件不能依赖 Electron 或 Node，渲染进程、主进程与单测都会引用。

import builtinWallpaperManifest from '../../resources/wallpapers/manifest.json'
import {
  MAX_WALLPAPER_SLOTS,
  MINUTES_PER_DAY,
  SECONDS_PER_DAY,
  createWallpaperRegistry,
  defaultSlotsForRegistry,
  defaultStaticWallpaperId,
  findWallpaperImage,
  firstTimeGroup,
  formatClockTime,
  parseClockTime,
  type WallpaperImage,
  type WallpaperRegistry,
  type WallpaperSlot
} from './wallpaper-manifest'

export {
  MAX_WALLPAPER_SLOTS,
  MINUTES_PER_DAY,
  SECONDS_PER_DAY,
  createWallpaperRegistry,
  defaultSlotsForRegistry,
  defaultStaticWallpaperId,
  duplicateSlotTimes,
  findWallpaperImage,
  formatClockTime,
  mergeWallpaperRegistries,
  parseClockTime,
  timeGroupImages,
  staticGroupImages
} from './wallpaper-manifest'
export type {
  WallpaperGroupMode,
  WallpaperGroupPreset,
  WallpaperImage,
  WallpaperManifestInput,
  WallpaperManifestIssue,
  WallpaperManifestIssueCode,
  WallpaperRegistry,
  WallpaperSlot
} from './wallpaper-manifest'

// 内置 manifest 是内置壁纸的唯一事实来源；扩展包由主进程扫描目录后合并。
export const BUILTIN_WALLPAPER_REGISTRY: WallpaperRegistry = createWallpaperRegistry([
  { manifest: builtinWallpaperManifest }
])

export const DEFAULT_STATIC_WALLPAPER_ID = 'wave-morning'

// 不再有固定的 morning/day/dusk/night 之类 id；任何字符串 id 都合法。
export type WallpaperSlotId = string

export type StandaloneWallpaperMode = 'off' | string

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
  // 任意长度（1..MAX_WALLPAPER_SLOTS），按时间升序存储
  slots: WallpaperSlot[]
  // 独立图静态模式，开启后不参与每日轮换
  standaloneMode: StandaloneWallpaperMode
}

function defaultImageId(registry: WallpaperRegistry): string {
  const group = firstTimeGroup(registry)
  return group?.slots[0]?.image ?? registry.images[0]?.id ?? ''
}

export function createDefaultDynamicWallpaper(
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): DynamicWallpaperConfig {
  return {
    enabled: false,
    transitionMs: DEFAULT_TRANSITION_MS,
    timezone: 'system',
    standaloneMode: 'off',
    slots: defaultSlotsForRegistry(registry)
  }
}

export const DEFAULT_DYNAMIC_WALLPAPER: DynamicWallpaperConfig = createDefaultDynamicWallpaper()

export function findWallpaper(
  id: string,
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): WallpaperImage | undefined {
  return findWallpaperImage(registry, id)
}

export function isRotationWallpaper(
  id: string,
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): boolean {
  return findWallpaperImage(registry, id)?.rotationEligible === true
}

export function isStandaloneWallpaper(
  id: string,
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): boolean {
  const image = findWallpaperImage(registry, id)
  return image ? !image.rotationEligible : false
}

export function standaloneWallpaperId(mode: StandaloneWallpaperMode): string | null {
  return mode === 'off' ? null : mode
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

function uniqueSlotId(base: string, used: Set<string>, index: number): string {
  const fallback = base || `slot-${index + 1}`
  if (!used.has(fallback)) {
    used.add(fallback)
    return fallback
  }
  let suffix = 2
  while (used.has(`${fallback}-${suffix}`)) suffix += 1
  const id = `${fallback}-${suffix}`
  used.add(id)
  return id
}

/**
 * 归一化任意长度的时段配置：
 * - 兼容旧版 `wallpaperId` 字段与四个固定 id，但不要求数量；
 * - 乱序输入会按时间排序，重复时间保留并保持稳定顺序；
 * - 非法时间尽量用默认时段顺延，无法修正的时段才会被跳过。
 */
export function normalizeDynamicWallpaper(
  value: unknown,
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): DynamicWallpaperConfig {
  const defaults = createDefaultDynamicWallpaper(registry)
  if (!value || typeof value !== 'object') return defaults
  const source = value as {
    enabled?: unknown
    transitionMs?: unknown
    timezone?: unknown
    standaloneMode?: unknown
    slots?: unknown
  }
  const fallbackImage = defaultImageId(registry)
  const standaloneCandidate =
    typeof source.standaloneMode === 'string' ? source.standaloneMode.trim() : ''
  const standaloneMode: StandaloneWallpaperMode =
    standaloneCandidate && findWallpaperImage(registry, standaloneCandidate)
      ? standaloneCandidate
      : 'off'

  const rawSlots = Array.isArray(source.slots)
    ? source.slots.filter(
        (item): item is Record<string, unknown> =>
          Boolean(item && typeof item === 'object')
      )
    : []
  if (!rawSlots.length) {
    return {
      enabled: source.enabled === true,
      transitionMs: clampTransition(source.transitionMs, defaults.transitionMs),
      timezone:
        typeof source.timezone === 'string' && isValidTimezone(source.timezone)
          ? source.timezone
          : defaults.timezone,
      standaloneMode,
      slots: defaults.slots
    }
  }

  const limited = rawSlots.slice(0, MAX_WALLPAPER_SLOTS)
  const usedIds = new Set<string>()
  const slots: WallpaperSlot[] = []

  for (const [index, candidate] of limited.entries()) {
    const rawTime = typeof candidate.time === 'string' ? candidate.time : ''
    let minutes = parseClockTime(rawTime)
    if (minutes == null) {
      const fallbackTime = defaults.slots[index]?.time
      minutes =
        parseClockTime(fallbackTime ?? '') ??
        Math.round((index * MINUTES_PER_DAY) / Math.max(limited.length, 1))
    }
    // 旧配置使用 wallpaperId；新配置使用 image。
    const rawImage =
      typeof candidate.image === 'string'
        ? candidate.image
        : typeof candidate.wallpaperId === 'string'
          ? candidate.wallpaperId
          : ''
    const image =
      rawImage && findWallpaperImage(registry, rawImage) ? rawImage : fallbackImage
    const label =
      typeof candidate.label === 'string' && candidate.label.trim()
        ? candidate.label.trim().slice(0, 24)
        : (defaults.slots[index]?.label ?? `时段 ${index + 1}`)
    const rawId =
      typeof candidate.id === 'string' && candidate.id.trim()
        ? candidate.id.trim().slice(0, 64)
        : ''
    const id = uniqueSlotId(rawId, usedIds, index)

    slots.push({
      id,
      label,
      time: formatClockTime(minutes),
      image
    })
  }

  if (!slots.length) return defaults

  // Array.prototype.sort 在现代 V8 中稳定；重复时间按原顺序保留，
  // 解析时同一分钟由靠后的节点生效。
  slots.sort((a, b) => slotMinutes(a) - slotMinutes(b))

  return {
    enabled: source.enabled === true,
    transitionMs: clampTransition(source.transitionMs, defaults.transitionMs),
    timezone:
      typeof source.timezone === 'string' && isValidTimezone(source.timezone)
        ? source.timezone
        : defaults.timezone,
    standaloneMode,
    slots
  }
}

export function slotMinutes(slot: WallpaperSlot): number {
  return parseClockTime(slot.time) ?? 0
}

/**
 * 找到当前分钟对应的时段：
 * - 支持乱序输入（不依赖数组已排序）；
 * - 早于第一个节点时回绕到前一天最后一个时段（跨夜）；
 * - 同一分钟有多个节点时，数组中靠后的节点生效。
 */
export function resolveSlotIndex(slots: readonly WallpaperSlot[], minutes: number): number {
  if (!slots.length) return 0
  let active = -1
  let activeMinutes = -1
  for (const [index, slot] of slots.entries()) {
    const value = slotMinutes(slot)
    if (value <= minutes && value >= activeMinutes) {
      active = index
      activeMinutes = value
    }
  }
  if (active !== -1) return active

  // 跨夜：凌晨时沿用前一天时间最晚的时段。
  let latest = -1
  let latestIndex = 0
  for (const [index, slot] of slots.entries()) {
    const value = slotMinutes(slot)
    if (value >= latest) {
      latest = value
      latestIndex = index
    }
  }
  return latestIndex
}

export function resolveSlot(
  slots: readonly WallpaperSlot[],
  minutes: number
): WallpaperSlot | null {
  if (!slots.length) return null
  return slots[resolveSlotIndex(slots, minutes)] ?? null
}

export function resolveWallpaperIdAt(
  config: DynamicWallpaperConfig,
  minutes: number,
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): string {
  const standalone = standaloneWallpaperId(config.standaloneMode)
  if (standalone) return standalone
  return (
    resolveSlot(config.slots, minutes)?.image ??
    defaultStaticWallpaperId(registry) ??
    DEFAULT_STATIC_WALLPAPER_ID
  )
}

export function millisecondsUntilNextSlot(
  slots: readonly WallpaperSlot[],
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

export function createDefaultDynamicWallpaperSettings(
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): DynamicWallpaperSettings {
  return {
    version: 1,
    dynamic: createDefaultDynamicWallpaper(registry),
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
