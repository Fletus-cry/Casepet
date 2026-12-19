import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  protocol,
  screen,
  shell
} from 'electron'
import { existsSync, promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, extname, join, resolve, sep } from 'node:path'
import type {
  AppConfig,
  BatchDeleteResult,
  BatchExportResult,
  BatchImportResult,
  DeleteModelResult,
  DesktopState,
  DisplayResetResult,
  ImportProgress,
  ImportResult,
  InitState,
  ModelInfo,
  OpenImporterPayload,
  PerformanceMode,
  PetConfig,
  PetViewConfig,
  Rect,
  RenameResult,
  ScaleState,
  ThemeConfig,
  ThemePatch,
  WallpaperApplyResult,
  WallpaperInfo,
  WallpaperLibrarySnapshot,
  WindowBounds
} from '../shared/types'
import {
  MAX_PETS,
  SCALE_MAX,
  SCALE_MIN
} from '../shared/types'
import {
  createPetConfig,
  DEFAULT_CONFIG,
  DEFAULT_THEME,
  listModels,
  loadConfig,
  modelsDir,
  normalizeAutoPlay,
  normalizePerformanceMode,
  normalizeSpeed,
  normalizeTheme,
  petViewConfig,
  saveConfig
} from './store'
import {
  applyDynamicWallpaper,
  getDynamicWallpaperState,
  openDynamicWallpaperExportFolder,
  openDynamicWallpaperPreview,
  refreshDynamicWallpaperAfterLibraryChange,
  rememberStaticWallpaper,
  restoreStaticWallpaper,
  resumeDynamicWallpaper,
  saveDynamicWallpaperConfig,
  shutdownDynamicWallpaper,
  stopDynamicWallpaper
} from './dynamic-wallpaper'
import {
  listWallpapers,
  reloadWallpaperLibrary,
  setSystemWallpaper,
  startWallpaperLibraryWatch,
  stopWallpaperLibraryWatch,
  wallpaperPath,
  wallpaperRegistry,
  WALLPAPER_GALLERY_URL
} from './wallpaper'
import {
  importLocalBatchFiles,
  importLocalBatchFolder,
  importLocalModels,
  importRemoteModel
} from './importer'
import {
  applyWindowRegion,
  attachDesktopOwner,
  clearWindowRegion,
  ensureDesktopVisible,
  probeDesktop,
  attachDesktopOverlay
} from './desktop'

const WINDOW_WIDTH = 420
const WINDOW_HEIGHT = 620
const DEFAULT_MODEL_ID = '302305'
const SCALES = [0.1, 0.25, 0.5, 1, 2, 3, 5]
const OPTIONS_WIDTH = 420
const OPTIONS_HEIGHT = 620
const OPTIONS_MIN_WIDTH = 320
const OPTIONS_MIN_HEIGHT = 420
const OPTIONS_MAX_WIDTH = 720
const OPTIONS_MAX_HEIGHT = 900
const MIME: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.atlas': 'text/plain; charset=utf-8',
  '.skel': 'application/octet-stream',
  '.moc3': 'application/octet-stream',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8'
}

// 默认使用 GPU，保证 144Hz 高刷和老机器性能；只有显式传入 --safe-gpu
// 或设置 PET_SAFE_GPU=1 时才走软件渲染兼容模式。
if (process.argv.includes('--safe-gpu') || process.env.PET_SAFE_GPU === '1') {
  app.disableHardwareAcceleration()
}
// 显卡不可用时允许 SwiftShader 兜底，避免 Live2D 直接黑屏
app.commandLine.appendSwitch('enable-unsafe-swiftshader')
// 壁纸窗口被桌面图标层遮挡时仍保持渲染与计时器运行
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'pet-model',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  },
  {
    scheme: 'wallpaper',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true
    }
  },
  {
    scheme: 'casepet-wallpaper',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true
    }
  }
])

interface PetRuntime {
  id: string
  config: PetConfig
  window: BrowserWindow
}

const petRuntimes = new Map<string, PetRuntime>()
const desktopUnloadedPets = new Set<string>()
let mainWindow: BrowserWindow | null = null
let desktopWindow: BrowserWindow | null = null
let optionsWindow: BrowserWindow | null = null
let optionsPetId: string | null = null
let desktopPetId: string | null = null
let tray: Tray | null = null
let config: AppConfig = { ...DEFAULT_CONFIG, pets: [] }
let models: ModelInfo[] = []
let importBusy = false
let emptyModelPromptShown = false
let desktopWatchdog: NodeJS.Timeout | null = null
let desktopInputWindow: BrowserWindow | null = null
let desktopInputPromise: Promise<BrowserWindow | null> | null = null
let lastDesktopPetRect: Rect | null = null
let desktopUiInteractive = false
let desktopHiddenByUser = false
const autoPlayTimers = new Map<string, NodeJS.Timeout>()
const boundsTimers = new Map<string, NodeJS.Timeout>()
let dragState: {
  petId: string
  startX: number
  startY: number
  winX: number
  winY: number
  winW: number
  winH: number
} | null = null
let dragMoveTimer: NodeJS.Timeout | null = null
let dragging = false
let testCursorPoint: { x: number; y: number } | null = null
let configSaveTimer: NodeJS.Timeout | null = null
let optionsBoundsTimer: NodeJS.Timeout | null = null
let quitting = false

function currentCursorPoint(): { x: number; y: number } {
  return testCursorPoint ?? screen.getCursorScreenPoint()
}

async function appendDragTrace(entry: unknown): Promise<void> {
  try {
    await fs.appendFile(
      join(app.getPath('temp'), 'uttu-drag-trace.jsonl'),
      `${JSON.stringify(entry)}\n`
    )
  } catch {
    // 诊断日志失败不应影响拖动
  }
}

const smokeCapturePath = process.env.PET_SMOKE_CAPTURE
const smoke = Boolean(smokeCapturePath)
const smokeDump = process.env.PET_SMOKE_DUMP === '1'

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function mimeFor(file: string): string {
  return MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'
}

function safeJoin(root: string, rel: string): string {
  const base = resolve(root)
  const target = resolve(base, rel)
  if (target !== base && !target.startsWith(base + sep)) {
    throw new Error('Invalid model path')
  }
  return target
}

function registerModelProtocol(): void {
  protocol.handle('pet-model', async (request) => {
    try {
      const url = new URL(request.url)
      if (url.host !== 'local') {
        return new Response('Not found', { status: 404 })
      }
      const segments = url.pathname.split('/').filter(Boolean)
      const id = decodeURIComponent(segments.shift() ?? '')
      if (!id) return new Response('Not found', { status: 404 })
      const rel = segments.map((segment) => decodeURIComponent(segment)).join('/')
      const root = join(modelsDir(), id)
      const file = safeJoin(root, rel)
      const data = await fs.readFile(file)
      return new Response(data as unknown as BodyInit, {
        headers: {
          'Content-Type': mimeFor(file),
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

function registerWallpaperProtocol(): void {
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
          'Content-Type': mimeFor(file),
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=86400'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

function appIconPath(): string {
  const packagedPath = join(process.resourcesPath, 'icon.png')
  const devPath = join(__dirname, '../../resources/icon.png')
  const candidates = app.isPackaged ? [packagedPath, devPath] : [devPath, packagedPath]
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]
}

function createTrayIcon(): Electron.NativeImage {
  const iconPath = appIconPath()
  const icon = nativeImage.createFromPath(iconPath)
  if (!icon.isEmpty()) {
    return icon.resize({ width: 16, height: 16 })
  }
  console.warn(`[pet] 应用图标加载失败，使用内置托盘图标：${iconPath}`)

  const size = 16
  const buffer = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = (y * size + x) * 4
      const dx = x - 7.5
      const dy = y - 8.5
      const body = dx * dx + dy * dy < 29
      const leftEar = x >= 3 && x <= 6 && y >= 1 && y <= 5
      const rightEar = x >= 9 && x <= 12 && y >= 1 && y <= 5
      if (body || leftEar || rightEar) {
        buffer[index] = 70
        buffer[index + 1] = 214
        buffer[index + 2] = 122
        buffer[index + 3] = 255
      }
    }
  }
  return nativeImage.createFromBitmap(buffer, { width: size, height: size })
}

function petById(id: string | null | undefined): PetRuntime | null {
  if (!id) return null
  return petRuntimes.get(id) ?? null
}

function activePet(): PetRuntime | null {
  return petById(config.activePetId) ?? [...petRuntimes.values()][0] ?? null
}

function focusedPet(): PetRuntime | null {
  if (config.desktopMode) return petById(desktopPetId) ?? activePet()
  return activePet()
}

function petWindow(id: string): BrowserWindow | null {
  const pet = petById(id)
  return pet && !pet.window.isDestroyed() ? pet.window : null
}

function allPetWindows(): BrowserWindow[] {
  return [...petRuntimes.values()]
    .map((pet) => pet.window)
    .filter((win) => !win.isDestroyed())
}

function targetWindowForPet(id: string): BrowserWindow | null {
  if (config.desktopMode && desktopPetId === id && desktopWindow && !desktopWindow.isDestroyed()) {
    return desktopWindow
  }
  return petWindow(id)
}

function broadcast(channel: string, ...args: unknown[]): void {
  for (const win of allPetWindows()) win.webContents.send(channel, ...args)
  if (desktopWindow && !desktopWindow.isDestroyed()) {
    desktopWindow.webContents.send(channel, ...args)
  }
  if (optionsWindow && !optionsWindow.isDestroyed()) {
    optionsWindow.webContents.send(channel, ...args)
  }
}

function sendToPet(petId: string, channel: string, ...args: unknown[]): void {
  const win = targetWindowForPet(petId)
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

function petView(pet: PetRuntime): PetViewConfig {
  return petViewConfig(config, pet.config)
}

function scheduleSave(delay = 250): void {
  if (configSaveTimer) clearTimeout(configSaveTimer)
  configSaveTimer = setTimeout(() => {
    configSaveTimer = null
    void saveConfig(config)
  }, delay)
}

function setActivePet(pet: PetRuntime): void {
  if (config.activePetId === pet.id) return
  config.activePetId = pet.id
  scheduleSave()
  refreshTray()
}

function syncMainWindow(): void {
  const pet = activePet()
  mainWindow = pet && !pet.window.isDestroyed() ? pet.window : null
}

function buildTrayMenu(): Menu {
  const focusPet = focusedPet()
  const focusConfig = focusPet?.config
  const activeScale = config.desktopMode ? config.desktopScale : focusConfig?.scale ?? 1
  const petItems: Electron.MenuItemConstructorOptions[] = [...petRuntimes.values()].map(
    (pet, index) => ({
      label: `${index + 1}. ${modelName(pet.config.modelId)}`,
      type: 'radio' as const,
      checked: pet.id === (focusPet?.id ?? ''),
      click: () => {
        if (config.desktopMode) return
        showPet(pet.id)
        pet.window.focus()
      }
    })
  )
  const template: Electron.MenuItemConstructorOptions[] = [
    { label: '选项…', click: () => void openOptions(focusPet?.id) },
    {
      label: '新建桌宠',
      enabled: !config.desktopMode && petRuntimes.size < MAX_PETS,
      click: () => void createPet()
    },
    {
      label: '关闭当前桌宠',
      enabled: !config.desktopMode && petRuntimes.size > 1,
      click: () => void closePet(focusPet?.id)
    },
    {
      label: '桌宠',
      enabled: !config.desktopMode && petItems.length > 0,
      submenu: petItems
    },
    { label: '显示 / 隐藏桌宠', click: () => toggleWindow() },
    { type: 'separator' },
    { label: '更改主题…', click: () => void openThemeSettings() },
    {
      label: '切换模型',
      submenu: [
        { label: '＋ 导入模型…', click: () => openImporter(undefined, undefined, focusPet?.id) },
        { type: 'separator' },
        ...(models.length
          ? models.map((model) => ({
              label: model.name,
              type: 'radio' as const,
              checked: model.id === focusConfig?.modelId,
              click: () => void switchModel(focusPet?.id, model.id)
            }))
          : [{ label: '暂无缓存模型', enabled: false }])
      ]
    },
    {
      label: '缩放',
      submenu: SCALES.map((scale) => ({
        label: `${Math.round(scale * 100)}%`,
        type: 'radio' as const,
        checked: Math.abs(activeScale - scale) < 0.01,
        click: () => void applyScaleSmart(focusPet?.id, scale)
      }))
    },
    {
      label: '总在最前',
      type: 'checkbox',
      checked: focusConfig?.alwaysOnTop ?? true,
      enabled: !config.desktopMode,
      click: (item) => void applyAlwaysOnTop(focusPet?.id, item.checked)
    },
    { label: '刷新', click: () => void refreshPet(focusPet?.id) },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() }
  ]
  return Menu.buildFromTemplate(template)
}

function refreshTray(): void {
  tray?.setContextMenu(buildTrayMenu())
}

function modelName(modelId: string | null | undefined): string {
  return models.find((model) => model.id === modelId)?.name ?? '未选择模型'
}

function clearAutoPlayTimer(petId: string): void {
  const timer = autoPlayTimers.get(petId)
  if (timer) {
    clearTimeout(timer)
    autoPlayTimers.delete(petId)
  }
}

function clearAllAutoPlayTimers(): void {
  for (const timer of autoPlayTimers.values()) clearTimeout(timer)
  autoPlayTimers.clear()
}

function scheduleAutoPlay(petId: string): void {
  clearAutoPlayTimer(petId)
  const pet = petById(petId)
  if (!pet) return
  const settings = pet.config.autoPlay
  if (!settings.enabled) return
  const seconds = settings.random
    ? settings.minInterval +
      Math.floor(Math.random() * (settings.maxInterval - settings.minInterval + 1))
    : settings.interval
  const timer = setTimeout(() => {
    autoPlayTimers.delete(petId)
    const runtime = petById(petId)
    if (!runtime) return
    const win = targetWindowForPet(petId)
    const visible = config.desktopMode
      ? desktopPetId === petId && Boolean(desktopWindow?.isVisible()) && !desktopHiddenByUser
      : Boolean(win?.isVisible())
    if (visible && win) win.webContents.send('pet:autoplay-trigger')
    scheduleAutoPlay(petId)
  }, Math.max(1, seconds) * 1000)
  autoPlayTimers.set(petId, timer)
}

function scheduleAllAutoPlay(): void {
  for (const pet of petRuntimes.values()) scheduleAutoPlay(pet.id)
}

function showPet(petId: string): void {
  const pet = petById(petId)
  if (!pet) return
  if (config.desktopMode) {
    desktopHiddenByUser = false
    desktopWindow?.showInactive()
    if (desktopWindow) {
      ensureDesktopVisible(desktopWindow)
      updateDesktopInputWindow(lastDesktopPetRect)
    }
    return
  }
  pet.config.visible = true
  scheduleSave()
  if (!pet.window.isVisible()) pet.window.show()
  if (desktopUnloadedPets.delete(pet.id)) loadPetModel(pet)
  pet.window.focus()
  setActivePet(pet)
}

function hidePet(petId: string): void {
  const pet = petById(petId)
  if (!pet) return
  if (config.desktopMode) {
    desktopHiddenByUser = true
    desktopWindow?.hide()
    hideDesktopInputWindow()
    return
  }
  pet.config.visible = false
  scheduleSave()
  pet.window.hide()
}

function toggleWindow(): void {
  if (config.desktopMode) {
    if (!desktopWindow) return
    if (desktopWindow.isVisible() && !desktopHiddenByUser) {
      desktopHiddenByUser = true
      desktopWindow.hide()
      hideDesktopInputWindow()
    } else {
      desktopHiddenByUser = false
      desktopWindow.showInactive()
      ensureDesktopVisible(desktopWindow)
      updateDesktopInputWindow(lastDesktopPetRect)
    }
    return
  }
  const pet = activePet()
  if (!pet) return
  if (pet.window.isVisible()) hidePet(pet.id)
  else showPet(pet.id)
}

function optionsBoundsFor(): WindowBounds {
  const display = screen.getPrimaryDisplay().workArea
  const saved = config.optionsBounds
  const width = Math.min(OPTIONS_MAX_WIDTH, Math.max(OPTIONS_MIN_WIDTH, saved?.width ?? OPTIONS_WIDTH))
  const height = Math.min(
    OPTIONS_MAX_HEIGHT,
    Math.max(OPTIONS_MIN_HEIGHT, saved?.height ?? OPTIONS_HEIGHT)
  )
  if (saved) {
    return clampBoundsToDisplay({
      x: saved.x,
      y: saved.y,
      width,
      height
    })
  }
  return clampBoundsToDisplay({
    x: display.x + Math.round((display.width - width) / 2),
    y: display.y + Math.round((display.height - height) / 2),
    width,
    height
  })
}

function saveOptionsBounds(): void {
  if (!optionsWindow || optionsWindow.isDestroyed()) return
  if (optionsBoundsTimer) clearTimeout(optionsBoundsTimer)
  optionsBoundsTimer = setTimeout(() => {
    optionsBoundsTimer = null
    if (!optionsWindow || optionsWindow.isDestroyed()) return
    config.optionsBounds = optionsWindow.getBounds()
    scheduleSave(200)
  }, 300)
}

async function ensureOptionsWindow(petId: string | null): Promise<BrowserWindow | null> {
  const target = petById(petId) ?? focusedPet()
  if (!target) return null
  const previousPetId = optionsPetId
  optionsPetId = target.id
  if (optionsWindow && !optionsWindow.isDestroyed()) {
    optionsWindow.setTitle(`Casepet 选项 · ${modelName(target.config.modelId)}`)
    optionsWindow.show()
    optionsWindow.focus()
    optionsWindow.webContents.focus()
    if (previousPetId !== target.id) {
      try {
        await loadRenderer(optionsWindow, { options: '1', pet: target.id })
      } catch (error) {
        console.error('[options] 切换桌宠失败', error)
      }
      if (optionsWindow && !optionsWindow.isDestroyed()) optionsWindow.webContents.focus()
    }
    optionsWindow.webContents.send('state:init', {
      config: petView(target),
      models,
      version: app.getVersion(),
      theme: config.theme,
      performanceMode: config.performanceMode
    } satisfies InitState)
    return optionsWindow
  }

  const bounds = optionsBoundsFor()
  const display = screen.getDisplayMatching(bounds).workArea
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    minWidth: Math.min(OPTIONS_MIN_WIDTH, display.width),
    minHeight: Math.min(OPTIONS_MIN_HEIGHT, display.height),
    maxWidth: Math.min(OPTIONS_MAX_WIDTH, display.width),
    maxHeight: Math.min(OPTIONS_MAX_HEIGHT, display.height),
    title: `Casepet 选项 · ${modelName(target.config.modelId)}`,
    icon: appIconPath(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: true
    }
  })
  optionsWindow = win
  win.setMenu(null)
  win.setAlwaysOnTop(true, 'floating')
  bindWindowDiagnostics(win)
  win.on('moved', saveOptionsBounds)
  win.on('resize', saveOptionsBounds)
  win.on('closed', () => {
    if (optionsWindow === win) optionsWindow = null
  })

  try {
    await loadRenderer(win, { options: '1', pet: target.id })
  } catch (error) {
    console.error('[options] 窗口加载失败', error)
    optionsWindow = null
    win.destroy()
    return null
  }
  if (!win.isDestroyed()) {
    win.show()
    win.focus()
    win.webContents.focus()
  }
  return win
}

async function openOptions(petId?: string | null): Promise<void> {
  const target = petById(petId) ?? focusedPet()
  if (!target) return
  const win = await ensureOptionsWindow(target.id)
  if (!win || win.isDestroyed()) return
  if (!win.isVisible()) win.show()
  win.focus()
  win.webContents.focus()
  win.webContents.send('ui:open-options')
}

async function openThemeSettings(): Promise<void> {
  const target = focusedPet() ?? activePet()
  if (!target) return
  const win = await ensureOptionsWindow(target.id)
  if (!win || win.isDestroyed()) return
  if (!win.isVisible()) win.show()
  win.focus()
  win.webContents.focus()
  win.webContents.send('ui:open-theme')
}

async function applyTheme(patch: ThemePatch): Promise<ThemeConfig> {
  config.theme = normalizeTheme({ ...config.theme, ...patch })
  await saveConfig(config)
  broadcast('theme:updated', config.theme)
  return config.theme
}

async function resetTheme(): Promise<ThemeConfig> {
  config.theme = { ...DEFAULT_THEME }
  await saveConfig(config)
  broadcast('theme:updated', config.theme)
  return config.theme
}

async function applyPerformanceMode(value: unknown): Promise<PerformanceMode> {
  config.performanceMode = normalizePerformanceMode(value)
  await saveConfig(config)
  broadcast('performance:updated', config.performanceMode)
  return config.performanceMode
}

function autoLaunchEnabled(): boolean {
  if (!autoLaunchSupported()) return false
  try {
    return app.getLoginItemSettings().openAtLogin
  } catch {
    return false
  }
}

// 开发模式下 execPath 是 electron.exe，写入登录项会指向 Electron 本体，
// 因此只允许安装版（安装包里进程名是 Casepet.exe）修改开机启动。
function autoLaunchSupported(): boolean {
  return app.isPackaged && basename(process.execPath).toLowerCase() !== 'electron.exe'
}

function setAutoLaunch(enabled: boolean): boolean {
  if (!autoLaunchSupported()) return false
  try {
    app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath })
  } catch (error) {
    console.error('[pet] 设置开机自启动失败', error)
  }
  return autoLaunchEnabled()
}

async function applyWallpaperById(id: string): Promise<WallpaperApplyResult> {
  const wallpaper = listWallpapers().find((item) => item.id === id)
  if (!wallpaper) return { ok: false, error: '壁纸不存在' }
  try {
    await setSystemWallpaper(wallpaper.path)
    await rememberStaticWallpaper(id)
    return { ok: true }
  } catch (error) {
    console.error('[wallpaper] 设置失败', error)
    return { ok: false, error: errorText(error) }
  }
}

function wallpaperList(): WallpaperInfo[] {
  return listWallpapers().map(
    ({ id, name, groupId, groupName, category, mode, rotationEligible }) => ({
      id,
      name,
      previewUrl: `wallpaper://local/${encodeURIComponent(id)}`,
      groupId,
      groupName,
      category,
      mode,
      rotationEligible
    })
  )
}

/** 重新扫描壁纸库并返回渲染层需要的完整快照。 */
async function reloadWallpaperSnapshot(): Promise<WallpaperLibrarySnapshot> {
  reloadWallpaperLibrary()
  const { missing } = await refreshDynamicWallpaperAfterLibraryChange()
  return {
    list: wallpaperList(),
    registry: wallpaperRegistry(),
    missing
  }
}

function openImporter(
  error?: string,
  prefill?: string,
  petId?: string | null,
  notice?: string
): void {
  const target = petById(petId) ?? focusedPet()
  if (!target) return
  void ensureOptionsWindow(target.id).then((win) => {
    if (!win || win.isDestroyed()) return
    if (!win.isVisible()) win.show()
    win.focus()
    win.webContents.focus()
    const payload: OpenImporterPayload = { error, prefill, notice }
    win.webContents.send('ui:open-importer', payload)
  })
}

function sendProgress(progress: ImportProgress): void {
  console.log(`[pet] ${progress.stage}: ${progress.message}`)
  broadcast('import:progress', progress)
}

async function runImport<T>(task: () => Promise<T>): Promise<T> {
  importBusy = true
  try {
    return await task()
  } finally {
    importBusy = false
  }
}

async function runLocalImport(
  petId: string,
  source: string
): Promise<ImportResult> {
  const pet = petById(petId)
  if (!pet) return { ok: false, error: '桌宠不存在' }
  try {
    const imported = await runImport(() => importLocalModels(source, sendProgress))
    const info = imported[0]
    pet.config.modelId = info.id
    await saveConfig(config)
    models = await listModels()
    refreshTray()
    broadcast('models:updated', models)
    sendToPet(pet.id, 'pet:load', info)
    return { ok: true, meta: info, imported }
  } catch (error) {
    return { ok: false, error: errorText(error) }
  }
}

async function switchModel(petId: string | null | undefined, id: string): Promise<void> {
  const pet = petById(petId)
  const info = models.find((model) => model.id === id)
  if (!pet || !info) return
  pet.config.modelId = info.id
  await saveConfig(config)
  if (!config.desktopMode && pet.window.isVisible()) pet.window.show()
  sendToPet(pet.id, 'pet:load', info)
  refreshTray()
}

async function runBatchImport(
  petId: string,
  task: () => Promise<{
    imported: ModelInfo[]
    failed: Array<{ source: string; error: string }>
  }>
): Promise<BatchImportResult> {
  if (importBusy) {
    return { ok: false, imported: [], failed: [], error: '已有导入任务正在进行，请稍候' }
  }
  const pet = petById(petId)
  if (!pet) {
    return { ok: false, imported: [], failed: [], error: '桌宠不存在' }
  }
  try {
    const summary = await runImport(task)
    if (summary.imported.length) {
      models = await listModels()
      pet.config.modelId = summary.imported[0].id
      await saveConfig(config)
      refreshTray()
      broadcast('models:updated', models)
      sendToPet(pet.id, 'pet:load', summary.imported[0])
    }
    return { ok: true, imported: summary.imported, failed: summary.failed }
  } catch (error) {
    return { ok: false, imported: [], failed: [], error: errorText(error) }
  }
}

async function resetDisplaySettings(petId: string): Promise<DisplayResetResult> {
  const pet = petById(petId)
  if (!pet) {
    return {
      scale: 1,
      desktopScale: config.desktopScale,
      offsetX: config.desktopOffsetX,
      offsetY: config.desktopOffsetY,
      speed: 1
    }
  }
  pet.config.scale = 1
  pet.config.speed = 1
  config.desktopScale = DEFAULT_CONFIG.desktopScale
  config.desktopOffsetX = 0
  config.desktopOffsetY = 0
  await saveConfig(config)
  if (config.desktopMode && desktopPetId === pet.id) {
    await applyDesktopScale(config.desktopScale)
  } else {
    await applyScale(pet.id, pet.config.scale)
  }
  broadcast('pet:desktop-state', desktopState(config.desktopMode))
  sendToPet(pet.id, 'pet:speed', pet.config.speed)
  refreshTray()
  return {
    scale: pet.config.scale,
    desktopScale: config.desktopScale,
    offsetX: config.desktopOffsetX,
    offsetY: config.desktopOffsetY,
    speed: pet.config.speed
  }
}

async function refreshPet(petId?: string | null): Promise<void> {
  if (importBusy) {
    console.warn('[pet] 导入进行中，暂时不能刷新')
    return
  }
  const pet = petById(petId) ?? activePet()
  if (!pet) return
  clearAutoPlayTimer(pet.id)
  models = await listModels()
  refreshTray()
  console.log('[pet] refresh', pet.id)

  if (config.desktopMode && desktopPetId === pet.id) {
    const win = desktopWindow
    if (win && !win.isDestroyed()) {
      win.webContents.reload()
      if (desktopHiddenByUser) {
        win.hide()
        hideDesktopInputWindow()
      } else {
        ensureDesktopVisible(win)
      }
    } else {
      const created = await ensureDesktopWindow()
      if (created) {
        if (desktopHiddenByUser) {
          created.hide()
          hideDesktopInputWindow()
        } else {
          created.showInactive()
          ensureDesktopVisible(created)
          startDesktopWatchdog()
        }
      }
    }
  } else {
    const win = pet.window
    if (win.isDestroyed()) return
    if (win.webContents.isCrashed()) {
      await recreatePetWindow(pet)
    } else {
      win.webContents.reload()
    }
  }
  scheduleAutoPlay(pet.id)
}

function clampScale(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(SCALE_MAX, Math.max(SCALE_MIN, value))
}

function scaledWindowSize(scale: number): { width: number; height: number } {
  const area = screen.getPrimaryDisplay().workArea
  return {
    width: Math.max(1, Math.min(area.width, Math.round(WINDOW_WIDTH * scale))),
    height: Math.max(1, Math.min(area.height, Math.round(WINDOW_HEIGHT * scale)))
  }
}

function clampBoundsToDisplay(bounds: WindowBounds): WindowBounds {
  const area = screen.getDisplayMatching(bounds).workArea
  const maxX = area.x + area.width - bounds.width
  const maxY = area.y + area.height - bounds.height
  const x =
    maxX >= area.x
      ? Math.min(Math.max(bounds.x, area.x), maxX)
      : area.x + (area.width - bounds.width) / 2
  const y =
    maxY >= area.y
      ? Math.min(Math.max(bounds.y, area.y), maxY)
      : area.y + area.height - bounds.height
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: bounds.width,
    height: bounds.height
  }
}

async function applyScale(petId: string, scale: number): Promise<void> {
  const pet = petById(petId)
  if (!pet) return
  pet.config.scale = clampScale(scale)
  const size = scaledWindowSize(pet.config.scale)
  const win = pet.window
  if (!win.isDestroyed()) {
    const old = win.getBounds()
    const next = clampBoundsToDisplay({
      x: Math.round(old.x + old.width / 2 - size.width / 2),
      y: Math.round(old.y + old.height - size.height),
      ...size
    })
    win.setBounds(next)
    pet.config.bounds = next
  }
  await saveConfig(config)
  const state: ScaleState = {
    scale: pet.config.scale,
    ...size,
    desktopMode: false
  }
  win.webContents.send('pet:scale', state)
  refreshTray()
}

async function applyDesktopScale(scale: number): Promise<void> {
  config.desktopScale = clampScale(scale)
  await saveConfig(config)
  const display = screen.getPrimaryDisplay()
  const state: ScaleState = {
    scale: config.desktopScale,
    width: display.bounds.width,
    height: display.bounds.height,
    desktopMode: true
  }
  if (desktopWindow && !desktopWindow.isDestroyed()) {
    desktopWindow.webContents.send('pet:scale', state)
  }
  if (optionsWindow && !optionsWindow.isDestroyed()) {
    optionsWindow.webContents.send('pet:desktop-state', desktopState(true))
  }
  refreshTray()
}

async function applyScaleSmart(petId: string | null | undefined, scale: number): Promise<void> {
  if (config.desktopMode) await applyDesktopScale(scale)
  else if (petId) await applyScale(petId, scale)
}

async function applyAlwaysOnTop(
  petId: string | null | undefined,
  value: boolean
): Promise<void> {
  const pet = petById(petId)
  if (!pet) return
  pet.config.alwaysOnTop = value
  pet.window.setAlwaysOnTop(value, 'floating')
  await saveConfig(config)
  refreshTray()
}

function desktopScaleState(): ScaleState {
  const display = screen.getPrimaryDisplay()
  return {
    scale: config.desktopScale,
    width: display.bounds.width,
    height: display.bounds.height,
    desktopMode: true
  }
}

function desktopState(enabled = config.desktopMode): DesktopState {
  return {
    enabled,
    scale: config.desktopScale,
    offsetX: config.desktopOffsetX,
    offsetY: config.desktopOffsetY
  }
}

async function applyDesktopOffset(x: number, y: number): Promise<void> {
  config.desktopOffsetX = Math.min(50, Math.max(-50, Number.isFinite(x) ? x : 0))
  config.desktopOffsetY = Math.min(50, Math.max(-50, Number.isFinite(y) ? y : 0))
  await saveConfig(config)
  broadcast('pet:desktop-state', desktopState(true))
}

function sanitizeRects(value: unknown): Rect[] {
  if (!Array.isArray(value)) return []
  const rects: Rect[] = []
  for (const item of value.slice(0, 32)) {
    if (!item || typeof item !== 'object') continue
    const source = item as Record<string, unknown>
    const x = Number(source.x)
    const y = Number(source.y)
    const width = Number(source.width)
    const height = Number(source.height)
    if (![x, y, width, height].every(Number.isFinite)) continue
    if (width <= 0 || height <= 0) continue
    rects.push({ x, y, width, height })
  }
  return rects
}

function startDesktopWatchdog(): void {
  if (desktopWatchdog) return
  desktopWatchdog = setInterval(() => {
    if (!config.desktopMode || desktopHiddenByUser) return
    if (!desktopWindow || desktopWindow.isDestroyed()) return
    ensureDesktopVisible(desktopWindow)
    const input = desktopInputWindow
    if (input && !input.isDestroyed() && lastDesktopPetRect && !desktopUiInteractive) {
      if (!input.isVisible() || input.isMinimized()) {
        if (input.isMinimized()) input.restore()
        input.showInactive()
        attachDesktopOverlay(input)
      }
    }
  }, 1000)
}

function stopDesktopWatchdog(): void {
  if (!desktopWatchdog) return
  clearInterval(desktopWatchdog)
  desktopWatchdog = null
}

const DESKTOP_INPUT_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;cursor:default;}
</style></head><body><script>
document.addEventListener('contextmenu', function (event) {
  event.preventDefault();
  window.petAPI.desktopInput('right');
});
document.addEventListener('pointerup', function (event) {
  if (event.button === 0) window.petAPI.desktopInput('left');
});
</script></body></html>`

async function ensureDesktopInputWindow(): Promise<BrowserWindow | null> {
  if (desktopInputWindow && !desktopInputWindow.isDestroyed()) return desktopInputWindow
  if (desktopInputPromise) return desktopInputPromise
  desktopInputPromise = (async () => {
    const win = new BrowserWindow({
      x: 0,
      y: 0,
      width: 8,
      height: 8,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      show: false,
      skipTaskbar: true,
      resizable: false,
      focusable: false,
      hasShadow: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        spellcheck: false,
        backgroundThrottling: false
      }
    })
    desktopInputWindow = win
    win.on('closed', () => {
      if (desktopInputWindow === win) desktopInputWindow = null
      desktopInputPromise = null
    })
    attachDesktopOverlay(win)
    await win.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(DESKTOP_INPUT_HTML)}`)
    win.showInactive()
    const handle = win.getNativeWindowHandle().readBigUInt64LE()
    console.log('[desktop] 输入层创建', handle.toString())
    return win
  })().catch((error) => {
    console.error('[desktop] 输入层创建失败', error)
    desktopInputPromise = null
    return null
  })
  return desktopInputPromise
}

function hideDesktopInputWindow(): void {
  const win = desktopInputWindow
  if (win && !win.isDestroyed()) win.hide()
}

function updateDesktopInputWindow(rect: Rect | null): void {
  lastDesktopPetRect = rect
  if (
    !config.desktopMode ||
    desktopUiInteractive ||
    !rect ||
    rect.width < 2 ||
    rect.height < 2
  ) {
    hideDesktopInputWindow()
    return
  }
  void ensureDesktopInputWindow().then((win) => {
    if (!win || win.isDestroyed() || !config.desktopMode) return
    win.setBounds({
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.max(2, Math.round(rect.width)),
      height: Math.max(2, Math.round(rect.height))
    })
    if (!win.isVisible()) win.showInactive()
  })
}

function destroyDesktopInputWindow(): void {
  const win = desktopInputWindow
  desktopInputWindow = null
  desktopInputPromise = null
  desktopUiInteractive = false
  if (win && !win.isDestroyed()) win.destroy()
}

async function ensureDesktopWindow(): Promise<BrowserWindow | null> {
  if (desktopWindow && !desktopWindow.isDestroyed()) return desktopWindow

  const display = screen.getPrimaryDisplay()
  // 桌面模式使用完整屏幕分辨率，不用 workArea，避免任务栏占位导致画布被裁小
  const area = display.bounds
  const win = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    focusable: true,
    title: 'Casepet（桌面模式）',
    icon: appIconPath(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  })
  desktopWindow = win
  win.setMenu(null)
  win.setAlwaysOnTop(false)
  bindWindowDiagnostics(win)

  win.once('ready-to-show', () => {
    if (!config.desktopMode) return
    attachDesktopOwner(win)
    win.showInactive()
    ensureDesktopVisible(win)
    startDesktopWatchdog()
  })
  win.on('closed', () => {
    if (desktopWindow === win) desktopWindow = null
    destroyDesktopInputWindow()
    stopDesktopWatchdog()
  })

  console.log(
    '[desktop] display',
    JSON.stringify({
      bounds: display.bounds,
      workArea: display.workArea,
      scaleFactor: display.scaleFactor
    })
  )
  console.log('[desktop] probe', JSON.stringify(probeDesktop()))
  const attached = attachDesktopOwner(win)
  // 桌面画布默认全屏、全鼠标穿透；模型点击交给独立的小输入层
  clearWindowRegion(win)
  win.setIgnoreMouseEvents(true)

  const query: Record<string, string> = { desktop: '1' }
  if (desktopPetId) query.pet = desktopPetId
  if (smoke) query.smoke = '1'
  if (smokeDump) query.dump = '1'
  try {
    await loadRenderer(win, query)
  } catch (error) {
    console.error('[desktop] 桌面窗口加载失败', error)
    desktopWindow = null
    win.destroy()
    return null
  }

  if (!attached.ok) {
    console.warn('[desktop] owner 未生效，桌面模式可能无法保持在图标层')
  }
  return win
}

async function setDesktopMode(enabled: boolean, petId?: string | null): Promise<void> {
  const target = petById(petId) ?? activePet()
  if (enabled && !target) return

  if (config.desktopMode === enabled) {
    if (enabled && target) {
      desktopPetId = target.id
      config.activePetId = target.id
      desktopHiddenByUser = false
      const win = await ensureDesktopWindow()
      if (win) {
        win.showInactive()
        ensureDesktopVisible(win)
        startDesktopWatchdog()
        win.webContents.send('state:init', {
          config: petView(target),
          models,
          version: app.getVersion(),
          theme: config.theme,
          performanceMode: config.performanceMode
        } satisfies InitState)
        win.webContents.send('pet:scale', desktopScaleState())
        win.webContents.send('pet:desktop-state', desktopState(true))
        loadPetModel(target)
      }
      await saveConfig(config)
      refreshTray()
    }
    return
  }

  config.desktopMode = enabled
  if (enabled && target) {
    desktopPetId = target.id
    config.activePetId = target.id
  }
  await saveConfig(config)
  refreshTray()

  if (enabled && target) {
    desktopHiddenByUser = false
    for (const pet of petRuntimes.values()) {
      pet.config.visible = pet.window.isVisible()
      clearAutoPlayTimer(pet.id)
      pet.window.webContents.send('pet:unload')
      desktopUnloadedPets.add(pet.id)
      pet.window.hide()
    }
    const win = await ensureDesktopWindow()
    if (!win) {
      config.desktopMode = false
      await saveConfig(config)
      refreshTray()
      for (const pet of petRuntimes.values()) {
        if (pet.config.visible) {
          pet.window.show()
          loadPetModel(pet)
          desktopUnloadedPets.delete(pet.id)
        }
      }
      return
    }
    const display = screen.getPrimaryDisplay()
    try {
      win.setBounds(display.bounds)
    } catch {
      // 保持原窗口大小
    }
    attachDesktopOwner(win)
    win.showInactive()
    ensureDesktopVisible(win)
    win.webContents.send('state:init', {
      config: petView(target),
      models,
      version: app.getVersion(),
      theme: config.theme,
      performanceMode: config.performanceMode
    } satisfies InitState)
    win.webContents.send('pet:scale', desktopScaleState())
    win.webContents.send('pet:desktop-state', desktopState(true))
    loadPetModel(target)
    startDesktopWatchdog()
    broadcast('pet:desktop-state', desktopState(true))
    scheduleAutoPlay(target.id)
  } else {
    stopDesktopWatchdog()
    destroyDesktopInputWindow()
    const closingDesktop = desktopWindow
    desktopWindow = null
    desktopPetId = null
    if (closingDesktop && !closingDesktop.isDestroyed()) {
      closingDesktop.webContents.send('pet:desktop-state', desktopState(false))
      closingDesktop.destroy()
    }
    for (const pet of petRuntimes.values()) {
      pet.window.webContents.send('pet:desktop-state', desktopState(false))
      if (pet.config.visible) {
        pet.window.show()
        loadPetModel(pet)
        desktopUnloadedPets.delete(pet.id)
      }
    }
    const active = activePet()
    if (active && active.config.visible) active.window.focus()
    broadcast('pet:desktop-state', desktopState(false))
    scheduleAllAutoPlay()
  }
  console.log('[desktop] mode', enabled)
}

function modelInfoFor(modelId: string | null): ModelInfo | null {
  if (!modelId) return null
  return models.find((model) => model.id === modelId) ?? null
}

function loadPetModel(pet: PetRuntime): void {
  const info = modelInfoFor(pet.config.modelId)
  if (info) sendToPet(pet.id, 'pet:load', info)
  else sendToPet(pet.id, 'pet:unload')
}

function intersectsDisplay(bounds: WindowBounds): boolean {
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea
    const overlapX = Math.max(
      0,
      Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x)
    )
    const overlapY = Math.max(
      0,
      Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y)
    )
    return overlapX > 80 && overlapY > 80
  })
}

function pickInitialBounds(pet: PetConfig): WindowBounds {
  const size = scaledWindowSize(pet.scale)
  const saved = pet.bounds
  if (saved && intersectsDisplay({ x: saved.x, y: saved.y, ...size })) {
    return clampBoundsToDisplay({ x: saved.x, y: saved.y, ...size })
  }
  const area = screen.getPrimaryDisplay().workArea
  const index = config.pets.findIndex((item) => item.id === pet.id)
  const offset = Math.max(0, index) * 28
  return clampBoundsToDisplay({
    x: area.x + area.width - size.width - 24 - offset,
    y: area.y + area.height - size.height - 24 + offset,
    ...size
  })
}

function schedulePetBoundsSave(petId: string): void {
  if (dragging) return
  const existing = boundsTimers.get(petId)
  if (existing) clearTimeout(existing)
  const timer = setTimeout(() => {
    boundsTimers.delete(petId)
    const pet = petById(petId)
    if (!pet || pet.window.isDestroyed()) return
    pet.config.bounds = pet.window.getBounds()
    scheduleSave(200)
  }, 400)
  boundsTimers.set(petId, timer)
}

async function runSmokeDrag(win: BrowserWindow): Promise<void> {
  if (!mainWindow) return
  const tracePath = join(app.getPath('temp'), 'uttu-drag-trace.jsonl')
  try {
    await fs.writeFile(tracePath, '')
  } catch {
    // ignore
  }
  const trace = appendDragTrace
  const before = mainWindow.getBounds()
  const start = {
    x: before.x + Math.round(before.width / 2),
    y: before.y + Math.round(before.height / 2)
  }
  testCursorPoint = start
  const clientX = Math.round(before.width / 2)
  const clientY = Math.round(before.height / 2)
  let stateBefore: unknown = null
  try {
    stateBefore = await win.webContents.executeJavaScript(
      'window.__petState ? window.__petState() : null'
    )
  } catch (error) {
    await trace({ event: 'state-error-before', error: String(error) })
  }
  await trace({ event: 'before', bounds: before, state: stateBefore })
  win.webContents.sendInputEvent({
    type: 'mouseDown',
    x: clientX,
    y: clientY,
    button: 'left',
    clickCount: 1
  })
  for (let i = 1; i <= 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50))
    testCursorPoint = { x: start.x + i * 10, y: start.y + i * 5 }
    win.webContents.sendInputEvent({
      type: 'mouseMove',
      x: clientX + i * 4,
      y: clientY + i * 2,
      button: 'left'
    })
    await trace({ event: 'step', i, cursor: testCursorPoint, bounds: mainWindow?.getBounds() })
  }
  await new Promise((resolve) => setTimeout(resolve, 200))
  win.webContents.sendInputEvent({
    type: 'mouseUp',
    x: clientX + 80,
    y: clientY + 40,
    button: 'left',
    clickCount: 1
  })
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const after = mainWindow?.getBounds()
  let stateAfter: unknown = null
  try {
    stateAfter = await win.webContents.executeJavaScript(
      'window.__petState ? window.__petState() : null'
    )
  } catch (error) {
    await trace({ event: 'state-error-after', error: String(error) })
  }
  await trace({ event: 'after', bounds: after, state: stateAfter })
  testCursorPoint = null
}

function setupSmokeCapture(win: BrowserWindow, petId: string): void {
  if (!smokeCapturePath) return
  win.webContents.once('did-finish-load', () => {
    win.setAlwaysOnTop(true)
    win.show()
    win.moveTop()
    win.focus()
    const wait = Number(process.env.PET_SMOKE_WAIT ?? 20000)
    const smokeScale = Number(process.env.PET_SMOKE_SCALE)
    if (process.env.PET_SMOKE_DRAG === '1') {
      setTimeout(() => {
        void runSmokeDrag(win)
      }, Math.max(2000, Math.floor(wait / 4)))
    }
    if (Number.isFinite(smokeScale) && smokeScale > 0) {
      setTimeout(() => {
        void applyScale(petId, smokeScale)
      }, Math.max(1000, Math.floor(wait / 2)))
    }
    setTimeout(async () => {
      try {
        console.log(`[smoke] title=${win.getTitle()}`)
        if (smokeDump) {
          const dump = await win.webContents.executeJavaScript(
            'window.__petDump ? window.__petDump() : null'
          )
          const dumpPath =
            process.env.PET_SMOKE_DUMP_PATH ?? join(app.getPath('temp'), 'uttu-drawables.json')
          await fs.writeFile(dumpPath, JSON.stringify(dump, null, 2))
          console.log(
            `[smoke] dump ${dumpPath} rows=${Array.isArray(dump) ? dump.length : 'null'}`
          )
        }
        const image = await win.webContents.capturePage()
        await fs.writeFile(smokeCapturePath, image.toPNG())
        console.log(`[smoke] captured ${smokeCapturePath}`)
      } catch (error) {
        console.error('[smoke] capture failed', error)
      }
      app.quit()
    }, wait)
  })
}

function bindWindowDiagnostics(win: BrowserWindow): void {
  win.webContents.on('console-message', (_event, ...args: any[]) => {
    const details = args[0]
    if (details && typeof details === 'object') {
      console.log(
        `[renderer:${details.level}] ${details.message} (${details.sourceId}:${details.lineNumber})`
      )
      return
    }
    const [level, message, line, sourceId] = args
    console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('[pet] renderer gone', details)
  })
}

async function loadRenderer(
  win: BrowserWindow,
  query: Record<string, string> = {}
): Promise<void> {
  if (process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL)
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
    await win.loadURL(url.toString())
    return
  }
  if (Object.keys(query).length) {
    await win.loadFile(join(__dirname, '../renderer/index.html'), { query })
  } else {
    await win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

async function createPetWindow(petConfig: PetConfig): Promise<PetRuntime | null> {
  if (petRuntimes.has(petConfig.id)) return petRuntimes.get(petConfig.id) ?? null
  const bounds = pickInitialBounds(petConfig)
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: petConfig.alwaysOnTop,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: 'Casepet',
    icon: appIconPath(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: true
    }
  })

  const pet: PetRuntime = { id: petConfig.id, config: petConfig, window: win }
  petRuntimes.set(pet.id, pet)
  if (!mainWindow) mainWindow = win
  win.setMenu(null)
  win.setAlwaysOnTop(petConfig.alwaysOnTop, 'floating')
  bindWindowDiagnostics(win)

  win.on('focus', () => {
    setActivePet(pet)
    mainWindow = win
  })
  win.on('moved', () => schedulePetBoundsSave(pet.id))
  win.on('resize', () => {
    schedulePetBoundsSave(pet.id)
  })
  win.on('closed', () => {
    petRuntimes.delete(pet.id)
    desktopUnloadedPets.delete(pet.id)
    config.pets = config.pets.filter((item) => item.id !== pet.id)
    clearAutoPlayTimer(pet.id)
    if (config.activePetId === pet.id) {
      config.activePetId = config.pets[0]?.id ?? null
    }
    if (!config.pets.length) {
      if (!quitting) app.quit()
      return
    }
    syncMainWindow()
    scheduleSave(50)
    refreshTray()
  })
  win.once('ready-to-show', () => {
    if (!config.desktopMode && petConfig.visible) win.show()
  })

  const query: Record<string, string> = { pet: pet.id }
  if (smoke) {
    query.smoke = '1'
    if (smokeDump) query.dump = '1'
    if (pet.id === config.pets[0]?.id) setupSmokeCapture(win, pet.id)
  }
  try {
    await loadRenderer(win, query)
  } catch (error) {
    console.error('[pet] 窗口加载失败', error)
    petRuntimes.delete(pet.id)
    win.destroy()
    return null
  }
  return pet
}

async function recreatePetWindow(pet: PetRuntime): Promise<void> {
  const old = pet.window
  if (!old.isDestroyed()) old.destroy()
  petRuntimes.delete(pet.id)
  await createPetWindow(pet.config)
}

async function onRendererReady(
  petId: string,
  sender: Electron.WebContents
): Promise<void> {
  if (optionsWindow && !optionsWindow.isDestroyed() && sender === optionsWindow.webContents) {
    const target = petById(optionsPetId) ?? focusedPet()
    if (!target) return
    sender.send('state:init', {
      config: petView(target),
      models,
      version: app.getVersion(),
      theme: config.theme,
      performanceMode: config.performanceMode
    } satisfies InitState)
    return
  }

  const pet = petById(petId) ?? activePet()
  if (!pet) return
  sender.send('state:init', {
    config: petView(pet),
    models,
    version: app.getVersion(),
    theme: config.theme,
    performanceMode: config.performanceMode
  } satisfies InitState)

  if (desktopWindow && !desktopWindow.isDestroyed() && sender === desktopWindow.webContents) {
    sender.send('pet:scale', desktopScaleState())
    sender.send('pet:desktop-state', desktopState())
  }

  const info =
    modelInfoFor(pet.config.modelId) ?? modelInfoFor(DEFAULT_MODEL_ID) ?? models[0] ?? null
  if (info) {
    if (pet.config.modelId !== info.id) {
      pet.config.modelId = info.id
      scheduleSave(50)
      refreshTray()
    }
    if (config.desktopMode && desktopPetId === pet.id) {
      sender.send('pet:load', info)
    } else if (pet.window.webContents === sender) {
      sender.send('pet:load', info)
    }
    return
  }

  if (emptyModelPromptShown) return
  emptyModelPromptShown = true
  // 不再自动下载任何第三方模型，只提示用户自行导入
  openImporter(
    undefined,
    undefined,
    pet.id,
    '还没有可用的模型，请先导入一个 Live2D 或 Spine 模型'
  )
}

async function createPet(): Promise<void> {
  if (config.desktopMode || petRuntimes.size >= MAX_PETS) return
  const base = activePet()
  const baseBounds = base?.window.getBounds()
  const area = screen.getPrimaryDisplay().workArea
  const size = scaledWindowSize(1)
  const bounds = clampBoundsToDisplay({
    x: (baseBounds?.x ?? area.x + area.width - size.width - 24) + 28,
    y: (baseBounds?.y ?? area.y + area.height - size.height - 24) + 28,
    ...size
  })
  const petConfig = createPetConfig({
    id: `pet-${randomUUID()}`,
    modelId: base?.config.modelId ?? models[0]?.id ?? null,
    scale: 1,
    speed: 1,
    alwaysOnTop: base?.config.alwaysOnTop ?? true,
    bounds,
    visible: true
  })
  config.pets.push(petConfig)
  const pet = await createPetWindow(petConfig)
  if (!pet) {
    config.pets = config.pets.filter((item) => item.id !== petConfig.id)
    return
  }
  config.activePetId = pet.id
  mainWindow = pet.window
  await saveConfig(config)
  pet.window.show()
  pet.window.focus()
  refreshTray()
}

async function closePet(petId?: string | null): Promise<void> {
  if (config.desktopMode || config.pets.length <= 1) return
  const pet = petById(petId) ?? activePet()
  if (!pet) return
  pet.window.close()
}

async function deleteModel(id: string): Promise<DeleteModelResult> {
  if (importBusy) {
    return { ok: false, models, error: '导入进行中，暂时不能删除' }
  }
  if (!models.some((model) => model.id === id)) {
    return { ok: false, models, error: '模型不存在' }
  }
  const root = resolve(modelsDir())
  const target = resolve(root, id)
  if (target !== root && !target.startsWith(root + sep)) {
    return { ok: false, models, error: '模型路径非法' }
  }
  try {
    await fs.rm(target, { recursive: true, force: true })
    models = await listModels()
    const nextId = models[0]?.id ?? null
    const affected: PetRuntime[] = []
    for (const pet of petRuntimes.values()) {
      if (pet.config.modelId === id) {
        pet.config.modelId = nextId
        affected.push(pet)
      }
    }
    await saveConfig(config)
    refreshTray()
    broadcast('models:updated', models)
    for (const pet of affected) {
      const info = modelInfoFor(pet.config.modelId)
      if (info) sendToPet(pet.id, 'pet:load', info)
      else sendToPet(pet.id, 'pet:unload')
    }
    return { ok: true, deletedId: id, models }
  } catch (error) {
    return { ok: false, models, error: `删除失败：${errorText(error)}` }
  }
}

function modelDirectory(id: string): string | null {
  const root = resolve(modelsDir())
  const target = resolve(root, id)
  if (target === root || !target.startsWith(root + sep)) return null
  return target
}

async function deleteModels(ids: string[]): Promise<BatchDeleteResult> {
  if (importBusy) {
    return { ok: false, models, error: '导入进行中，暂时不能删除' }
  }
  const wanted = [...new Set(ids)].filter((id) => models.some((model) => model.id === id))
  if (!wanted.length) {
    return { ok: false, models, error: '请选择要删除的模型' }
  }
  const deletedIds: string[] = []
  const failures: string[] = []
  for (const id of wanted) {
    const target = modelDirectory(id)
    if (!target) {
      failures.push(`${id}: 模型路径非法`)
      continue
    }
    try {
      await fs.rm(target, { recursive: true, force: true })
      deletedIds.push(id)
    } catch (error) {
      failures.push(`${id}: ${errorText(error)}`)
    }
  }
  if (!deletedIds.length) {
    return { ok: false, models, error: `删除失败：${failures[0] ?? '未知错误'}` }
  }
  models = await listModels()
  const nextId = models[0]?.id ?? null
  const affected: PetRuntime[] = []
  for (const pet of petRuntimes.values()) {
    if (pet.config.modelId && deletedIds.includes(pet.config.modelId)) {
      pet.config.modelId = nextId
      affected.push(pet)
    }
  }
  await saveConfig(config)
  refreshTray()
  broadcast('models:updated', models)
  for (const pet of affected) {
    const info = modelInfoFor(pet.config.modelId)
    if (info) sendToPet(pet.id, 'pet:load', info)
    else sendToPet(pet.id, 'pet:unload')
  }
  return {
    ok: true,
    deletedIds,
    models,
    error: failures.length ? `部分模型删除失败：${failures[0]}` : undefined
  }
}

function safeExportName(name: string, fallback: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  return cleaned || fallback
}

async function exportModels(
  ids: string[],
  parent: BrowserWindow | null
): Promise<BatchExportResult> {
  if (importBusy) {
    return { ok: false, exported: 0, failed: [], error: '导入进行中，暂时不能导出' }
  }
  const targets = [...new Set(ids)]
    .map((id) => models.find((model) => model.id === id))
    .filter((model): model is ModelInfo => Boolean(model))
  if (!targets.length) {
    return { ok: false, exported: 0, failed: [], error: '请选择要导出的模型' }
  }
  const options: Electron.OpenDialogOptions = {
    title: '选择导出目录',
    properties: ['openDirectory', 'createDirectory']
  }
  const picked =
    parent && !parent.isDestroyed()
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
  if (picked.canceled || !picked.filePaths[0]) {
    return { ok: false, canceled: true, exported: 0, failed: [] }
  }
  const root = resolve(modelsDir())
  const destRoot = resolve(picked.filePaths[0])
  if (destRoot === root || destRoot.startsWith(root + sep)) {
    return { ok: false, exported: 0, failed: [], error: '导出目录不能位于模型库内' }
  }
  const failed: BatchExportResult['failed'] = []
  let exported = 0
  for (const info of targets) {
    const source = modelDirectory(info.id)
    if (!source) {
      failed.push({ id: info.id, name: info.name, error: '模型路径非法' })
      continue
    }
    let folder = safeExportName(info.name, info.id)
    let dest = join(destRoot, folder)
    if (existsSync(dest)) {
      folder = `${folder}-${info.id}`
      dest = join(destRoot, folder)
      let suffix = 2
      while (existsSync(dest)) {
        dest = join(destRoot, `${folder}-${suffix}`)
        suffix += 1
      }
    }
    try {
      await fs.cp(source, dest, { recursive: true })
      exported += 1
    } catch (error) {
      failed.push({ id: info.id, name: info.name, error: errorText(error) })
    }
  }
  return { ok: true, exported, failed, targetDir: destRoot }
}

function registerIpc(): void {
  ipcMain.on('renderer:ready', (event, petId: unknown) => {
    void onRendererReady(typeof petId === 'string' ? petId : '', event.sender)
  })

  ipcMain.handle(
    'model:import',
    async (event, petId: unknown, input: unknown): Promise<ImportResult> => {
      const target = petById(typeof petId === 'string' ? petId : null) ?? focusedPet()
      if (!target) return { ok: false, error: '桌宠未就绪' }
      if (typeof input !== 'string' || !input.trim()) {
        return { ok: false, error: '请输入模型 ID 或资源链接' }
      }
      try {
        const info = await runImport(() => importRemoteModel(input, sendProgress))
        target.config.modelId = info.id
        await saveConfig(config)
        models = await listModels()
        refreshTray()
        broadcast('models:updated', models)
        sendToPet(target.id, 'pet:load', info)
        return { ok: true, meta: info }
      } catch (error) {
        return { ok: false, error: errorText(error) }
      }
    }
  )

  const parentWindowFor = (sender: Electron.WebContents): BrowserWindow | null =>
    BrowserWindow.fromWebContents(sender) ?? activePet()?.window ?? null

  ipcMain.handle('model:import-local', async (event, petId: unknown): Promise<ImportResult> => {
    const parent = parentWindowFor(event.sender)
    const target = petById(typeof petId === 'string' ? petId : null) ?? focusedPet()
    if (!parent || !target) return { ok: false, error: '窗口未就绪' }
    const picked = await dialog.showOpenDialog(parent, {
      title: '选择 Live2D / Spine 模型',
      properties: ['openFile'],
      filters: [
        {
          name: '模型（.model3.json / .skel / .atlas / .zip / .r1999）',
          extensions: ['json', 'skel', 'atlas', 'zip', 'r1999']
        }
      ]
    })
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true }
    return runLocalImport(target.id, picked.filePaths[0])
  })

  ipcMain.handle('model:import-folder', async (event, petId: unknown): Promise<ImportResult> => {
    const parent = parentWindowFor(event.sender)
    const target = petById(typeof petId === 'string' ? petId : null) ?? focusedPet()
    if (!parent || !target) return { ok: false, error: '窗口未就绪' }
    const picked = await dialog.showOpenDialog(parent, {
      title: '选择模型文件夹（Live2D / Spine）',
      properties: ['openDirectory']
    })
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true }
    return runLocalImport(target.id, picked.filePaths[0])
  })

  ipcMain.handle(
    'model:import-batch-folder',
    async (event, petId: unknown): Promise<BatchImportResult> => {
      const parent = parentWindowFor(event.sender)
      if (!parent) return { ok: false, imported: [], failed: [], error: '窗口未就绪' }
      const picked = await dialog.showOpenDialog(parent, {
        title: '选择模型根文件夹（自动扫描其中所有模型）',
        properties: ['openDirectory']
      })
      if (picked.canceled || !picked.filePaths[0]) {
        return { ok: false, canceled: true, imported: [], failed: [] }
      }
      const target = petById(typeof petId === 'string' ? petId : null) ?? focusedPet()
      if (!target) return { ok: false, imported: [], failed: [], error: '桌宠未就绪' }
      return runBatchImport(target.id, () =>
        importLocalBatchFolder(picked.filePaths[0], sendProgress)
      )
    }
  )

  ipcMain.handle(
    'model:import-batch-files',
    async (event, petId: unknown): Promise<BatchImportResult> => {
      const parent = parentWindowFor(event.sender)
      if (!parent) return { ok: false, imported: [], failed: [], error: '窗口未就绪' }
      const picked = await dialog.showOpenDialog(parent, {
        title: '批量选择模型文件',
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: '模型（.model3.json / .skel / .atlas / .zip / .r1999）',
            extensions: ['json', 'skel', 'atlas', 'zip', 'r1999']
          }
        ]
      })
      if (picked.canceled || !picked.filePaths.length) {
        return { ok: false, canceled: true, imported: [], failed: [] }
      }
      const target = petById(typeof petId === 'string' ? petId : null) ?? focusedPet()
      if (!target) return { ok: false, imported: [], failed: [], error: '桌宠未就绪' }
      return runBatchImport(target.id, () =>
        importLocalBatchFiles(picked.filePaths, sendProgress)
      )
    }
  )

  ipcMain.handle(
    'model:rename',
    async (_event, id: unknown, value: unknown): Promise<RenameResult> => {
      if (typeof id !== 'string' || !models.some((model) => model.id === id)) {
        return { ok: false, error: '模型不存在' }
      }
      const name = typeof value === 'string' ? value.trim() : ''
      if (!name) return { ok: false, error: '名称不能为空' }
      if (name.length > 40) return { ok: false, error: '名称不能超过 40 个字符' }
      if (/[\u0000-\u001f]/.test(name)) return { ok: false, error: '名称包含非法字符' }
      const metaPath = join(modelsDir(), id, 'meta.json')
      try {
        const meta = JSON.parse(await fs.readFile(metaPath, 'utf8')) as Record<string, unknown>
        meta.name = name
        const tmp = `${metaPath}.tmp`
        await fs.writeFile(tmp, JSON.stringify(meta, null, 2), 'utf8')
        await fs.rename(tmp, metaPath)
        models = await listModels()
        refreshTray()
        broadcast('models:updated', models)
        const updated = models.find((model) => model.id === id)
        return updated ? { ok: true, info: updated } : { ok: false, error: '读取模型信息失败' }
      } catch (error) {
        return { ok: false, error: `重命名失败：${errorText(error)}` }
      }
    }
  )

  ipcMain.handle('model:delete', async (_event, id: unknown): Promise<DeleteModelResult> => {
    if (typeof id !== 'string') return { ok: false, models, error: '模型不存在' }
    return deleteModel(id)
  })

  ipcMain.handle(
    'model:delete-many',
    async (_event, ids: unknown): Promise<BatchDeleteResult> => {
      if (!Array.isArray(ids)) return { ok: false, models, error: '请选择要删除的模型' }
      return deleteModels(ids.filter((id): id is string => typeof id === 'string'))
    }
  )

  ipcMain.handle(
    'model:export-many',
    async (event, ids: unknown): Promise<BatchExportResult> => {
      if (!Array.isArray(ids)) {
        return { ok: false, exported: 0, failed: [], error: '请选择要导出的模型' }
      }
      return exportModels(
        ids.filter((id): id is string => typeof id === 'string'),
        parentWindowFor(event.sender)
      )
    }
  )

  ipcMain.handle('wallpaper:list', async (): Promise<WallpaperInfo[]> => wallpaperList())

  ipcMain.handle('wallpaper:registry', async () => wallpaperRegistry())

  ipcMain.handle('wallpaper:reload', async (): Promise<WallpaperLibrarySnapshot> => {
    return reloadWallpaperSnapshot()
  })

  ipcMain.handle(
    'wallpaper:apply',
    async (_event, id: unknown): Promise<WallpaperApplyResult> => {
      if (typeof id !== 'string') return { ok: false, error: '壁纸不存在' }
      return applyWallpaperById(id)
    }
  )

  ipcMain.handle('wallpaper:open-gallery', async (): Promise<void> => {
    await shell.openExternal(WALLPAPER_GALLERY_URL)
  })

  ipcMain.handle('dynamic-wallpaper:get-state', async () => getDynamicWallpaperState())
  ipcMain.handle('dynamic-wallpaper:save-config', async (_event, value: unknown) => {
    return saveDynamicWallpaperConfig(value)
  })
  ipcMain.handle('dynamic-wallpaper:apply', async () => applyDynamicWallpaper())
  ipcMain.handle('dynamic-wallpaper:stop', async () => stopDynamicWallpaper())
  ipcMain.handle('dynamic-wallpaper:restore-static', async () => restoreStaticWallpaper())
  ipcMain.handle('dynamic-wallpaper:preview', async () => openDynamicWallpaperPreview())
  ipcMain.handle('dynamic-wallpaper:open-export', async () =>
    openDynamicWallpaperExportFolder()
  )

  ipcMain.handle(
    'settings:set-performance-mode',
    async (_event, mode: unknown): Promise<PerformanceMode> => applyPerformanceMode(mode)
  )

  ipcMain.handle('settings:get-auto-launch', async (): Promise<boolean> => autoLaunchEnabled())

  ipcMain.handle(
    'settings:set-auto-launch',
    async (_event, enabled: unknown): Promise<boolean> => setAutoLaunch(enabled === true)
  )

  ipcMain.handle(
    'settings:set-scale',
    async (_event, petId: unknown, scale: unknown): Promise<void> => {
      const id = typeof petId === 'string' ? petId : null
      if (config.desktopMode && desktopPetId === id) {
        await applyDesktopScale(typeof scale === 'number' ? scale : config.desktopScale)
        return
      }
      if (!id) return
      await applyScale(id, typeof scale === 'number' ? scale : 1)
    }
  )

  ipcMain.handle('settings:set-desktop-scale', async (_event, scale: unknown): Promise<void> => {
    await applyDesktopScale(typeof scale === 'number' ? scale : config.desktopScale)
  })

  ipcMain.handle(
    'settings:set-desktop-offset',
    async (_event, x: unknown, y: unknown): Promise<void> => {
      await applyDesktopOffset(Number(x), Number(y))
    }
  )

  ipcMain.handle(
    'settings:set-speed',
    async (_event, petId: unknown, value: unknown): Promise<void> => {
      const pet = petById(typeof petId === 'string' ? petId : null)
      if (!pet) return
      pet.config.speed = normalizeSpeed(value)
      await saveConfig(config)
      sendToPet(pet.id, 'pet:speed', pet.config.speed)
    }
  )

  ipcMain.handle(
    'settings:reset-display',
    async (_event, petId: unknown): Promise<DisplayResetResult> => {
      return resetDisplaySettings(typeof petId === 'string' ? petId : activePet()?.id ?? '')
    }
  )

  ipcMain.handle('app:refresh', async (_event, petId: unknown): Promise<void> => {
    await refreshPet(typeof petId === 'string' ? petId : activePet()?.id)
  })

  ipcMain.handle('theme:set', async (_event, patch: unknown): Promise<ThemeConfig> => {
    return applyTheme(patch && typeof patch === 'object' ? (patch as ThemePatch) : {})
  })

  ipcMain.handle('theme:reset', async (): Promise<ThemeConfig> => resetTheme())

  ipcMain.handle(
    'settings:set-visible',
    async (_event, petId: unknown, visible: unknown): Promise<void> => {
      const id = typeof petId === 'string' ? petId : activePet()?.id
      if (!id) return
      if (visible) showPet(id)
      else hidePet(id)
    }
  )

  ipcMain.handle(
    'settings:set-autoplay',
    async (_event, petId: unknown, value: unknown): Promise<void> => {
      const pet = petById(typeof petId === 'string' ? petId : null)
      if (!pet) return
      pet.config.autoPlay = normalizeAutoPlay(value)
      await saveConfig(config)
      sendToPet(pet.id, 'pet:autoplay-state', pet.config.autoPlay)
      scheduleAutoPlay(pet.id)
    }
  )

  ipcMain.handle('models:list', async (): Promise<ModelInfo[]> => models)

  ipcMain.handle(
    'model:select',
    async (_event, petId: unknown, id: unknown): Promise<void> => {
      if (typeof id === 'string') {
        await switchModel(typeof petId === 'string' ? petId : activePet()?.id, id)
      }
    }
  )

  ipcMain.handle(
    'settings:set-desktop-mode',
    async (_event, petId: unknown, enabled: unknown): Promise<void> => {
      await setDesktopMode(Boolean(enabled), typeof petId === 'string' ? petId : null)
    }
  )

  ipcMain.on('desktop:region', (event, payload: unknown) => {
    if (!desktopWindow || desktopWindow.isDestroyed()) return
    if (event.sender !== desktopWindow.webContents) return
    const source = (payload && typeof payload === 'object' ? payload : {}) as {
      rects?: unknown
      interactive?: unknown
    }
    const rects = sanitizeRects(source.rects)
    const display = screen.getDisplayMatching(desktopWindow.getBounds())
    desktopUiInteractive = source.interactive === true
    if (desktopUiInteractive) {
      desktopWindow.setIgnoreMouseEvents(false)
      applyWindowRegion(desktopWindow, { rects, scaleFactor: display.scaleFactor })
      hideDesktopInputWindow()
    } else {
      desktopWindow.setIgnoreMouseEvents(true)
      clearWindowRegion(desktopWindow)
      updateDesktopInputWindow(rects[0] ?? null)
    }
  })

  ipcMain.on('desktop:input', (event, button: unknown) => {
    if (!desktopInputWindow || event.sender !== desktopInputWindow.webContents) return
    if (!desktopWindow || desktopWindow.isDestroyed()) return
    if (button === 'left') {
      desktopWindow.webContents.send('pet:desktop-input', 'left')
    } else if (button === 'right') {
      void openOptions(desktopPetId)
    }
  })

  ipcMain.on('ui:request-options', (_event, petId: unknown) => {
    void openOptions(typeof petId === 'string' ? petId : null)
  })

  ipcMain.on('ui:options-closed', () => {
    if (optionsWindow && !optionsWindow.isDestroyed()) optionsWindow.hide()
  })

  ipcMain.handle('shell:open-models', async (): Promise<void> => {
    await fs.mkdir(modelsDir(), { recursive: true })
    await shell.openPath(modelsDir())
  })

  ipcMain.on('window:drag-start', (event, petId: unknown) => {
    const id = typeof petId === 'string' ? petId : activePet()?.id
    if (!id) return
    const pet = petById(id)
    if (!pet || pet.window.isDestroyed()) return
    if (desktopWindow && event.sender === desktopWindow.webContents) return
    if (dragMoveTimer) {
      clearTimeout(dragMoveTimer)
      dragMoveTimer = null
    }
    const bounds = pet.window.getBounds()
    const point = currentCursorPoint()
    dragState = {
      petId: id,
      startX: point.x,
      startY: point.y,
      winX: bounds.x,
      winY: bounds.y,
      winW: bounds.width,
      winH: bounds.height
    }
    dragging = true
  })

  ipcMain.on('window:drag-move', (event) => {
    if (desktopWindow && event.sender === desktopWindow.webContents) return
    if (!dragState || dragMoveTimer) return
    const state = dragState
    const pet = petById(state.petId)
    if (!pet || pet.window.isDestroyed()) return
    dragMoveTimer = setTimeout(() => {
      dragMoveTimer = null
      const point = currentCursorPoint()
      pet.window.setBounds({
        x: Math.round(state.winX + point.x - state.startX),
        y: Math.round(state.winY + point.y - state.startY),
        width: state.winW,
        height: state.winH
      })
    }, 16)
  })

  ipcMain.on('window:drag-end', () => {
    if (dragMoveTimer) {
      clearTimeout(dragMoveTimer)
      dragMoveTimer = null
    }
    const petId = dragState?.petId
    dragState = null
    dragging = false
    if (petId) schedulePetBoundsSave(petId)
  })

  ipcMain.on('window:hide', (event, petId: unknown) => {
    if (optionsWindow && !optionsWindow.isDestroyed() && event.sender === optionsWindow.webContents) {
      optionsWindow.hide()
      return
    }
    if (desktopWindow && event.sender === desktopWindow.webContents) {
      desktopHiddenByUser = true
      desktopWindow.hide()
      hideDesktopInputWindow()
      return
    }
    const id = typeof petId === 'string' ? petId : activePet()?.id
    if (id) hidePet(id)
  })

  ipcMain.on('app:quit', () => app.quit())
}

interface BundledModelEntry {
  folder: string
  id: string
  name: string
  kind?: 'live2d' | 'spine'
  modelFile?: string
  atlasFile?: string
}

function bundledModelsDir(): string {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, 'default-models'), join(app.getAppPath(), 'resources', 'default-models')]
    : [join(app.getAppPath(), 'resources', 'default-models'), join(process.resourcesPath, 'default-models')]
  return candidates.find((dir) => existsSync(dir)) ?? candidates[0]
}

async function collectModelFiles(root: string, dir = root): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await collectModelFiles(root, full)))
    } else if (entry.isFile()) {
      files.push(full.slice(root.length + 1).split(sep).join('/'))
    }
  }
  return files
}

async function preinstallBundledModels(): Promise<void> {
  const sourceRoot = bundledModelsDir()
  let entries: BundledModelEntry[] = []
  try {
    const raw = JSON.parse(
      await fs.readFile(join(sourceRoot, 'manifest.json'), 'utf8')
    ) as { models?: BundledModelEntry[] }
    entries = Array.isArray(raw.models) ? raw.models : []
  } catch {
    return
  }
  if (!entries.length) return

  // 记录已处理过的预装模型，用户主动删除后不再强行装回
  const markerPath = join(app.getPath('userData'), 'bundled-models.json')
  const installed = new Set<string>()
  try {
    const raw = JSON.parse(await fs.readFile(markerPath, 'utf8')) as unknown
    if (Array.isArray(raw)) {
      for (const id of raw) if (typeof id === 'string') installed.add(id)
    }
  } catch {
    // 首次启动没有标记文件
  }
  let markerChanged = false

  for (const [index, entry] of entries.entries()) {
    if (!entry.folder || !entry.id || !entry.name) continue
    if (installed.has(entry.id)) continue
    const dest = join(modelsDir(), entry.id)
    if (existsSync(join(dest, 'meta.json'))) {
      installed.add(entry.id)
      markerChanged = true
      continue
    }
    const source = join(sourceRoot, entry.folder)
    if (!existsSync(source)) continue
    try {
      const files = await collectModelFiles(source)
      const model3 = files.find((file) => file.toLowerCase().endsWith('.model3.json'))
      const skel = files.find((file) => file.toLowerCase().endsWith('.skel'))
      const atlas = files.find((file) => file.toLowerCase().endsWith('.atlas'))
      const kind = entry.kind ?? (model3 ? 'live2d' : skel ? 'spine' : null)
      if (!kind) {
        console.warn(`[pet] 预装模型 ${entry.name} 缺少可识别的模型文件，已跳过`)
        continue
      }
      const modelFile = entry.modelFile ?? (kind === 'live2d' ? model3 : skel)
      const atlasFile = entry.atlasFile ?? (kind === 'spine' ? atlas : undefined)
      if (!modelFile || !existsSync(join(source, modelFile))) {
        console.warn(`[pet] 预装模型 ${entry.name} 的模型文件不存在，已跳过`)
        continue
      }
      await fs.rm(dest, { recursive: true, force: true })
      await fs.mkdir(modelsDir(), { recursive: true })
      await fs.cp(source, dest, { recursive: true })
      const meta = {
        id: entry.id,
        name: entry.name,
        modelFile,
        importedAt: Date.now() + (entries.length - index),
        source: 'local',
        kind,
        ...(atlasFile ? { atlasFile: existsSync(join(dest, atlasFile)) ? atlasFile : undefined } : {})
      }
      await fs.writeFile(join(dest, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8')
      installed.add(entry.id)
      markerChanged = true
    } catch (error) {
      console.error(`[pet] 预装模型 ${entry.name} 失败`, error)
    }
  }

  if (markerChanged) {
    await fs.writeFile(markerPath, JSON.stringify([...installed], null, 2), 'utf8')
  }
}

async function bootstrap(): Promise<void> {
  app.setAppUserModelId('com.uttu.desktoppet')
  await fs.mkdir(modelsDir(), { recursive: true })
  config = await loadConfig()
  await preinstallBundledModels()
  models = await listModels()

  registerModelProtocol()
  registerWallpaperProtocol()
  registerIpc()

  for (const petConfig of config.pets) {
    await createPetWindow(petConfig)
  }
  syncMainWindow()
  if (config.desktopMode && config.activePetId) {
    desktopPetId = config.activePetId
    await setDesktopMode(true, config.activePetId)
  }

  tray = new Tray(createTrayIcon())
  tray.setToolTip('Casepet')
  tray.setContextMenu(buildTrayMenu())
  tray.on('click', () => toggleWindow())
  refreshTray()
  scheduleAllAutoPlay()
  await saveConfig(config)
  // 上次处于启用状态时恢复内置壁纸宿主；失败只记录日志，不阻塞桌宠启动
  void resumeDynamicWallpaper()
}

const testUserData = process.env.PET_TEST_USER_DATA
app.setName('Casepet')
app.setPath('userData', testUserData ?? join(app.getPath('appData'), 'uttu-desktop-pet'))

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const pet = focusedPet()
    if (pet) {
      if (!pet.window.isVisible()) pet.window.show()
      pet.window.focus()
    }
  })

  app.on('before-quit', () => {
    quitting = true
    clearAllAutoPlayTimers()
    stopWallpaperLibraryWatch()
    void shutdownDynamicWallpaper()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.whenReady().then(() => {
    // userData/wallpapers 变化后自动重新扫描，并把新快照推给已打开的主题面板。
    startWallpaperLibraryWatch(() => {
      void reloadWallpaperSnapshot()
        .then((snapshot) => broadcast('wallpaper:library-changed', snapshot))
        .catch((error) => console.warn('[wallpaper] 推送壁纸库更新失败', error))
    })
    void bootstrap().catch((error) => {
      console.error('[pet] bootstrap failed', error)
    })
  })
}
