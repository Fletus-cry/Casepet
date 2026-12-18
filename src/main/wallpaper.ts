import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { WALLPAPER_CATALOG } from '../shared/wallpapers'

const execFileAsync = promisify(execFile)

export interface WallpaperInfo {
  id: string
  name: string
  path: string
}

export const WALLPAPER_GALLERY_URL =
  'https://uttu.merui.net/gallery/scrapbook/?type=backgrounds'

export function wallpaperDir(): string {
  const candidates = [
    join(process.resourcesPath, 'wallpapers'),
    join(app.getAppPath(), 'resources', 'wallpapers')
  ]
  return (
    candidates.find((dir) => WALLPAPER_CATALOG.some((item) => existsSync(join(dir, item.file)))) ??
    candidates[1]
  )
}

export function wallpaperPath(id: string): string | null {
  const item = WALLPAPER_CATALOG.find((entry) => entry.id === id)
  if (!item) return null
  const path = join(wallpaperDir(), item.file)
  return existsSync(path) ? path : null
}

export function listWallpapers(): WallpaperInfo[] {
  return WALLPAPER_CATALOG.map((item) => ({
    id: item.id,
    name: item.name,
    path: join(wallpaperDir(), item.file)
  })).filter((item) => existsSync(item.path))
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
