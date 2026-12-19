import { promises as fs } from 'node:fs'
import { dirname } from 'node:path'
import {
  BUILTIN_WALLPAPER_REGISTRY,
  createDefaultDynamicWallpaperSettings,
  findWallpaper,
  normalizeDynamicWallpaper,
  type DynamicWallpaperSettings,
  type WallpaperRegistry
} from '../shared/wallpapers'

function normalizeTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : null
}

export function normalizeDynamicWallpaperSettings(
  value: unknown,
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): DynamicWallpaperSettings {
  const defaults = createDefaultDynamicWallpaperSettings(registry)
  if (!value || typeof value !== 'object') return defaults
  const source = value as Partial<DynamicWallpaperSettings>
  const lastStaticWallpaperId =
    typeof source.lastStaticWallpaperId === 'string' &&
    findWallpaper(source.lastStaticWallpaperId, registry)
      ? source.lastStaticWallpaperId
      : null
  return {
    version: 1,
    dynamic: normalizeDynamicWallpaper(source.dynamic, registry),
    lastStaticWallpaperId,
    lastAppliedAt: normalizeTimestamp(source.lastAppliedAt)
  }
}

export async function readDynamicWallpaperSettings(
  filePath: string,
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): Promise<DynamicWallpaperSettings> {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    return normalizeDynamicWallpaperSettings(
      JSON.parse(raw.replace(/^\uFEFF/, '')),
      registry
    )
  } catch {
    return createDefaultDynamicWallpaperSettings(registry)
  }
}

export async function writeDynamicWallpaperSettings(
  filePath: string,
  settings: DynamicWallpaperSettings,
  registry: WallpaperRegistry = BUILTIN_WALLPAPER_REGISTRY
): Promise<DynamicWallpaperSettings> {
  const normalized = normalizeDynamicWallpaperSettings(settings, registry)
  await fs.mkdir(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, filePath)
  return normalized
}
