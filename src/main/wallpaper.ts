import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { WallpaperGroupPreset, WallpaperRegistry } from '../shared/wallpapers'
import {
  listPackDirs,
  scanWallpaperManifestDirs,
  watchWallpaperDirectories,
  type LoadedWallpaperRegistry,
  type WallpaperLibraryWatcher
} from './wallpaper-library'

const execFileAsync = promisify(execFile)

export type { LoadedWallpaperRegistry } from './wallpaper-library'

export interface WallpaperInfo {
  id: string
  name: string
  path: string
  groupId: string
  groupName: string
  category: string
  mode: 'time' | 'static'
  rotationEligible: boolean
}

export const WALLPAPER_GALLERY_URL =
  'https://uttu.merui.net/gallery/scrapbook/?type=backgrounds'

let cache: LoadedWallpaperRegistry | null = null
let libraryWatcher: WallpaperLibraryWatcher | null = null

export function wallpaperDir(): string {
  const candidates = [
    join(process.resourcesPath, 'wallpapers'),
    join(app.getAppPath(), 'resources', 'wallpapers')
  ]
  return (
    candidates.find((dir) => existsSync(join(dir, 'manifest.json'))) ??
    candidates.find((dir) => existsSync(dir)) ??
    candidates[1]
  )
}

/** 用户壁纸包目录：后续可由 Casepet-resourse 同步或用户自行投放。 */
export function userWallpaperDir(): string {
  return join(app.getPath('userData'), 'wallpapers')
}

function manifestDirs(): string[] {
  const builtin = wallpaperDir()
  const user = userWallpaperDir()
  return [builtin, ...listPackDirs(builtin), user, ...listPackDirs(user)]
}

/**
 * 加载内置包、resources 扩展包与用户包。同名 id 以先出现的为准，
 * 因此内置壁纸不会被意外覆盖，后续资源包只需新增 id。
 */
export function loadWallpaperRegistry(force = false): LoadedWallpaperRegistry {
  if (cache && !force) return cache
  cache = scanWallpaperManifestDirs(manifestDirs(), wallpaperDir())
  for (const issue of cache.registry.issues) {
    console.warn('[wallpaper] manifest 校验提示', issue.message)
  }
  return cache
}

/** 强制重新扫描壁纸目录（面板打开 / 手动刷新 / 文件监听触发时调用）。 */
export function reloadWallpaperLibrary(): LoadedWallpaperRegistry {
  const loaded = loadWallpaperRegistry(true)
  libraryWatcher?.refresh()
  return loaded
}

/** 需要监听的用户目录：根目录、packs 目录以及每个已存在的 pack。 */
export function wallpaperWatchDirs(): string[] {
  const user = userWallpaperDir()
  return [user, join(user, 'packs'), ...listPackDirs(user)]
}

/** 监听 userData/wallpapers，变化后重新扫描并通知调用方。 */
export function startWallpaperLibraryWatch(onChange: () => void): void {
  if (libraryWatcher) return
  // 目录不存在时先创建，否则用户首次往里投放资源包时无人监听。
  try {
    mkdirSync(userWallpaperDir(), { recursive: true })
  } catch (error) {
    console.warn('[wallpaper] 创建用户壁纸目录失败', error)
  }
  libraryWatcher = watchWallpaperDirectories(wallpaperWatchDirs, onChange)
}

export function stopWallpaperLibraryWatch(): void {
  libraryWatcher?.close()
  libraryWatcher = null
}

export function wallpaperRegistry(): WallpaperRegistry {
  return loadWallpaperRegistry().registry
}

export function wallpaperGroups(): WallpaperGroupPreset[] {
  return wallpaperRegistry().groups
}

export function wallpaperPath(id: string): string | null {
  const file = loadWallpaperRegistry().paths.get(id)
  return file && existsSync(file) ? file : null
}

export function listWallpapers(): WallpaperInfo[] {
  const { registry, paths } = loadWallpaperRegistry()
  return registry.images
    .map((image) => ({
      id: image.id,
      name: image.name,
      path: paths.get(image.id) ?? '',
      groupId: image.groupId,
      groupName: image.groupName,
      category: image.category,
      mode: image.groupMode,
      rotationEligible: image.rotationEligible
    }))
    .filter((item) => item.path && existsSync(item.path))
}

async function setWallpaperStyle(): Promise<void> {
  await execFileAsync(
    'reg.exe',
    [
      'add',
      'HKCU\\Control Panel\\Desktop',
      '/v',
      'WallpaperStyle',
      '/t',
      'REG_SZ',
      '/d',
      '10',
      '/f'
    ],
    { windowsHide: true }
  )
  await execFileAsync(
    'reg.exe',
    [
      'add',
      'HKCU\\Control Panel\\Desktop',
      '/v',
      'TileWallpaper',
      '/t',
      'REG_SZ',
      '/d',
      '0',
      '/f'
    ],
    { windowsHide: true }
  )
}

export async function setSystemWallpaper(path: string): Promise<void> {
  if (!existsSync(path)) throw new Error('壁纸文件不存在')
  await setWallpaperStyle()
  const requireNative = createRequire(__filename)
  const loaded = requireNative('koffi') as {
    load(name: string): { func(signature: string): (...args: unknown[]) => unknown }
  }
  const koffi = (loaded as { default?: typeof loaded }).default ?? loaded
  const user32 = koffi.load('user32.dll')
  const SystemParametersInfoW = user32.func(
    'bool SystemParametersInfoW(uint, uint, str16, uint)'
  )
  const ok = SystemParametersInfoW(0x0014, 0, path, 0x01 | 0x02)
  if (!ok) throw new Error('系统拒绝修改壁纸')
}
