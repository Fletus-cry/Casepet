// 内部壁纸宿主使用的页面配置：不落盘、不复制图片，直接复用 resources/lively。
// 本文件保持纯函数，方便单测；Electron 相关逻辑在 wallpaper-host.ts。

import {
  BUILTIN_WALLPAPER_REGISTRY,
  findWallpaperImage,
  standaloneWallpaperId,
  type DynamicWallpaperConfig,
  type WallpaperRegistry
} from '../shared/wallpapers'

export const WALLPAPER_PAGE_SCHEME = 'casepet-wallpaper'
export const WALLPAPER_PAGE_HOST = 'wallpaper'

export interface WallpaperPageSlot {
  id: string
  label: string
  time: string
  // 图片 id，与 config.slots[].image 一致
  image: string
  src: string
}

export interface WallpaperPageConfig {
  version: 1
  generatedAt: string
  timezone: string
  transitionMs: number
  standaloneMode: string
  standaloneSrc: string | null
  slots: WallpaperPageSlot[]
  images: Record<string, string>
}

export function wallpaperImageUrl(id: string): string {
  return `wallpaper://local/${encodeURIComponent(id)}`
}

export function createWallpaperPageConfig(
  config: DynamicWallpaperConfig,
  generatedAt: Date = new Date(),
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): WallpaperPageConfig {
  const standalone = standaloneWallpaperId(config.standaloneMode)
  const referenced = new Set<string>()
  for (const slot of config.slots) referenced.add(slot.image)
  if (standalone) referenced.add(standalone)

  const images: Record<string, string> = {}
  for (const id of referenced) {
    if (findWallpaperImage(registry, id)) images[id] = wallpaperImageUrl(id)
  }

  return {
    version: 1,
    generatedAt: generatedAt.toISOString(),
    timezone: config.timezone,
    transitionMs: config.transitionMs,
    standaloneMode: config.standaloneMode,
    standaloneSrc: standalone ? (images[standalone] ?? null) : null,
    slots: config.slots.map((slot) => ({
      id: slot.id,
      label: slot.label,
      time: slot.time,
      image: slot.image,
      src: images[slot.image] ?? ''
    })),
    images
  }
}

export function renderWallpaperPageConfigScript(
  config: DynamicWallpaperConfig,
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): string {
  const page = createWallpaperPageConfig(config, new Date(), registry)
  return `// 由 Casepet 动态生成，请勿缓存。\nwindow.CASEPET_WALLPAPER_CONFIG = ${JSON.stringify(
    page,
    null,
    2
  )};\n`
}

export function wallpaperPageUrl(cacheKey: string | number = Date.now()): string {
  return `${WALLPAPER_PAGE_SCHEME}://${WALLPAPER_PAGE_HOST}/index.html?t=${encodeURIComponent(
    String(cacheKey)
  )}`
}
