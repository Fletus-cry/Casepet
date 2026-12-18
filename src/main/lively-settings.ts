import { promises as fs } from 'node:fs'
import { dirname } from 'node:path'
import {
  createDefaultLivelySettings,
  findWallpaper,
  normalizeDynamicWallpaper,
  type LivelySettings
} from '../shared/wallpapers'

function normalizeTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : null
}

export function normalizeLivelySettings(value: unknown): LivelySettings {
  const defaults = createDefaultLivelySettings()
  if (!value || typeof value !== 'object') return defaults
  const source = value as Partial<LivelySettings>
  const lastStaticWallpaperId =
    typeof source.lastStaticWallpaperId === 'string' &&
    findWallpaper(source.lastStaticWallpaperId)
      ? source.lastStaticWallpaperId
      : null
  return {
    version: 1,
    dynamic: normalizeDynamicWallpaper(source.dynamic),
    lastStaticWallpaperId,
    lastAppliedAt: normalizeTimestamp(source.lastAppliedAt),
    installedAt: normalizeTimestamp(source.installedAt)
  }
}

export async function readLivelySettings(filePath: string): Promise<LivelySettings> {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    return normalizeLivelySettings(JSON.parse(raw.replace(/^\uFEFF/, '')))
  } catch {
    return createDefaultLivelySettings()
  }
}

export async function writeLivelySettings(
  filePath: string,
  settings: LivelySettings
): Promise<LivelySettings> {
  const normalized = normalizeLivelySettings(settings)
  await fs.mkdir(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, filePath)
  return normalized
}
