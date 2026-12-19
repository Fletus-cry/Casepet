import type {
  DynamicWallpaperActionResult,
  DynamicWallpaperConfig,
  DynamicWallpaperState,
  WallpaperRegistry
} from './wallpapers'

export type ModelKind = 'live2d' | 'spine' | 'image'

export type ModelVariant =
  | 'live2d'
  | 'chibi'
  | 'spine'
  | 'udimo'
  | 'illustration'
  | 'portrait'
  | 'skin-card'
  | 'avatar'
  | 'background'
  | 'signature'

export interface ModelMeta {
  id: string
  name: string
  modelFile: string
  importedAt: number
  source: 'remote' | 'local'
  sourceUrl?: string
  // 兼容旧 meta.json：缺省视为 live2d
  kind?: ModelKind
  // Spine 的 atlas 相对路径
  atlasFile?: string
  // Casepet-resourse 角色包信息（单个模型也保留）
  packId?: string
  packSlug?: string
  packName?: string
  skinId?: string
  skinName?: string
  variant?: ModelVariant
  // 模型菜单缩略图（相对模型目录）
  thumbnailFile?: string
}

export interface ModelInfo extends ModelMeta {
  url: string
  atlasUrl?: string
  thumbnailUrl?: string
}

export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export type Rect = WindowBounds

export interface AutoPlayState {
  enabled: boolean
  random: boolean
  interval: number
  minInterval: number
  maxInterval: number
}

export interface PetConfig {
  id: string
  modelId: string | null
  scale: number
  speed: number
  alwaysOnTop: boolean
  autoPlay: AutoPlayState
  bounds: WindowBounds | null
  visible: boolean
}

export type PerformanceMode = 'eco' | 'balanced' | 'smooth'

export interface AppConfig {
  pets: PetConfig[]
  activePetId: string | null
  desktopMode: boolean
  desktopScale: number
  desktopOffsetX: number
  desktopOffsetY: number
  optionsBounds: WindowBounds | null
  theme: ThemeConfig
  performanceMode: PerformanceMode
}

export interface ThemeConfig {
  background: string
  accent: string
  opacity: number
}

export type ThemePatch = Partial<ThemeConfig>

// 渲染进程初始化时看到的“当前桌宠视图”
export interface PetViewConfig {
  modelId: string | null
  scale: number
  speed: number
  alwaysOnTop: boolean
  autoPlay: AutoPlayState
  bounds: WindowBounds | null
  desktopMode: boolean
  desktopScale: number
  desktopOffsetX: number
  desktopOffsetY: number
}

export const SCALE_MIN = 0.1
export const SCALE_MAX = 5
export const SCALE_STEP = 0.1
export const DESKTOP_DEFAULT_SCALE = 2
export const SPEED_MIN = 0.1
export const SPEED_MAX = 10
export const DEFAULT_SPEED = 1
export const MAX_PETS = 8
export const AUTOPLAY_MIN_SECONDS = 10
export const AUTOPLAY_MAX_SECONDS = 99999

export type ImportStage = 'prepare' | 'download' | 'validate' | 'done'

export interface ImportProgress {
  stage: ImportStage
  current: number
  total: number
  message: string
}

export interface ImportResult {
  ok: boolean
  canceled?: boolean
  meta?: ModelInfo
  // 角色包导入会一次产生多个模型
  imported?: ModelInfo[]
  failed?: Array<{ source: string; error: string }>
  error?: string
}

export interface BatchImportResult {
  ok: boolean
  canceled?: boolean
  imported: ModelInfo[]
  failed: Array<{ source: string; error: string }>
  error?: string
}

export interface RenameResult {
  ok: boolean
  info?: ModelInfo
  error?: string
}

export interface DisplayResetResult {
  scale: number
  desktopScale: number
  offsetX: number
  offsetY: number
  speed: number
}

export interface DeleteModelResult {
  ok: boolean
  deletedId?: string
  models: ModelInfo[]
  error?: string
}

export interface BatchDeleteResult {
  ok: boolean
  models: ModelInfo[]
  deletedIds?: string[]
  error?: string
}

export interface BatchExportResult {
  ok: boolean
  canceled?: boolean
  exported: number
  failed: Array<{ id: string; name: string; error: string }>
  targetDir?: string
  error?: string
}

export interface WallpaperInfo {
  id: string
  name: string
  // 渲染进程缩略图地址（wallpaper://local/<id>）
  previewUrl: string
  groupId: string
  groupName: string
  category: string
  mode: 'time' | 'static'
  rotationEligible: boolean
}

export interface WallpaperApplyResult {
  ok: boolean
  error?: string
}

// 壁纸库热加载快照：静态壁纸列表 + 组预设/时段图选项 + 缺失图片提示。
export interface WallpaperLibrarySnapshot {
  list: WallpaperInfo[]
  registry: WallpaperRegistry
  // 当前动态壁纸配置里引用、但新壁纸库已删除的图片 id
  missing: string[]
}

export interface InitState {
  config: PetViewConfig
  models: ModelInfo[]
  version: string
  theme: ThemeConfig
  performanceMode: PerformanceMode
}

export interface OpenImporterPayload {
  error?: string
  prefill?: string
  notice?: string
}

export interface ScaleState {
  scale: number
  width: number
  height: number
  desktopMode?: boolean
}

export interface DesktopState {
  enabled: boolean
  scale: number
  offsetX: number
  offsetY: number
}

export interface PetAPI {
  ready(): void
  onInit(callback: (state: InitState) => void): () => void
  onLoadModel(callback: (info: ModelInfo) => void): () => void
  onOpenImporter(callback: (payload?: OpenImporterPayload) => void): () => void
  onImportProgress(callback: (progress: ImportProgress) => void): () => void
  onScale(callback: (state: ScaleState) => void): () => void
  onDesktopState(callback: (state: DesktopState) => void): () => void
  onOpenOptions(callback: () => void): () => void
  onOpenTheme(callback: () => void): () => void
  onThemeUpdated(callback: (theme: ThemeConfig) => void): () => void
  onPerformanceMode(callback: (mode: PerformanceMode) => void): () => void
  onAutoPlay(callback: () => void): () => void
  onAutoPlayState(callback: (state: AutoPlayState) => void): () => void
  onSpeed(callback: (speed: number) => void): () => void
  onModelsUpdated(callback: (models: ModelInfo[]) => void): () => void
  onUnload(callback: () => void): () => void
  importRemote(input: string): Promise<ImportResult>
  importLocalFile(): Promise<ImportResult>
  importLocalFolder(): Promise<ImportResult>
  importLocalBatchFolder(): Promise<BatchImportResult>
  importLocalBatchFiles(): Promise<BatchImportResult>
  listModels(): Promise<ModelInfo[]>
  renameModel(id: string, name: string): Promise<RenameResult>
  deleteModel(id: string): Promise<DeleteModelResult>
  deleteModels(ids: string[]): Promise<BatchDeleteResult>
  exportModels(ids: string[]): Promise<BatchExportResult>
  selectModel(id: string): Promise<void>
  listWallpapers(): Promise<WallpaperInfo[]>
  getWallpaperRegistry(): Promise<WallpaperRegistry>
  reloadWallpaperLibrary(): Promise<WallpaperLibrarySnapshot>
  onWallpaperLibraryChanged(
    callback: (snapshot: WallpaperLibrarySnapshot) => void
  ): () => void
  applyWallpaper(id: string): Promise<WallpaperApplyResult>
  openWallpaperGallery(): Promise<void>
  getDynamicWallpaperState(): Promise<DynamicWallpaperState>
  saveDynamicWallpaperConfig(config: DynamicWallpaperConfig): Promise<DynamicWallpaperState>
  applyDynamicWallpaper(): Promise<DynamicWallpaperActionResult>
  stopDynamicWallpaper(): Promise<DynamicWallpaperActionResult>
  restoreStaticWallpaper(): Promise<DynamicWallpaperActionResult>
  openDynamicWallpaperPreview(): Promise<DynamicWallpaperActionResult>
  openDynamicWallpaperExportFolder(): Promise<DynamicWallpaperActionResult>
  setPerformanceMode(mode: PerformanceMode): Promise<PerformanceMode>
  getAutoLaunch(): Promise<boolean>
  setAutoLaunch(enabled: boolean): Promise<boolean>
  setAutoPlay(state: AutoPlayState): Promise<void>
  setScale(scale: number): Promise<void>
  setDesktopScale(scale: number): Promise<void>
  setDesktopOffset(x: number, y: number): Promise<void>
  setSpeed(speed: number): Promise<void>
  resetDisplay(): Promise<DisplayResetResult>
  refresh(): Promise<void>
  setDesktopMode(enabled: boolean): Promise<void>
  setVisible(visible: boolean): Promise<void>
  setDesktopRegion(rects: Rect[], interactive?: boolean): void
  desktopInput(button: 'left' | 'right'): void
  onDesktopInput(callback: (button: 'left' | 'right') => void): () => void
  requestOptions(): void
  notifyOptionsClosed(): void
  setTheme(patch: ThemePatch): Promise<ThemeConfig>
  resetTheme(): Promise<ThemeConfig>
  dragStart(x: number, y: number): void
  dragMove(x: number, y: number): void
  dragEnd(): void
  hideWindow(): void
  openModelsDir(): Promise<void>
  quit(): void
}
