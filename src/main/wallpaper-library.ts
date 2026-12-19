// 壁纸库的目录扫描与热加载监听。
// 只依赖 Node，方便单测直接在临时目录里验证“新增资源包后重新扫描”。

import {
  existsSync,
  readFileSync,
  readdirSync,
  watch as fsWatch,
  type FSWatcher
} from 'node:fs'
import { join } from 'node:path'
import {
  BUILTIN_WALLPAPER_REGISTRY,
  createWallpaperRegistry,
  mergeWallpaperRegistries,
  type WallpaperRegistry
} from '../shared/wallpapers'

export interface LoadedWallpaperRegistry {
  registry: WallpaperRegistry
  paths: Map<string, string>
}

/** 列出某个根目录下 packs/<pack>/manifest.json 全部存在的包目录。 */
export function listPackDirs(root: string): string[] {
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

/** 读取单个目录的 manifest；文件缺失或 JSON 损坏时返回 null。 */
export function readWallpaperManifestDir(dir: string): LoadedWallpaperRegistry | null {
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

/**
 * 按顺序扫描多个 manifest 目录并合并。同名 id 以先出现的为准。
 * 全部目录都不可用时退回内置 manifest（便于开发环境资源缺失时仍能启动）。
 */
export function scanWallpaperManifestDirs(
  dirs: readonly string[],
  fallbackDir: string
): LoadedWallpaperRegistry {
  const parts = dirs
    .map((dir) => readWallpaperManifestDir(dir))
    .filter((part): part is LoadedWallpaperRegistry => part !== null)

  if (!parts.length) {
    const paths = new Map<string, string>()
    for (const image of BUILTIN_WALLPAPER_REGISTRY.images) {
      paths.set(image.id, join(fallbackDir, image.file))
    }
    return { registry: BUILTIN_WALLPAPER_REGISTRY, paths }
  }

  const registry = mergeWallpaperRegistries(parts.map((part) => part.registry))
  const paths = new Map<string, string>()
  for (const part of parts) {
    for (const [id, file] of part.paths) {
      if (!paths.has(id)) paths.set(id, file)
    }
  }
  return { registry, paths }
}

export interface WallpaperLibraryWatcher {
  close(): void
  // 目录被创建 / 删除后重新对齐监听目标（新增 packs 子目录时使用）。
  refresh(): void
}

function watchDir(
  dir: string,
  recursive: boolean,
  onChange: () => void
): FSWatcher | null {
  const attempt = (deep: boolean): FSWatcher | null => {
    try {
      const watcher = fsWatch(dir, { persistent: false, recursive: deep }, onChange)
      watcher.on('error', () => {
        try {
          watcher.close()
        } catch {
          // 目录已被删除，忽略。
        }
      })
      return watcher
    } catch {
      return null
    }
  }
  // 部分平台不支持递归监听时退回目录本身的监听（manifest 仍在 pack 根目录）。
  return attempt(recursive) ?? (recursive ? attempt(false) : null)
}

/**
 * 监听壁纸目录变化：300ms 防抖后重新对齐监听目标并通知调用方重新扫描。
 * 返回的 watcher 不阻止进程退出；应用退出前应调用 close()。
 */
export function watchWallpaperDirectories(
  getDirs: () => readonly string[],
  onChange: () => void,
  debounceMs = 300
): WallpaperLibraryWatcher {
  const watchers = new Map<string, FSWatcher>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let closed = false

  function schedule(): void {
    if (closed) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      sync()
      try {
        onChange()
      } catch (error) {
        console.warn('[wallpaper] 壁纸库热加载回调失败', error)
      }
    }, debounceMs)
  }

  function sync(): void {
    if (closed) return
    const desired = new Set(getDirs().filter((dir) => existsSync(dir)))
    for (const [dir, watcher] of watchers) {
      if (desired.has(dir)) continue
      watcher.close()
      watchers.delete(dir)
    }
    for (const dir of desired) {
      if (watchers.has(dir)) continue
      // packs 目录可能嵌套 images/ 等资源，递归监听；根目录本身只关心 manifest/packs。
      const watcher = watchDir(dir, dir.includes('packs'), schedule)
      if (watcher) watchers.set(dir, watcher)
    }
  }

  sync()

  return {
    close(): void {
      closed = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      for (const watcher of watchers.values()) watcher.close()
      watchers.clear()
    },
    refresh(): void {
      sync()
    }
  }
}
