import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface WallpaperInfo {
  id: string
  name: string
  path: string
}

export const WALLPAPER_GALLERY_URL =
  'https://uttu.merui.net/gallery/scrapbook/?type=backgrounds'

const WALLPAPERS = [
  { id: 'wave-morning', name: '浪潮之初 · 清晨', file: '01-wave-morning.png' },
  { id: 'wave-dusk', name: '浪潮之初 · 黄昏', file: '02-wave-dusk.png' },
  { id: 'wave-night', name: '浪潮之初 · 夜晚', file: '03-wave-night.png' },
  { id: 'wave-rain', name: '浪潮之初 · 阴雨', file: '04-wave-rain.png' },
  { id: 'garden-morning', name: '信风花园 · 清晨', file: '05-garden-morning.png' },
  { id: 'garden-day', name: '信风花园 · 白天', file: '06-garden-day.png' },
  { id: 'garden-dusk', name: '信风花园 · 黄昏', file: '07-garden-dusk.png' },
  { id: 'garden-night', name: '信风花园 · 夜晚', file: '08-garden-night.png' },
  { id: 'spinning-wheel-1', name: '湖中纺车 · 一', file: '09-spinning-wheel-1.png' },
  { id: 'spinning-wheel-2', name: '湖中纺车 · 二', file: '10-spinning-wheel-2.png' }
]

function wallpaperDir(): string {
  const candidates = [
    join(process.resourcesPath, 'wallpapers'),
    join(app.getAppPath(), 'resources', 'wallpapers')
  ]
  return (
    candidates.find((dir) => WALLPAPERS.some((item) => existsSync(join(dir, item.file)))) ??
    candidates[1]
  )
}

export function listWallpapers(): WallpaperInfo[] {
  return WALLPAPERS.map((item) => ({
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
