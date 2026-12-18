import { app } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type {
  AppConfig,
  AutoPlayState,
  ModelInfo,
  ModelKind,
  ModelMeta,
  PerformanceMode,
  PetConfig,
  PetViewConfig,
  ThemeConfig,
  WindowBounds
} from '../shared/types'
import {
  AUTOPLAY_MAX_SECONDS,
  AUTOPLAY_MIN_SECONDS,
  DEFAULT_SPEED,
  DESKTOP_DEFAULT_SCALE,
  SCALE_MAX,
  SCALE_MIN,
  SPEED_MAX,
  SPEED_MIN
} from '../shared/types'

export const DEFAULT_THEME: ThemeConfig = {
  background: '#121418',
  accent: '#c56032',
  opacity: 0.9
}

export const DEFAULT_CONFIG: AppConfig = {
  pets: [],
  activePetId: null,
  desktopMode: false,
  desktopScale: DESKTOP_DEFAULT_SCALE,
  desktopOffsetX: 0,
  desktopOffsetY: 0,
  optionsBounds: null,
  theme: DEFAULT_THEME,
  performanceMode: 'eco'
}

export function normalizePerformanceMode(value: unknown): PerformanceMode {
  return value === 'balanced' || value === 'smooth' ? value : 'eco'
}

const DEFAULT_AUTOPLAY: AutoPlayState = {
  enabled: false,
  random: false,
  interval: 60,
  minInterval: 30,
  maxInterval: 120
}

export function normalizeSpeed(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SPEED
  return Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, value)) * 10) / 10
}

function clampSeconds(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(AUTOPLAY_MAX_SECONDS, Math.max(AUTOPLAY_MIN_SECONDS, Math.round(value)))
}

export function normalizeAutoPlay(value: unknown): AutoPlayState {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<AutoPlayState>
  const minInterval = clampSeconds(source.minInterval, DEFAULT_AUTOPLAY.minInterval)
  const maxInterval = Math.max(
    minInterval,
    clampSeconds(source.maxInterval, DEFAULT_AUTOPLAY.maxInterval)
  )
  return {
    enabled: source.enabled === true,
    random: source.random === true,
    interval: clampSeconds(source.interval, DEFAULT_AUTOPLAY.interval),
    minInterval,
    maxInterval
  }
}

export function modelsDir(): string {
  return join(app.getPath('userData'), 'models')
}

function configPath(): string {
  return join(app.getPath('userData'), 'config.json')
}

function clampScale(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(SCALE_MAX, Math.max(SCALE_MIN, value))
}

function clampOffset(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(50, Math.max(-50, value))
}

function normalizeBounds(value: unknown): WindowBounds | null {  if (!value || typeof value !== 'object') return null
  const source = value as Partial<WindowBounds>
  if (
    typeof source.x !== 'number' ||
    typeof source.y !== 'number' ||
    typeof source.width !== 'number' ||
    typeof source.height !== 'number' ||
    ![source.x, source.y, source.width, source.height].every(Number.isFinite)
  ) {
    return null
  }
  if (source.width <= 0 || source.height <= 0) return null
  return {
    x: Math.round(source.x),
    y: Math.round(source.y),
    width: Math.round(source.width),
    height: Math.round(source.height)
  }
}

export function createPetConfig(partial: Partial<PetConfig> = {}): PetConfig {
  return {
    id: partial.id ?? 'primary',
    modelId: typeof partial.modelId === 'string' ? partial.modelId : null,
    scale: clampScale(partial.scale, 1),
    speed: normalizeSpeed(partial.speed),
    alwaysOnTop: partial.alwaysOnTop !== false,
    autoPlay: normalizeAutoPlay(partial.autoPlay),
    bounds: normalizeBounds(partial.bounds),
    visible: partial.visible !== false
  }
}

function normalizePet(value: unknown, fallbackId: string): PetConfig {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<PetConfig>
  const id = typeof source.id === 'string' && source.id.trim() ? source.id : fallbackId
  return createPetConfig({ ...source, id })
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i

export function normalizeTheme(value: unknown): ThemeConfig {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<ThemeConfig>
  const opacity =
    typeof source.opacity === 'number' && Number.isFinite(source.opacity)
      ? Math.min(1, Math.max(0, source.opacity))
      : DEFAULT_THEME.opacity
  return {
    background:
      typeof source.background === 'string' && HEX_COLOR.test(source.background)
        ? source.background.toLowerCase()
        : DEFAULT_THEME.background,
    accent:
      typeof source.accent === 'string' && HEX_COLOR.test(source.accent)
        ? source.accent.toLowerCase()
        : DEFAULT_THEME.accent,
    opacity: Math.round(opacity * 100) / 100
  }
}

interface LegacyConfig extends Partial<AppConfig> {
  modelId?: string | null
  scale?: number
  speed?: number
  alwaysOnTop?: boolean
  autoPlay?: AutoPlayState
  bounds?: WindowBounds | null
}

export async function loadConfig(): Promise<AppConfig> {
  try {
    const raw = await fs.readFile(configPath(), 'utf8')
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as LegacyConfig
    const rawPets = Array.isArray(parsed.pets) ? parsed.pets : []
    const seen = new Set<string>()
    let pets: PetConfig[] = []
    rawPets.forEach((item, index) => {
      const pet = normalizePet(item, `pet-${index + 1}`)
      if (seen.has(pet.id)) pet.id = `pet-${index + 1}`
      seen.add(pet.id)
      pets.push(pet)
    })
    if (!pets.length) {
      // 从旧版单桌宠配置迁移
      const primary = createPetConfig({
        id: 'primary',
        modelId: parsed.modelId ?? null,
        scale: parsed.scale,
        speed: parsed.speed,
        alwaysOnTop: parsed.alwaysOnTop,
        autoPlay: parsed.autoPlay,
        bounds: parsed.bounds
      })
      pets = [primary]
    }
    const activePetId =
      typeof parsed.activePetId === 'string' &&
      pets.some((pet) => pet.id === parsed.activePetId)
        ? parsed.activePetId
        : pets[0]?.id ?? null
    return {
      ...DEFAULT_CONFIG,
      pets,
      activePetId,
      desktopMode: Boolean(parsed.desktopMode),
      desktopScale: clampScale(parsed.desktopScale, DEFAULT_CONFIG.desktopScale),
      desktopOffsetX: clampOffset(parsed.desktopOffsetX),
      desktopOffsetY: clampOffset(parsed.desktopOffsetY),
      optionsBounds: normalizeBounds(parsed.optionsBounds),
      theme: normalizeTheme(parsed.theme),
      performanceMode: normalizePerformanceMode(parsed.performanceMode)
    }
  } catch {
    return {
      ...DEFAULT_CONFIG,
      pets: [createPetConfig({ id: 'primary' })],
      activePetId: 'primary'
    }
  }
}

let saveChain: Promise<void> = Promise.resolve()

export function saveConfig(config: AppConfig): Promise<void> {
  const payload = JSON.stringify(config, null, 2)
  saveChain = saveChain.catch(() => {}).then(async () => {
    await fs.mkdir(app.getPath('userData'), { recursive: true })
    const tmp = `${configPath()}.tmp`
    await fs.writeFile(tmp, payload, 'utf8')
    await fs.rename(tmp, configPath())
  })
  return saveChain
}

export function petViewConfig(config: AppConfig, pet: PetConfig): PetViewConfig {
  return {
    modelId: pet.modelId,
    scale: pet.scale,
    speed: pet.speed,
    alwaysOnTop: pet.alwaysOnTop,
    autoPlay: pet.autoPlay,
    bounds: pet.bounds,
    desktopMode: config.desktopMode,
    desktopScale: config.desktopScale,
    desktopOffsetX: config.desktopOffsetX,
    desktopOffsetY: config.desktopOffsetY
  }
}

function encodeRel(rel: string): string {
  return rel
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/')
}

function resolveKind(meta: ModelMeta): ModelKind {
  if (meta.kind === 'spine' || meta.kind === 'live2d' || meta.kind === 'image') return meta.kind
  if (meta.kind === undefined && /\.(webp|png|jpe?g)$/i.test(meta.modelFile)) return 'image'
  return /\.skel$/i.test(meta.modelFile) ? 'spine' : 'live2d'
}

export function toModelInfo(meta: ModelMeta): ModelInfo {
  const kind = resolveKind(meta)
  const info: ModelInfo = {
    ...meta,
    kind,
    url: `pet-model://local/${encodeURIComponent(meta.id)}/${encodeRel(meta.modelFile)}`
  }
  if (meta.atlasFile) {
    info.atlasUrl = `pet-model://local/${encodeURIComponent(meta.id)}/${encodeRel(meta.atlasFile)}`
  }
  if (meta.thumbnailFile) {
    info.thumbnailUrl = `pet-model://local/${encodeURIComponent(meta.id)}/${encodeRel(
      meta.thumbnailFile
    )}`
  }
  return info
}

export async function listModels(): Promise<ModelInfo[]> {
  const root = modelsDir()
  await fs.mkdir(root, { recursive: true })
  const entries = await fs.readdir(root, { withFileTypes: true })
  const models: ModelInfo[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    try {
      const meta = JSON.parse(
        await fs.readFile(join(root, entry.name, 'meta.json'), 'utf8')
      ) as ModelMeta
      if (meta.id && meta.modelFile) models.push(toModelInfo(meta))
    } catch {
      // 忽略损坏或不完整的模型目录
    }
  }
  return models.sort((a, b) => b.importedAt - a.importedAt)
}
