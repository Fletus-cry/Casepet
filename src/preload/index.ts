import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  DynamicWallpaperActionResult,
  DynamicWallpaperConfig,
  DynamicWallpaperState,
  WallpaperRegistry
} from '../shared/wallpapers'
import type {
  AutoPlayState,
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
  PetAPI,
  Rect,
  RenameResult,
  ScaleState,
  ThemeConfig,
  ThemePatch,
  WallpaperApplyResult,
  WallpaperInfo,
  WallpaperLibrarySnapshot
} from '../shared/types'

function subscribe<T>(channel: string, callback: (data: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, data: T): void => callback(data)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const petId = new URLSearchParams(location.search).get('pet') ?? ''

const api = {
  ready: (): void => ipcRenderer.send('renderer:ready', petId),
  onInit: (callback: (state: InitState) => void): (() => void) =>
    subscribe<InitState>('state:init', callback),
  onLoadModel: (callback: (info: ModelInfo) => void): (() => void) =>
    subscribe<ModelInfo>('pet:load', callback),
  onOpenImporter: (callback: (payload?: OpenImporterPayload) => void): (() => void) =>
    subscribe<OpenImporterPayload | undefined>('ui:open-importer', callback),
  onImportProgress: (callback: (progress: ImportProgress) => void): (() => void) =>
    subscribe<ImportProgress>('import:progress', callback),
  onScale: (callback: (state: ScaleState) => void): (() => void) =>
    subscribe<ScaleState>('pet:scale', callback),
  onDesktopState: (callback: (state: DesktopState) => void): (() => void) =>
    subscribe<DesktopState>('pet:desktop-state', callback),
  onOpenOptions: (callback: () => void): (() => void) =>
    subscribe<undefined>('ui:open-options', () => callback()),
  onOpenTheme: (callback: () => void): (() => void) =>
    subscribe<undefined>('ui:open-theme', () => callback()),
  onThemeUpdated: (callback: (theme: ThemeConfig) => void): (() => void) =>
    subscribe<ThemeConfig>('theme:updated', callback),
  onPerformanceMode: (callback: (mode: PerformanceMode) => void): (() => void) =>
    subscribe<PerformanceMode>('performance:updated', callback),
  onAutoPlay: (callback: () => void): (() => void) =>
    subscribe<undefined>('pet:autoplay-trigger', () => callback()),
  onAutoPlayState: (callback: (state: AutoPlayState) => void): (() => void) =>
    subscribe<AutoPlayState>('pet:autoplay-state', callback),
  onSpeed: (callback: (speed: number) => void): (() => void) =>
    subscribe<number>('pet:speed', callback),
  onModelsUpdated: (callback: (models: ModelInfo[]) => void): (() => void) =>
    subscribe<ModelInfo[]>('models:updated', callback),
  onUnload: (callback: () => void): (() => void) =>
    subscribe<undefined>('pet:unload', () => callback()),
  importRemote: (input: string): Promise<ImportResult> =>
    ipcRenderer.invoke('model:import', petId, input) as Promise<ImportResult>,
  importLocalFile: (): Promise<ImportResult> =>
    ipcRenderer.invoke('model:import-local', petId) as Promise<ImportResult>,
  importLocalFolder: (): Promise<ImportResult> =>
    ipcRenderer.invoke('model:import-folder', petId) as Promise<ImportResult>,
  importLocalBatchFolder: (): Promise<BatchImportResult> =>
    ipcRenderer.invoke('model:import-batch-folder', petId) as Promise<BatchImportResult>,
  importLocalBatchFiles: (): Promise<BatchImportResult> =>
    ipcRenderer.invoke('model:import-batch-files', petId) as Promise<BatchImportResult>,
  listModels: (): Promise<ModelInfo[]> =>
    ipcRenderer.invoke('models:list') as Promise<ModelInfo[]>,
  renameModel: (id: string, name: string): Promise<RenameResult> =>
    ipcRenderer.invoke('model:rename', id, name) as Promise<RenameResult>,
  deleteModel: (id: string): Promise<DeleteModelResult> =>
    ipcRenderer.invoke('model:delete', id) as Promise<DeleteModelResult>,
  deleteModels: (ids: string[]): Promise<BatchDeleteResult> =>
    ipcRenderer.invoke('model:delete-many', ids) as Promise<BatchDeleteResult>,
  exportModels: (ids: string[]): Promise<BatchExportResult> =>
    ipcRenderer.invoke('model:export-many', ids) as Promise<BatchExportResult>,
  selectModel: (id: string): Promise<void> =>
    ipcRenderer.invoke('model:select', petId, id) as Promise<void>,
  listWallpapers: (): Promise<WallpaperInfo[]> =>
    ipcRenderer.invoke('wallpaper:list') as Promise<WallpaperInfo[]>,
  getWallpaperRegistry: (): Promise<WallpaperRegistry> =>
    ipcRenderer.invoke('wallpaper:registry') as Promise<WallpaperRegistry>,
  reloadWallpaperLibrary: (): Promise<WallpaperLibrarySnapshot> =>
    ipcRenderer.invoke('wallpaper:reload') as Promise<WallpaperLibrarySnapshot>,
  onWallpaperLibraryChanged: (
    callback: (snapshot: WallpaperLibrarySnapshot) => void
  ): (() => void) =>
    subscribe<WallpaperLibrarySnapshot>('wallpaper:library-changed', callback),
  applyWallpaper: (id: string): Promise<WallpaperApplyResult> =>
    ipcRenderer.invoke('wallpaper:apply', id) as Promise<WallpaperApplyResult>,
  openWallpaperGallery: (): Promise<void> =>
    ipcRenderer.invoke('wallpaper:open-gallery') as Promise<void>,
  getDynamicWallpaperState: (): Promise<DynamicWallpaperState> =>
    ipcRenderer.invoke('dynamic-wallpaper:get-state') as Promise<DynamicWallpaperState>,
  saveDynamicWallpaperConfig: (
    config: DynamicWallpaperConfig
  ): Promise<DynamicWallpaperState> =>
    ipcRenderer.invoke(
      'dynamic-wallpaper:save-config',
      config
    ) as Promise<DynamicWallpaperState>,
  applyDynamicWallpaper: (): Promise<DynamicWallpaperActionResult> =>
    ipcRenderer.invoke('dynamic-wallpaper:apply') as Promise<DynamicWallpaperActionResult>,
  stopDynamicWallpaper: (): Promise<DynamicWallpaperActionResult> =>
    ipcRenderer.invoke('dynamic-wallpaper:stop') as Promise<DynamicWallpaperActionResult>,
  restoreStaticWallpaper: (): Promise<DynamicWallpaperActionResult> =>
    ipcRenderer.invoke(
      'dynamic-wallpaper:restore-static'
    ) as Promise<DynamicWallpaperActionResult>,
  openDynamicWallpaperPreview: (): Promise<DynamicWallpaperActionResult> =>
    ipcRenderer.invoke('dynamic-wallpaper:preview') as Promise<DynamicWallpaperActionResult>,
  openDynamicWallpaperExportFolder: (): Promise<DynamicWallpaperActionResult> =>
    ipcRenderer.invoke('dynamic-wallpaper:open-export') as Promise<DynamicWallpaperActionResult>,
  setPerformanceMode: (mode: PerformanceMode): Promise<PerformanceMode> =>
    ipcRenderer.invoke('settings:set-performance-mode', mode) as Promise<PerformanceMode>,
  getAutoLaunch: (): Promise<boolean> =>
    ipcRenderer.invoke('settings:get-auto-launch') as Promise<boolean>,
  setAutoLaunch: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke('settings:set-auto-launch', enabled) as Promise<boolean>,
  setAutoPlay: (state: AutoPlayState): Promise<void> =>
    ipcRenderer.invoke('settings:set-autoplay', petId, state) as Promise<void>,
  setScale: (scale: number): Promise<void> =>
    ipcRenderer.invoke('settings:set-scale', petId, scale) as Promise<void>,
  setDesktopScale: (scale: number): Promise<void> =>
    ipcRenderer.invoke('settings:set-desktop-scale', scale) as Promise<void>,
  setDesktopOffset: (x: number, y: number): Promise<void> =>
    ipcRenderer.invoke('settings:set-desktop-offset', x, y) as Promise<void>,
  setSpeed: (speed: number): Promise<void> =>
    ipcRenderer.invoke('settings:set-speed', petId, speed) as Promise<void>,
  resetDisplay: (): Promise<DisplayResetResult> =>
    ipcRenderer.invoke('settings:reset-display', petId) as Promise<DisplayResetResult>,
  refresh: (): Promise<void> =>
    ipcRenderer.invoke('app:refresh', petId) as Promise<void>,
  setDesktopMode: (enabled: boolean): Promise<void> =>
    ipcRenderer.invoke('settings:set-desktop-mode', petId, enabled) as Promise<void>,
  setVisible: (visible: boolean): Promise<void> =>
    ipcRenderer.invoke('settings:set-visible', petId, visible) as Promise<void>,
  setDesktopRegion: (rects: Rect[], interactive = false): void =>
    ipcRenderer.send('desktop:region', { rects, interactive }),
  desktopInput: (button: 'left' | 'right'): void =>
    ipcRenderer.send('desktop:input', button),
  onDesktopInput: (callback: (button: 'left' | 'right') => void): (() => void) =>
    subscribe<'left' | 'right'>('pet:desktop-input', callback),
  requestOptions: (): void => ipcRenderer.send('ui:request-options', petId),
  notifyOptionsClosed: (): void => ipcRenderer.send('ui:options-closed', petId),
  setTheme: (patch: ThemePatch): Promise<ThemeConfig> =>
    ipcRenderer.invoke('theme:set', patch) as Promise<ThemeConfig>,
  resetTheme: (): Promise<ThemeConfig> =>
    ipcRenderer.invoke('theme:reset') as Promise<ThemeConfig>,
  dragStart: (x: number, y: number): void =>
    ipcRenderer.send('window:drag-start', petId, { x, y }),
  dragMove: (x: number, y: number): void =>
    ipcRenderer.send('window:drag-move', petId, { x, y }),
  dragEnd: (): void => ipcRenderer.send('window:drag-end', petId),
  hideWindow: (): void => ipcRenderer.send('window:hide', petId),
  openModelsDir: (): Promise<void> =>
    ipcRenderer.invoke('shell:open-models') as Promise<void>,
  quit: (): void => ipcRenderer.send('app:quit')
} satisfies PetAPI

contextBridge.exposeInMainWorld('petAPI', api)
