import { app, protocol } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, promises as fs, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  BUILTIN_WALLPAPER_REGISTRY,
  createWallpaperRegistry,
  mergeWallpaperRegistries,
  type WallpaperGroupPreset,
  type WallpaperRegistry
} from '../shared/wallpapers'

const execFileAsync = promisify(execFile)

const WALLPAPER_MIME: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif'
}

export function registerWallpaperProtocol(): void {
  protocol.handle('wallpaper', async (request) => {
    try {
      const url = new URL(request.url)
      if (url.host !== 'local') return new Response('Not found', { status: 404 })
      const id = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
      const file = wallpaperPath(id)
      if (!file) return new Response('Not found', { status: 404 })
      const data = await fs.readFile(file)
      return new Response(data as unknown as BodyInit, {
        headers: {
          'Content-Type':
            WALLPAPER_MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=86400'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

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

export interface LoadedWallpaperRegistry {
  registry: WallpaperRegistry
  paths: Map<string, string>
}

let cache: LoadedWallpaperRegistry | null = null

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

function packDirs(root: string): string[] {
  const packs = join(root, 'packs')
  if (!existsSync(packs)) return []
  try {
    return readdirSync(packs, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(packs, entry.name))
      .filter((dir) => existsSync(join(dir, 'manifest.json')))
  } catch {
    return []
  }
}

function readManifestDir(dir: string): LoadedWallpaperRegistry | null {
  const manifestPath = join(dir, 'manifest.json')
  if (!existsSync(manifestPath)) return null
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown
    const registry = createWallpaperRegistry([{ manifest }])
    if (!registry.images.length) return null
    const paths = new Map<string, string>()
    for (const image of registry.images) {
      const file = join(dir, image.file)
      if (existsSync(file)) paths.set(image.id, file)
    }
    return { registry, paths }
  } catch (error) {
    console.warn('[wallpaper] 读取壁纸包失败', manifestPath, error)
    return null
  }
}

function manifestDirs(): string[] {
  const builtin = wallpaperDir()
  const user = userWallpaperDir()
  return [builtin, ...packDirs(builtin), user, ...packDirs(user)]
}

/**
 * 加载内置包、resources 扩展包与用户包。同名 id 以先出现的为准，
 * 因此内置壁纸不会被意外覆盖，后续资源包只需新增 id。
 */
export function loadWallpaperRegistry(force = false): LoadedWallpaperRegistry {
  if (cache && !force) return cache
  const parts = manifestDirs()
    .map((dir) => readManifestDir(dir))
    .filter((part): part is LoadedWallpaperRegistry => part !== null)

  if (!parts.length) {
    const paths = new Map<string, string>()
    for (const image of BUILTIN_WALLPAPER_REGISTRY.images) {
      paths.set(image.id, join(wallpaperDir(), image.file))
    }
    cache = { registry: BUILTIN_WALLPAPER_REGISTRY, paths }
    return cache
  }

  const registry = mergeWallpaperRegistries(parts.map((part) => part.registry))
  const paths = new Map<string, string>()
  for (const part of parts) {
    for (const [id, file] of part.paths) {
      if (!paths.has(id)) paths.set(id, file)
    }
  }
  cache = { registry, paths }
  return cache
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

export async function getSystemWallpaper(): Promise<string | null> {
  if (process.platform !== 'win32') return null
  try {
    const requireNative = createRequire(__filename)
    const loaded = requireNative('koffi') as {
      load(name: string): { func(signature: string): (...args: unknown[]) => unknown }
    }
    const koffi = (loaded as { default?: typeof loaded }).default ?? loaded
    const user32 = koffi.load('user32.dll')
    const SystemParametersInfoW = user32.func(
      'bool SystemParametersInfoW(uint, uint, void*, uint)'
    )
    const buffer = Buffer.alloc(1040)
    if (!SystemParametersInfoW(0x0073, 520, buffer, 0)) return null
    const text = buffer.toString('utf16le')
    const zero = text.indexOf('\u0000')
    const path = (zero >= 0 ? text.slice(0, zero) : text).trim()
    return path || null
  } catch {
    return null
  }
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
