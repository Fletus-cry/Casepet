import { promises as fs } from 'node:fs'
import { dirname } from 'node:path'
import {
  createDefaultDynamicWallpaperSettings,
  findWallpaper,
  normalizeDynamicWallpaper,
  type DynamicWallpaperSettings
} from '../shared/wallpapers'

function normalizeTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : null
}

export function normalizeDynamicWallpaperSettings(
  value: unknown
): DynamicWallpaperSettings {
  const defaults = createDefaultDynamicWallpaperSettings()
  if (!value || typeof value !== 'object') return defaults
  const source = value as Partial<DynamicWallpaperSettings>
  const lastStaticWallpaperId =
    typeof source.lastStaticWallpaperId === 'string' &&
    findWallpaper(source.lastStaticWallpaperId)
      ? source.lastStaticWallpaperId
      : null
  return {
    version: 1,
    dynamic: normalizeDynamicWallpaper(source.dynamic),
    lastStaticWallpaperId,
    lastAppliedAt: normalizeTimestamp(source.lastAppliedAt)
  }
}

export async function readDynamicWallpaperSettings(
  filePath: string
): Promise<DynamicWallpaperSettings> {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    return normalizeDynamicWallpaperSettings(JSON.parse(raw.replace(/^\uFEFF/, '')))
  } catch {
    return createDefaultDynamicWallpaperSettings()
  }
}

export async function writeDynamicWallpaperSettings(
  filePath: string,
  settings: DynamicWallpaperSettings
): Promise<DynamicWallpaperSettings> {
  const normalized = normalizeDynamicWallpaperSettings(settings)
  await fs.mkdir(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, filePath)
  return normalized
}
