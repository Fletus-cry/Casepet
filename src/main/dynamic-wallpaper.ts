// 动态时间壁纸：设置持久化、内置宿主生命周期与可选的 Lively 包导出。
// 主流程不再检测 / 安装 / 调用 Lively。

import { app, shell } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  DEFAULT_STATIC_WALLPAPER_ID,
  defaultStaticWallpaperId,
  findWallpaper,
  normalizeDynamicWallpaper,
  type DynamicWallpaperActionResult,
  type DynamicWallpaperConfig,
  type DynamicWallpaperSettings,
  type DynamicWallpaperState,
  type WallpaperHostStatus
} from '../shared/wallpapers'
import { buildLivelyPackage, type BuiltLivelyPackage } from './lively-package'
import {
  currentWallpaperHostInfo,
  startWallpaperHost,
  stopWallpaperHost,
  updateWallpaperHost,
  wallpaperTemplateDir
} from './wallpaper-host'
import { readDynamicWallpaperSettings, writeDynamicWallpaperSettings } from './dynamic-wallpaper-settings'
import {
  loadWallpaperRegistry,
  setSystemWallpaper,
  wallpaperPath
} from './wallpaper'

const EXPORT_FOLDER = 'CasepetDynamicWallpaper'

let cachedSettings: DynamicWallpaperSettings | null = null

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'dynamic-wallpaper.json')
}

function livelyExportDir(): string {
  return join(app.getPath('userData'), 'lively-export', EXPORT_FOLDER)
}

async function loadSettings(): Promise<DynamicWallpaperSettings> {
  if (!cachedSettings) {
    const registry = loadWallpaperRegistry().registry
    const file = settingsPath()
    if (!existsSync(file)) {
      // 从旧的 Lively 配置文件名迁移一次，避免用户时间表丢失
      const legacy = join(app.getPath('userData'), 'lively-wallpaper.json')
      if (existsSync(legacy)) {
        cachedSettings = await writeDynamicWallpaperSettings(
          file,
          await readDynamicWallpaperSettings(legacy, registry),
          registry
        )
        return cachedSettings
      }
    }
    cachedSettings = await readDynamicWallpaperSettings(file, registry)
  }
  return cachedSettings
}

async function persistSettings(
  settings: DynamicWallpaperSettings
): Promise<DynamicWallpaperSettings> {
  cachedSettings = await writeDynamicWallpaperSettings(
    settingsPath(),
    settings,
    loadWallpaperRegistry().registry
  )
  return cachedSettings
}

function buildStatus(settings: DynamicWallpaperSettings): WallpaperHostStatus {
  const host = currentWallpaperHostInfo()
  return {
    supported: process.platform === 'win32',
    running: host.running,
    attached: host.attached,
    hostClass: host.hostClass,
    hwnd: host.hwnd,
    lastAppliedAt: settings.lastAppliedAt,
    lastStaticWallpaperId: settings.lastStaticWallpaperId
  }
}

export async function getDynamicWallpaperState(): Promise<DynamicWallpaperState> {
  const settings = await loadSettings()
  return {
    config: settings.dynamic,
    status: buildStatus(settings)
  }
}

export async function saveDynamicWallpaperConfig(
  value: unknown
): Promise<DynamicWallpaperState> {
  const settings = await loadSettings()
  const registry = loadWallpaperRegistry().registry
  const dynamic: DynamicWallpaperConfig = normalizeDynamicWallpaper(value, registry)
  const next = await persistSettings({ ...settings, dynamic })
  if (currentWallpaperHostInfo().running) {
    await updateWallpaperHost(next.dynamic)
  }
  return {
    config: next.dynamic,
    status: buildStatus(next)
  }
}

function stateError(
  message: string,
  hint: string,
  state: DynamicWallpaperState
): DynamicWallpaperActionResult {
  return { ok: false, error: message, hint, state }
}

export async function applyDynamicWallpaper(): Promise<DynamicWallpaperActionResult> {
  const settings = await loadSettings()
  if (process.platform !== 'win32') {
    return stateError(
      '内置动态壁纸宿主目前仅支持 Windows',
      '当前系统仍可使用面板中的时段预览。',
      { config: settings.dynamic, status: buildStatus(settings) }
    )
  }
  if (!wallpaperTemplateDir()) {
    return stateError(
      '未找到壁纸页面模板（resources/lively）',
      '请重新安装 Casepet 或检查安装目录是否完整。',
      { config: settings.dynamic, status: buildStatus(settings) }
    )
  }

  try {
    await startWallpaperHost(settings.dynamic)
  } catch (error) {
    stopWallpaperHost()
    const next = await persistSettings({
      ...settings,
      dynamic: { ...settings.dynamic, enabled: false }
    })
    return stateError(
      `启用内置动态壁纸失败：${errorText(error)}`,
      '请查看日志中的桌面层探测信息；可尝试重启资源管理器或重新登录 Windows 后重试。',
      { config: next.dynamic, status: buildStatus(next) }
    )
  }

  const next = await persistSettings({
    ...settings,
    dynamic: { ...settings.dynamic, enabled: true },
    lastAppliedAt: Date.now()
  })
  return {
    ok: true,
    state: { config: next.dynamic, status: buildStatus(next) },
    hint: '已启用内置动态壁纸；关闭 Casepet 后会恢复系统原静态壁纸。'
  }
}

export async function stopDynamicWallpaper(): Promise<DynamicWallpaperActionResult> {
  const settings = await loadSettings()
  stopWallpaperHost()
  const next = await persistSettings({
    ...settings,
    dynamic: { ...settings.dynamic, enabled: false }
  })
  return {
    ok: true,
    state: { config: next.dynamic, status: buildStatus(next) },
    hint: '已停止内置动态壁纸；系统原静态壁纸保持不变。'
  }
}

export async function restoreStaticWallpaper(): Promise<DynamicWallpaperActionResult> {
  const settings = await loadSettings()
  stopWallpaperHost()
  const registry = loadWallpaperRegistry().registry
  const fallbackId = defaultStaticWallpaperId(registry) || DEFAULT_STATIC_WALLPAPER_ID
  const preferred =
    settings.lastStaticWallpaperId && findWallpaper(settings.lastStaticWallpaperId, registry)
      ? settings.lastStaticWallpaperId
      : fallbackId
  const path = wallpaperPath(preferred) ?? wallpaperPath(fallbackId)
  if (!path) {
    const next = await persistSettings({
      ...settings,
      dynamic: { ...settings.dynamic, enabled: false }
    })
    return stateError(
      '未找到可恢复的静态壁纸文件',
      '请确认 resources/wallpapers 完整后重试。',
      { config: next.dynamic, status: buildStatus(next) }
    )
  }

  try {
    await setSystemWallpaper(path)
  } catch (error) {
    const next = await persistSettings({
      ...settings,
      dynamic: { ...settings.dynamic, enabled: false }
    })
    return stateError(
      `恢复静态壁纸失败：${errorText(error)}`,
      '设置系统壁纸需要 Windows 环境；动态壁纸已停止，原桌面壁纸仍可见。',
      { config: next.dynamic, status: buildStatus(next) }
    )
  }

  const next = await persistSettings({
    ...settings,
    lastStaticWallpaperId: preferred,
    dynamic: { ...settings.dynamic, enabled: false }
  })
  return {
    ok: true,
    state: { config: next.dynamic, status: buildStatus(next) },
    hint: `已恢复静态壁纸「${findWallpaper(preferred, registry)?.name ?? preferred}」。`
  }
}

async function exportPackage(settings: DynamicWallpaperSettings): Promise<BuiltLivelyPackage> {
  const templateDir = wallpaperTemplateDir()
  if (!templateDir) {
    throw new Error('未找到壁纸页面模板（resources/lively）')
  }
  const registry = loadWallpaperRegistry().registry
  if (!registry.images.length) throw new Error('未找到可用壁纸资源')
  return buildLivelyPackage({
    config: settings.dynamic,
    outputDir: livelyExportDir(),
    templateDir,
    registry,
    resolveImagePath: (id) => wallpaperPath(id)
  })
}

export async function openDynamicWallpaperPreview(): Promise<DynamicWallpaperActionResult> {
  const settings = await loadSettings()
  try {
    const built = await exportPackage(settings)
    await shell.openExternal(pathToFileURL(built.indexPath).toString())
    return {
      ok: true,
      exportDir: built.outputDir,
      state: { config: settings.dynamic, status: buildStatus(settings) },
      hint: '已用默认浏览器打开预览；可在地址后追加 ?time=18:30&debug=1 模拟时间。'
    }
  } catch (error) {
    return stateError(
      `打开浏览器预览失败：${errorText(error)}`,
      '可先使用面板内的时段预览。',
      { config: settings.dynamic, status: buildStatus(settings) }
    )
  }
}

export async function openDynamicWallpaperExportFolder(): Promise<DynamicWallpaperActionResult> {
  const settings = await loadSettings()
  try {
    const built = await exportPackage(settings)
    const message = await shell.openPath(built.outputDir)
    if (message) {
      return stateError(
        `打开导出目录失败：${message}`,
        '请根据日志中的路径手动打开。',
        { config: settings.dynamic, status: buildStatus(settings) }
      )
    }
    return {
      ok: true,
      exportDir: built.outputDir,
      state: { config: settings.dynamic, status: buildStatus(settings) }
    }
  } catch (error) {
    return stateError(
      `导出 Lively 包失败：${errorText(error)}`,
      '导出是可选功能，不影响内置动态壁纸。',
      { config: settings.dynamic, status: buildStatus(settings) }
    )
  }
}

/**
 * 用户主动应用静态壁纸时记录，并停用动态壁纸，保证“恢复静态壁纸”有明确目标。
 */
export async function rememberStaticWallpaper(id: string): Promise<void> {
  if (!findWallpaper(id, loadWallpaperRegistry().registry)) return
  stopWallpaperHost()
  const settings = await loadSettings()
  await persistSettings({
    ...settings,
    lastStaticWallpaperId: id,
    dynamic: { ...settings.dynamic, enabled: false }
  })
}

/**
 * 应用启动时，如果上次处于启用状态则恢复内置宿主。
 * 失败只记录日志并停用，不阻塞桌宠启动。
 */
export async function resumeDynamicWallpaper(): Promise<void> {
  const settings = await loadSettings()
  if (!settings.dynamic.enabled || process.platform !== 'win32') return
  if (!wallpaperTemplateDir()) return
  try {
    await startWallpaperHost(settings.dynamic)
  } catch (error) {
    console.error('[dynamic-wallpaper] 恢复动态壁纸失败', error)
    stopWallpaperHost()
    await persistSettings({
      ...settings,
      dynamic: { ...settings.dynamic, enabled: false }
    })
  }
}

export async function shutdownDynamicWallpaper(): Promise<void> {
  // 只销毁壁纸窗口，不改系统壁纸：桌面会回到用户原来的静态壁纸。
  stopWallpaperHost()
}

export interface WallpaperLibraryState {
  // 当前配置里引用了、但新壁纸库中已不存在的图片 id。
  missing: string[]
}

/**
 * 壁纸库变化后调用：找出已应用但被删除的图片，并让运行中的宿主重新载入配置。
 * 缺失图片只报告，不修改用户配置；渲染层会提示用户重新选择。
 */
export async function refreshDynamicWallpaperAfterLibraryChange(): Promise<WallpaperLibraryState> {
  const settings = await loadSettings()
  const registry = loadWallpaperRegistry().registry
  const referenced = new Set<string>()
  for (const slot of settings.dynamic.slots) referenced.add(slot.image)
  if (settings.dynamic.standaloneMode !== 'off') {
    referenced.add(settings.dynamic.standaloneMode)
  }
  const missing = [...referenced].filter((id) => !findWallpaper(id, registry))
  if (currentWallpaperHostInfo().running) {
    try {
      await updateWallpaperHost(settings.dynamic)
    } catch (error) {
      console.warn('[dynamic-wallpaper] 壁纸库变化后刷新宿主失败', error)
    }
  }
  return { missing }
}
