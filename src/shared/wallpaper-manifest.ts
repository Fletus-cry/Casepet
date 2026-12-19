// 壁纸包 manifest 的纯解析、校验与合并。
// 不依赖 Electron / Node，主进程、渲染进程与单测共用。
//
// 目录约定（后续 Casepet-resourse 资源包可直接按此投放）：
//   resources/wallpapers/manifest.json                 内置包
//   resources/wallpapers/packs/<pack>/manifest.json    随程序分发的扩展包
//   <userData>/wallpapers/manifest.json                用户包
//   <userData>/wallpapers/packs/<pack>/manifest.json   用户扩展包
// 每个 manifest 内的 file 都相对于该 manifest 所在目录。

export type WallpaperGroupMode = 'time' | 'static'

// 动态壁纸时间表中的一个时段：长度任意，不再限定四个。
export interface WallpaperSlot {
  id: string
  label: string
  // HH:MM，本地时间（或配置时区）
  time: string
  // 图片 id，对应 WallpaperImage.id
  image: string
}

export interface WallpaperImage {
  id: string
  name: string
  // 相对于 manifest 所在目录的文件路径
  file: string
  groupId: string
  groupName: string
  // 静态壁纸列表的分组标题；缺省时使用 groupName
  category: string
  groupMode: WallpaperGroupMode
  // 时间组图片参与每日轮换；静态组图片只用于静态模式
  rotationEligible: boolean
}

export interface WallpaperGroupPreset {
  id: string
  name: string
  mode: WallpaperGroupMode
  slots: WallpaperSlot[]
}

export type WallpaperManifestIssueCode = 'duplicate-time' | 'too-many-slots'

// 解析 manifest 时发现的、需要让用户知道的问题（被拒绝/被截断的组）。
export interface WallpaperManifestIssue {
  code: WallpaperManifestIssueCode
  groupId: string
  groupName: string
  message: string
  // 仅 duplicate-time 使用：重复的 HH:MM，升序去重
  duplicates?: string[]
}

export interface WallpaperRegistry {
  images: WallpaperImage[]
  groups: WallpaperGroupPreset[]
  issues: WallpaperManifestIssue[]
}

export interface WallpaperManifestInput {
  manifest: unknown
}

export const MINUTES_PER_DAY = 24 * 60
export const SECONDS_PER_DAY = MINUTES_PER_DAY * 60
// 上限只防止异常配置拖垮渲染，业务上 1..N 均可。
export const MAX_WALLPAPER_SLOTS = 32

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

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

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function sanitizeId(value: unknown, fallback: string): string {
  const raw = readText(value)
  if (raw && ID_PATTERN.test(raw)) return raw.slice(0, 64)
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return slug || fallback
}

function safeRelativeFile(value: unknown): string | null {
  const raw = readText(value).replace(/\\/g, '/')
  if (!raw || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return null
  const parts = raw.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) return null
  return raw
}

function readGroups(manifest: unknown): unknown[] {
  if (!manifest || typeof manifest !== 'object') return []
  const raw = (manifest as { groups?: unknown }).groups
  return Array.isArray(raw) ? raw : []
}

/**
 * 解析一个或多个 manifest。
 * - time 组：slot.time 必填且同一组内不能重复，重复时拒绝整组并记录 issue；
 * - static 组：1..MAX_WALLPAPER_SLOTS 个 slot，每个 slot 都是独立静态壁纸，time 可省略；
 * - 非法 slot / 文件路径 / 重复图片 id 会被跳过；重复 group / image id 以先出现的为准。
 * 纯函数，便于单测直接喂 JSON。
 */
export function createWallpaperRegistry(
  inputs: readonly WallpaperManifestInput[]
): WallpaperRegistry {
  const images: WallpaperImage[] = []
  const groups: WallpaperGroupPreset[] = []
  const issues: WallpaperManifestIssue[] = []
  const usedImageIds = new Set<string>()
  const usedGroupIds = new Set<string>()

  for (const input of inputs) {
    for (const rawGroup of readGroups(input.manifest)) {
      if (!rawGroup || typeof rawGroup !== 'object') continue
      const group = rawGroup as {
        id?: unknown
        name?: unknown
        category?: unknown
        mode?: unknown
        slots?: unknown
      }
      const groupId = sanitizeId(group.id, '')
      if (!groupId || usedGroupIds.has(groupId)) continue
      const groupName = readText(group.name) || groupId
      const mode: WallpaperGroupMode = group.mode === 'static' ? 'static' : 'time'
      const category = readText(group.category) || groupName
      const declaredSlots = Array.isArray(group.slots) ? group.slots : []
      if (!declaredSlots.length) continue
      // 32 上限只防止异常配置拖垮渲染：超出的部分截断并提示，不影响前面的 slot。
      const rawSlots = declaredSlots.slice(0, MAX_WALLPAPER_SLOTS)
      if (declaredSlots.length > MAX_WALLPAPER_SLOTS) {
        issues.push({
          code: 'too-many-slots',
          groupId,
          groupName,
          message: `壁纸组「${groupName}」超过 ${MAX_WALLPAPER_SLOTS} 个 slot，已只保留前 ${MAX_WALLPAPER_SLOTS} 个。`
        })
      }

      const presetSlots: WallpaperSlot[] = []
      const groupImages: WallpaperImage[] = []
      // 若整组随后被拒绝，需要释放本组占用的 image id，避免影响后续 manifest。
      const addedImageIds: string[] = []

      for (const [index, rawSlot] of rawSlots.entries()) {
        if (!rawSlot || typeof rawSlot !== 'object') continue
        const slot = rawSlot as {
          id?: unknown
          name?: unknown
          label?: unknown
          time?: unknown
          file?: unknown
        }
        const file = safeRelativeFile(slot.file)
        if (!file) continue
        // 静态组的 time 可省略也可忽略：每个 slot 都是全天显示的独立静态壁纸。
        const minutes =
          mode === 'static' ? 0 : parseClockTime(readText(slot.time))
        if (minutes == null) continue
        const imageId = sanitizeId(slot.id, `${groupId}-${index + 1}`)
        if (usedImageIds.has(imageId)) continue
        const defaultLabel =
          mode === 'static'
            ? rawSlots.length === 1
              ? '全天'
              : `图片 ${index + 1}`
            : `时段 ${index + 1}`
        const label = readText(slot.label).slice(0, 24) || defaultLabel
        const singleStatic = mode === 'static' && rawSlots.length === 1
        // 静态壁纸按「组名 · slot 名」展示；旧的单 slot 静态组保留原组名。
        const name =
          readText(slot.name).slice(0, 48) ||
          (singleStatic ? groupName : `${groupName} · ${label}`)

        usedImageIds.add(imageId)
        addedImageIds.push(imageId)
        groupImages.push({
          id: imageId,
          name,
          file,
          groupId,
          groupName,
          category,
          groupMode: mode,
          rotationEligible: mode === 'time'
        })
        presetSlots.push({
          id: imageId,
          label,
          time: formatClockTime(minutes),
          image: imageId
        })
      }

      if (!presetSlots.length) continue

      if (mode === 'time') {
        // 同一组内重复时间会让“后者覆盖”变得不可预期，直接拒绝整组。
        const duplicates = duplicateSlotTimes(presetSlots)
        if (duplicates.length) {
          for (const imageId of addedImageIds) usedImageIds.delete(imageId)
          issues.push({
            code: 'duplicate-time',
            groupId,
            groupName,
            duplicates,
            message: `壁纸组「${groupName}」存在重复时间：${duplicates.join(
              '、'
            )}，已拒绝该组；请修改 manifest 后重试。`
          })
          continue
        }
      }

      usedGroupIds.add(groupId)
      images.push(...groupImages)
      groups.push({ id: groupId, name: groupName, mode, slots: presetSlots })
    }
  }

  return { images, groups, issues }
}

/** 返回时段列表中重复的 HH:MM（升序去重），供 manifest 校验与界面提示共用。 */
export function duplicateSlotTimes(slots: readonly WallpaperSlot[]): string[] {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const slot of slots) {
    const time = formatClockTime(parseClockTime(slot.time) ?? 0)
    if (seen.has(time)) duplicates.add(time)
    seen.add(time)
  }
  return [...duplicates].sort()
}

/** 多个来源合并：内置 → 扩展包 → 用户包，先出现的 id 优先。 */
export function mergeWallpaperRegistries(
  registries: readonly WallpaperRegistry[]
): WallpaperRegistry {
  const images: WallpaperImage[] = []
  const groups: WallpaperGroupPreset[] = []
  const issues: WallpaperManifestIssue[] = []
  const imageIds = new Set<string>()
  const groupIds = new Set<string>()
  for (const registry of registries) {
    issues.push(...registry.issues.map((issue) => ({ ...issue })))
    for (const image of registry.images) {
      if (imageIds.has(image.id)) continue
      imageIds.add(image.id)
      images.push({ ...image })
    }
    for (const group of registry.groups) {
      if (groupIds.has(group.id)) continue
      groupIds.add(group.id)
      groups.push({ ...group, slots: group.slots.map((slot) => ({ ...slot })) })
    }
  }
  return { images, groups, issues }
}

export function findWallpaperImage(
  registry: WallpaperRegistry,
  id: string
): WallpaperImage | undefined {
  return registry.images.find((image) => image.id === id)
}

export function timeGroupImages(registry: WallpaperRegistry): WallpaperImage[] {
  return registry.images.filter((image) => image.rotationEligible)
}

export function staticGroupImages(registry: WallpaperRegistry): WallpaperImage[] {
  return registry.images.filter((image) => !image.rotationEligible)
}

export function firstTimeGroup(registry: WallpaperRegistry): WallpaperGroupPreset | undefined {
  return (
    registry.groups.find((group) => group.mode === 'time' && group.slots.length > 0) ??
    registry.groups.find((group) => group.slots.length > 0)
  )
}

export function defaultSlotsForRegistry(registry: WallpaperRegistry): WallpaperSlot[] {
  const group = firstTimeGroup(registry)
  if (group) return group.slots.map((slot) => ({ ...slot }))
  const image = registry.images[0]
  if (image) {
    return [{ id: image.id, label: '全天', time: '00:00', image: image.id }]
  }
  return [{ id: 'default', label: '全天', time: '00:00', image: '' }]
}

export function defaultStaticWallpaperId(registry: WallpaperRegistry): string {
  return registry.images[0]?.id ?? ''
}
