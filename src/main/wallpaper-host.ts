// 内置动态壁纸宿主：用现有 Electron 渲染壁纸 HTML，再通过 Win32 挂到桌面层。
// 不依赖 Lively、.NET 或 WebView2；窗口销毁后系统原静态壁纸自然恢复。

import { app, BrowserWindow, powerMonitor, protocol, screen } from 'electron'
import { existsSync, promises as fs } from 'node:fs'
import { join } from 'node:path'
import {
  minutesInTimezone,
  resolveWallpaperIdAt,
  type DynamicWallpaperConfig
} from '../shared/wallpapers'
import { windowHandle } from './desktop'
import {
  attachWallpaperWindow,
  detachWallpaperWindow,
  findWallpaperHost,
  invalidateWallpaperHost,
  positionWallpaperWindow,
  probeWallpaperLayer,
  wallpaperParentClass,
  wallpaperWindowAttached,
  wallpaperWindowVisible,
  type WallpaperAttachResult
} from './wallpaper-layer'
import {
  WALLPAPER_PAGE_HOST,
  WALLPAPER_PAGE_SCHEME,
  createWallpaperPageConfig,
  renderWallpaperPageConfigScript,
  wallpaperPageUrl
} from './wallpaper-page'
import {
  getSystemWallpaper,
  loadWallpaperRegistry,
  setSystemWallpaper,
  wallpaperPath
} from './wallpaper'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8'
}

const ALLOWED_FILES = new Set([
  '/assets/css/wallpaper.css',
  '/assets/js/wallpaper.js'
])

let protocolRegistered = false
let systemEventsBound = false
let wallpaperWindow: BrowserWindow | null = null
let activeConfig: DynamicWallpaperConfig | null = null
let lastAttach: WallpaperAttachResult | null = null
let watchdog: NodeJS.Timeout | null = null
let recoveryTimer: NodeJS.Timeout | null = null
let stopping = false
let restarting = false
let attachFailures = 0
let wallpaperSyncChain: Promise<void> = Promise.resolve()
let osBackupLoaded = false
let osBackupFileExists = false
let osBackupPath: string | null = null
const OS_WALLPAPER_BACKUP_FILE = 'dynamic-wallpaper-os-backup.json'

export function wallpaperTemplateDir(): string | null {
  const candidates = [
    join(process.resourcesPath, 'lively'),
    join(app.getAppPath(), 'resources', 'lively'),
    join(__dirname, '../../resources/lively')
  ]
  return candidates.find((dir) => existsSync(join(dir, 'index.html'))) ?? null
}

function templateFile(relative: string): string | null {
  const root = wallpaperTemplateDir()
  if (!root) return null
  return join(root, relative.replace(/^\/+/, ''))
}

function textResponse(
  body: string,
  contentType: string,
  cacheControl = 'no-store'
): Response {
  return new Response(body, {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': cacheControl
    }
  })
}

async function fileResponse(file: string): Promise<Response> {
  const data = await fs.readFile(file)
  return new Response(data as unknown as BodyInit, {
    headers: {
      'Content-Type': MIME[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache'
    }
  })
}

function registerWallpaperPageProtocol(): void {
  if (protocolRegistered) return
  protocolRegistered = true

  protocol.handle(WALLPAPER_PAGE_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      if (url.host !== WALLPAPER_PAGE_HOST) {
        return new Response('Not found', { status: 404 })
      }
      const path = decodeURIComponent(url.pathname)
      if (path === '/' || path === '/index.html') {
        const file = templateFile('index.html')
        return file
          ? textResponse(await fs.readFile(file, 'utf8'), MIME['.html'])
          : new Response('Not found', { status: 404 })
      }
      if (path === '/assets/js/wallpaper-config.js') {
        return textResponse(
          activeConfig
            ? renderWallpaperPageConfigScript(
                activeConfig,
                loadWallpaperRegistry().registry
              )
            : 'window.CASEPET_WALLPAPER_CONFIG = null;\n',
          MIME['.js']
        )
      }
      if (ALLOWED_FILES.has(path)) {
        const file = templateFile(path)
        return file ? fileResponse(file) : new Response('Not found', { status: 404 })
      }
      return new Response('Not found', { status: 404 })
    } catch (error) {
      console.error('[wallpaper-host] 壁纸页面请求失败', error)
      return new Response('Not found', { status: 404 })
    }
  })
}

function virtualScreenBounds(): { x: number; y: number; width: number; height: number } {
  const displays = screen.getAllDisplays()
  if (!displays.length) return { x: 0, y: 0, width: 1920, height: 1080 }
  const left = Math.min(...displays.map((display) => display.bounds.x))
  const top = Math.min(...displays.map((display) => display.bounds.y))
  const right = Math.max(
    ...displays.map((display) => display.bounds.x + display.bounds.width)
  )
  const bottom = Math.max(
    ...displays.map((display) => display.bounds.y + display.bounds.height)
  )
  return {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top)
  }
}

function createWallpaperWindow(): BrowserWindow {
  const bounds = virtualScreenBounds()
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    show: false,
    frame: false,
    transparent: false,
    backgroundColor: '#05070a',
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    thickFrame: false,
    enableLargerThanScreen: true,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: true,
      spellcheck: false
    }
  })
  win.setMenu(null)
  win.webContents.setBackgroundThrottling(false)
  win.webContents.on('did-finish-load', () => {
    if (activeConfig && wallpaperWindow === win) {
      void pushPageConfig(win, activeConfig)
    }
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    console.warn('[wallpaper-host] 壁纸渲染进程退出', details.reason)
    if (wallpaperWindow === win) {
      wallpaperWindow = null
      if (!win.isDestroyed()) win.destroy()
      scheduleRecovery('render-process-gone')
    }
  })
  win.on('closed', () => {
    if (wallpaperWindow === win) wallpaperWindow = null
  })
  return win
}

function waitForLoad(win: BrowserWindow): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      win.webContents.removeListener('did-finish-load', onLoad)
      win.webContents.removeListener('did-fail-load', onFail)
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    }
    const onLoad = (): void => finish()
    const onFail = (
      _event: Electron.Event,
      code: number,
      description: string
    ): void => finish(new Error(`壁纸页面加载失败 (${code}) ${description}`))
    const timer = setTimeout(() => finish(new Error('壁纸页面加载超时')), 10000)
    win.webContents.once('did-finish-load', onLoad)
    win.webContents.once('did-fail-load', onFail)
    win.loadURL(wallpaperPageUrl()).catch((error) => {
      finish(error instanceof Error ? error : new Error(String(error)))
    })
  })
}

function attachAndShow(win: BrowserWindow): WallpaperAttachResult {
  const hwnd = windowHandle(win)
  if (!hwnd) {
    return {
      ok: false,
      host: null,
      hostClass: '',
      parentClass: '',
      reason: 'native window handle unavailable'
    }
  }
  win.setIgnoreMouseEvents(true)
  // 必须先在顶层显示并激活合成器，再 SetParent 到 WorkerW；隐藏窗口挂载后 Chromium 不再出帧，桌面只会显示纯白。
  if (!win.isVisible() || !wallpaperWindowVisible(hwnd)) win.showInactive()
  const result = attachWallpaperWindow(hwnd)
  lastAttach = result
  if (!result.ok) {
    invalidateWallpaperHost()
    console.warn('[wallpaper-host] 挂载桌面壁纸层失败', {
      result,
      probe: probeWallpaperLayer()
    })
    win.hide()
    return result
  }
  if (!wallpaperWindowVisible(hwnd)) win.showInactive()
  return result
}

async function createAndAttach(config: DynamicWallpaperConfig): Promise<void> {
  activeConfig = config
  const win = createWallpaperWindow()
  wallpaperWindow = win
  try {
    await waitForLoad(win)
    const result = attachAndShow(win)
    if (!result.ok) {
      throw new Error(
        `无法挂载到桌面壁纸层（${result.reason ?? 'WorkerW / Progman 不可用'}）`
      )
    }
  } catch (error) {
    if (wallpaperWindow === win) wallpaperWindow = null
    if (!win.isDestroyed()) win.destroy()
    throw error
  }
}

function refreshPageClock(): void {
  const win = wallpaperWindow
  if (!win || win.isDestroyed()) return
  win.webContents
    .executeJavaScript(
      'window.__casepetWallpaper && window.__casepetWallpaper.refresh && window.__casepetWallpaper.refresh()'
    )
    .catch(() => {
      // 页面尚未就绪时由下一次恢复处理
    })
}

function osWallpaperBackupPath(): string {
  return join(app.getPath('userData'), OS_WALLPAPER_BACKUP_FILE)
}

function normalizeWallpaperPath(path: string): string {
  return path.replace(/\//g, '\\').replace(/\\+/g, '\\').toLowerCase()
}

function sameWallpaperPath(a: string | null, b: string | null): boolean {
  if (!a || !b) return false
  return normalizeWallpaperPath(a) === normalizeWallpaperPath(b)
}

async function readOsWallpaperBackup(): Promise<void> {
  if (osBackupLoaded) return
  osBackupLoaded = true
  try {
    const raw = await fs.readFile(osWallpaperBackupPath(), 'utf8')
    const parsed = JSON.parse(raw) as { path?: unknown }
    osBackupPath = typeof parsed.path === 'string' && parsed.path ? parsed.path : null
    osBackupFileExists = true
  } catch {
    osBackupFileExists = false
    osBackupPath = null
  }
}

async function writeOsWallpaperBackup(path: string | null): Promise<void> {
  osBackupPath = path
  osBackupFileExists = true
  try {
    const file = osWallpaperBackupPath()
    const temp = `${file}.${process.pid}.tmp`
    await fs.writeFile(temp, JSON.stringify({ path, savedAt: Date.now() }, null, 2), 'utf8')
    await fs.rename(temp, file)
  } catch (error) {
    console.warn('[wallpaper-host] 保存系统壁纸备份失败', error)
  }
}

/**
 * 让 Windows 系统壁纸跟随当前时段图：Explorer 正常桌面仍由 WorkerW 动态层覆盖，
 * 而 RustyFiles 等替换桌面的外壳会绘制系统壁纸，同步后动态壁纸不会被静态图盖住。
 */
async function confirmSystemWallpaperSync(config: DynamicWallpaperConfig): Promise<void> {
  if (process.platform !== 'win32' || stopping || !activeConfig) return
  try {
    const registry = loadWallpaperRegistry().registry
    const id = resolveWallpaperIdAt(
      config,
      minutesInTimezone(new Date(), config.timezone),
      registry
    )
    const target = wallpaperPath(id)
    if (!target) return
    const current = await getSystemWallpaper()
    if (sameWallpaperPath(current, target)) return
    await readOsWallpaperBackup()
    if (!osBackupFileExists) await writeOsWallpaperBackup(current)
    await setSystemWallpaper(target)
    console.log('[wallpaper-host] 已同步系统壁纸', { id })
  } catch (error) {
    console.warn('[wallpaper-host] 同步系统壁纸失败', error)
  }
}

function scheduleSystemWallpaperSync(config: DynamicWallpaperConfig): Promise<void> {
  const task = wallpaperSyncChain.then(
    () => confirmSystemWallpaperSync(config),
    () => confirmSystemWallpaperSync(config)
  )
  wallpaperSyncChain = task
  return task
}

async function restoreSystemWallpaperBackup(): Promise<void> {
  await readOsWallpaperBackup()
  if (!osBackupFileExists) return
  const original = osBackupPath
  if (original && existsSync(original)) {
    try {
      const current = await getSystemWallpaper()
      if (!sameWallpaperPath(current, original)) await setSystemWallpaper(original)
    } catch (error) {
      console.warn('[wallpaper-host] 恢复系统壁纸失败', error)
    }
  }
  await fs.unlink(osWallpaperBackupPath()).catch(() => {})
  osBackupFileExists = false
  osBackupPath = null
}

function ensureWallpaperHost(): boolean {
  if (!activeConfig || stopping) return false
  const win = wallpaperWindow
  if (!win || win.isDestroyed()) {
    scheduleRecovery('window-missing')
    return false
  }
  const hwnd = windowHandle(win)
  if (!hwnd) return false

  const attached = wallpaperWindowAttached(hwnd)
  if (!attached || !wallpaperWindowVisible(hwnd)) {
    const result = attachAndShow(win)
    if (!result.ok) {
      attachFailures += 1
      console.warn('[wallpaper-host] 保活失败，将在下次重试', {
        reason: result.reason,
        attempt: attachFailures
      })
      if (attachFailures >= 3) {
        attachFailures = 0
        wallpaperWindow = null
        if (!win.isDestroyed()) win.destroy()
        scheduleRecovery('attach-failed')
      }
      return false
    }
    attachFailures = 0
  } else {
    attachFailures = 0
    const target = findWallpaperHost()
    if (target) positionWallpaperWindow(hwnd, target)
  }
  refreshPageClock()
  if (activeConfig) void scheduleSystemWallpaperSync(activeConfig)
  return true
}

function scheduleRecovery(reason: string): void {
  if (!activeConfig || stopping || recoveryTimer) return
  recoveryTimer = setTimeout(() => {
    recoveryTimer = null
    if (!activeConfig || stopping) return
    const current = wallpaperWindow
    if (current && !current.isDestroyed()) {
      ensureWallpaperHost()
      return
    }
    if (restarting) return
    restarting = true
    void createAndAttach(activeConfig)
      .catch((error) => {
        console.error(`[wallpaper-host] 重建壁纸窗口失败（${reason}）`, error)
      })
      .finally(() => {
        restarting = false
      })
  }, 800)
}

function bindSystemEvents(): void {
  if (systemEventsBound) return
  systemEventsBound = true
  const recover = (reason: string): void => scheduleRecovery(reason)
  powerMonitor.on('resume', () => recover('resume'))
  powerMonitor.on('unlock-screen', () => recover('unlock-screen'))
  screen.on('display-added', () => recover('display-added'))
  screen.on('display-removed', () => recover('display-removed'))
  screen.on('display-metrics-changed', () => recover('display-metrics-changed'))
}

export async function startWallpaperHost(
  config: DynamicWallpaperConfig
): Promise<WallpaperAttachResult> {
  if (process.platform !== 'win32') {
    throw new Error('内置桌面壁纸宿主目前仅支持 Windows')
  }
  if (!wallpaperTemplateDir()) {
    throw new Error('未找到壁纸页面模板（resources/lively）')
  }
  registerWallpaperPageProtocol()
  bindSystemEvents()
  stopping = false
  activeConfig = config

  const existing = wallpaperWindow
  if (existing && !existing.isDestroyed()) {
    await updateWallpaperHost(config)
    if (!ensureWallpaperHost()) {
      throw new Error(
        lastAttach?.reason ?? '桌面壁纸层挂载失败（WorkerW / Progman 不可用）'
      )
    }
    await scheduleSystemWallpaperSync(config)
    return (
      lastAttach ?? {
        ok: true,
        host: null,
        hostClass: '',
        parentClass: '',
        reason: 'already running'
      }
    )
  }

  lastAttach = null
  attachFailures = 0
  await createAndAttach(config)
  if (!watchdog) watchdog = setInterval(ensureWallpaperHost, 5000)
  await scheduleSystemWallpaperSync(config)
  return lastAttach ?? { ok: true, host: null, hostClass: '', parentClass: '' }
}

async function pushPageConfig(
  win: BrowserWindow,
  config: DynamicWallpaperConfig
): Promise<void> {
  if (win.isDestroyed()) return
  // 每次热更新重新读取 manifest，新增资源包无需重启宿主。
  const page = createWallpaperPageConfig(
    config,
    new Date(),
    loadWallpaperRegistry(true).registry
  )
  try {
    await win.webContents.executeJavaScript(
      `window.__casepetWallpaper && window.__casepetWallpaper.applyConfig && window.__casepetWallpaper.applyConfig(${JSON.stringify(
        page
      )})`
    )
  } catch (error) {
    console.warn('[wallpaper-host] 热更新壁纸配置失败，改为重载页面', error)
    win.loadURL(wallpaperPageUrl()).catch(() => {
      // 保活逻辑会继续重试
    })
  }
}

export async function updateWallpaperHost(
  config: DynamicWallpaperConfig
): Promise<void> {
  activeConfig = config
  const win = wallpaperWindow
  if (!win || win.isDestroyed()) return
  if (win.webContents.isLoading()) return
  await pushPageConfig(win, config)
  await scheduleSystemWallpaperSync(config)
}

export async function stopWallpaperHost(): Promise<void> {
  if (stopping) return
  stopping = true
  activeConfig = null
  if (watchdog) {
    clearInterval(watchdog)
    watchdog = null
  }
  if (recoveryTimer) {
    clearTimeout(recoveryTimer)
    recoveryTimer = null
  }
  const win = wallpaperWindow
  wallpaperWindow = null
  lastAttach = null
  if (win && !win.isDestroyed()) {
    const hwnd = windowHandle(win)
    if (hwnd) detachWallpaperWindow(hwnd)
    win.destroy()
  }
  await wallpaperSyncChain
  await restoreSystemWallpaperBackup()
  stopping = false
}

export function currentWallpaperHostInfo(): {
  running: boolean
  attached: boolean
  hostClass: string
  hwnd: string | null
} {
  const win = wallpaperWindow
  if (!win || win.isDestroyed()) {
    return { running: false, attached: false, hostClass: '', hwnd: null }
  }
  const hwnd = windowHandle(win)
  return {
    running: true,
    attached: hwnd ? wallpaperWindowAttached(hwnd) : false,
    hostClass: hwnd ? wallpaperParentClass(hwnd) : '',
    hwnd: hwnd?.toString() ?? null
  }
}
