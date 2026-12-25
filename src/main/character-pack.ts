import { promises as fs } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'

/**
 * Casepet-resourse 角色包（character.json + images/ + models/）解析。
 * 只做只读扫描与导入计划，不依赖 Electron，便于单测。
 */

export type CharacterModelVariant = 'live2d' | 'chibi' | 'spine' | 'udimo'

export type CharacterImageRole =
  | 'illustration'
  | 'portrait'
  | 'skin-card'
  | 'avatar'
  | 'chibi'
  | 'udimo'
  | 'background'
  | 'signature'

export interface CharacterSkin {
  id: string
  slug?: string
  zh?: string
  en?: string
}

export interface CharacterPack {
  /** 角色包根目录（character.json 所在目录） */
  root: string
  slug: string
  id: string
  name: string
  skins: CharacterSkin[]
}

export interface CharacterPackFile {
  /** 源文件绝对路径 */
  source: string
  /** 导入后模型目录内的文件名（如 illustration.webp） */
  file: string
}

export interface CharacterPackModelEntry {
  type: 'model'
  entryId: string
  name: string
  kind: 'live2d' | 'spine'
  variant: CharacterModelVariant
  variantLabel: string
  modelId: string
  skinId: string
  skinLabel: string
  /** 模型目录绝对路径，目录内容会被复制到模型缓存 */
  sourceDir: string
  /** 相对 sourceDir 的模型文件（posix 路径） */
  modelFile: string
  atlasFile?: string
  thumbnail?: CharacterPackFile
}

export interface CharacterPackImageEntry {
  type: 'image'
  entryId: string
  name: string
  kind: 'image'
  role: CharacterImageRole
  roleLabel: string
  skinId: string
  skinLabel: string
  /** 作为桌宠显示的主图 */
  cover: CharacterPackFile
  /** 该皮肤的全部图片资源（含 cover） */
  assets: CharacterPackFile[]
  thumbnail: CharacterPackFile
}

export type CharacterPackEntry = CharacterPackModelEntry | CharacterPackImageEntry

const VARIANT_ORDER: CharacterModelVariant[] = ['live2d', 'chibi', 'spine', 'udimo']

const VARIANT_LABELS: Record<CharacterModelVariant, string> = {
  live2d: 'Live2D',
  chibi: 'Q版',
  spine: 'Spine',
  udimo: '尤提姆'
}

const IMAGE_ROLE_ORDER: CharacterImageRole[] = [
  'illustration',
  'portrait',
  'skin-card',
  'avatar',
  'chibi',
  'udimo',
  'background'
]

const IMAGE_ROLE_LABELS: Record<CharacterImageRole, string> = {
  illustration: '立绘',
  portrait: '半身像',
  'skin-card': '皮肤卡',
  avatar: '头像',
  chibi: 'Q版立绘',
  udimo: '尤提姆立绘',
  background: '背景',
  signature: '签名'
}

const COVER_ROLES: CharacterImageRole[] = [
  'illustration',
  'portrait',
  'skin-card',
  'avatar',
  'chibi',
  'udimo'
]

const IMAGE_EXTENSIONS = /\.(webp|png|jpe?g)$/i

interface RawCharacterJson {
  slug?: unknown
  id?: unknown
  name_zh?: unknown
  name_en?: unknown
  skins?: unknown
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function sanitize(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60) || 'pack'
}

export async function isCharacterPackRoot(dir: string): Promise<boolean> {
  const [manifest, models] = await Promise.all([
    fs.stat(join(dir, 'character.json')).catch(() => null),
    fs.stat(join(dir, 'models')).catch(() => null)
  ])
  return Boolean(manifest?.isFile() && models?.isDirectory())
}

const SKIPPED_DIRS = new Set(['__MACOSX', 'node_modules'])

async function collectCharacterPackRoots(
  dir: string,
  depth: number,
  out: string[]
): Promise<void> {
  if (depth > 8) return
  if (await isCharacterPackRoot(dir)) {
    out.push(dir)
    return
  }
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch(() => [] as Array<{ name: string; isDirectory(): boolean }>)
  const dirs = entries
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.name.startsWith('.') &&
        !SKIPPED_DIRS.has(entry.name)
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
  for (const name of dirs) {
    await collectCharacterPackRoots(join(dir, name), depth + 1, out)
  }
}

/**
 * 找出目录下全部角色包根目录：支持单包、x/ 单层包裹，以及聚合包里的 characters/<slug>/。
 */
export async function findCharacterPackRoots(root: string): Promise<string[]> {
  const roots: string[] = []
  await collectCharacterPackRoots(root, 0, roots)
  return roots
}

/**
 * 找到第一个角色包根目录，兼容只需要单个包的调用方。
 */
export async function findCharacterPackRoot(root: string): Promise<string | null> {
  const roots = await findCharacterPackRoots(root)
  return roots[0] ?? null
}

export async function readCharacterPack(root: string): Promise<CharacterPack | null> {
  let parsed: RawCharacterJson
  try {
    const rawText = (await fs.readFile(join(root, 'character.json'), 'utf8')).replace(/^\uFEFF/, '')
    parsed = JSON.parse(rawText) as RawCharacterJson
  } catch {
    return null
  }
  const raw = parsed
  const slug = text(raw.slug)
  const id = text(raw.id)
  if (!slug || !id) return null

  const skins: CharacterSkin[] = []
  if (Array.isArray(raw.skins)) {
    for (const item of raw.skins) {
      if (!item || typeof item !== 'object') continue
      const skin = item as Record<string, unknown>
      const skinId = text(skin.id)
      if (!skinId) continue
      skins.push({
        id: skinId,
        slug: text(skin.slug) || undefined,
        zh: text(skin.zh) || undefined,
        en: text(skin.en) || undefined
      })
    }
  }

  return {
    root,
    slug,
    id,
    name: text(raw.name_zh) || text(raw.name_en) || slug,
    skins
  }
}

async function listFiles(dir: string, depth = 0): Promise<string[]> {
  if (depth > 3) return []
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch(() => [] as Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>)
  const files: string[] = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...(await listFiles(full, depth + 1)))
    else if (entry.isFile()) files.push(full)
  }
  return files
}

async function findLive2D(root: string): Promise<{ modelFile: string; dir: string } | null> {
  const candidates = (await listFiles(root))
    .filter((file) => /\.model3\.json$/i.test(file))
    .sort((a, b) => a.localeCompare(b))
  const first = candidates[0]
  if (!first) return null
  const dir = dirname(first)
  return { dir, modelFile: basename(first) }
}

async function findSpine(
  root: string
): Promise<{ dir: string; modelFile: string; atlasFile: string } | null> {
  const files = await listFiles(root)
  const skeletons = files.filter((file) => /\.skel$/i.test(file)).sort((a, b) => a.localeCompare(b))
  const atlases = files.filter((file) => /\.atlas$/i.test(file))
  for (const skeleton of skeletons) {
    const dir = dirname(skeleton)
    const base = basename(skeleton).replace(/\.skel$/i, '').toLowerCase()
    const siblings = atlases.filter((atlas) => dirname(atlas) === dir)
    const same = siblings.find(
      (atlas) => basename(atlas).replace(/\.atlas$/i, '').toLowerCase() === base
    )
    const atlas = same ?? (siblings.length === 1 ? siblings[0] : null)
    if (!atlas) continue
    return {
      dir,
      modelFile: basename(skeleton),
      atlasFile: basename(atlas)
    }
  }
  return null
}

interface ImageIndex {
  role: CharacterImageRole
  files: Map<string, string[]>
}

async function indexImages(pack: CharacterPack): Promise<ImageIndex[]> {
  const result: ImageIndex[] = []
  for (const role of [...IMAGE_ROLE_ORDER, 'signature' as const]) {
    const dir = join(pack.root, 'images', role)
    let files = await listFiles(dir, 0)
    if (role === 'signature') {
      // 签名按角色 ID 命名，位于角色根目录的 signature/
      files = await listFiles(join(pack.root, 'signature'), 0)
    }
    const bySkin = new Map<string, string[]>()
    for (const file of files.filter((candidate) => IMAGE_EXTENSIONS.test(candidate))) {
      const match = basename(file).match(/^(\d{4,8})_/i)
      const skinId =
        role === 'signature' ? pack.skins[0]?.id ?? match?.[1] ?? '' : match?.[1] ?? ''
      if (!skinId) continue
      const list = bySkin.get(skinId) ?? []
      list.push(file)
      bySkin.set(skinId, list)
    }
    if (bySkin.size) result.push({ role, files: bySkin })
  }
  return result
}

function labelForSkin(pack: CharacterPack, skinId: string): string {
  const skin = pack.skins.find((item) => item.id === skinId)
  return skin?.zh || skin?.en || skinId
}

function skinOrder(pack: CharacterPack): string[] {
  const ids = pack.skins.map((skin) => skin.id)
  return [...new Set(ids)]
}

interface SkinImages {
  assets: CharacterPackFile[]
  byRole: Map<CharacterImageRole, CharacterPackFile>
}

function collectSkinImages(
  pack: CharacterPack,
  images: ImageIndex[],
  skinId: string
): SkinImages {
  const assets: CharacterPackFile[] = []
  const byRole = new Map<CharacterImageRole, CharacterPackFile>()
  for (const index of images) {
    const files = index.files.get(skinId)
    if (!files?.length) continue
    files
      .slice()
      .sort((a, b) => a.localeCompare(b))
      .forEach((source, position) => {
        const ext = extname(source).toLowerCase()
        const suffix = position === 0 ? '' : `-${position + 1}`
        const file = `${index.role}${suffix}${ext}`
        const entry = { source, file }
        assets.push(entry)
        if (!byRole.has(index.role)) byRole.set(index.role, entry)
      })
  }
  return { assets, byRole }
}

function firstImage(
  images: Map<CharacterImageRole, CharacterPackFile>,
  roles: CharacterImageRole[]
): CharacterPackFile | undefined {
  for (const role of roles) {
    const file = images.get(role)
    if (file) return file
  }
  return undefined
}

/**
 * 生成角色包导入计划：每个模型目录一个条目，另外每个皮肤生成一个静态图片条目。
 */
export async function planCharacterPack(pack: CharacterPack): Promise<CharacterPackEntry[]> {
  const images = await indexImages(pack)
  const modelsBySkin = new Map<string, CharacterPackModelEntry[]>()
  const imageBySkin = new Map<string, CharacterPackImageEntry>()
  const modelEntryIds = new Set<string>()

  for (const variant of VARIANT_ORDER) {
    const variantRoot = join(pack.root, 'models', variant)
    const dirs = await fs
      .readdir(variantRoot, { withFileTypes: true })
      .catch(() => [] as Array<{ name: string; isDirectory(): boolean }>)
    const modelDirs = dirs
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => join(variantRoot, entry.name))
      .sort((a, b) => a.localeCompare(b))

    for (const modelDir of modelDirs) {
      const modelId = basename(modelDir)
      const skinId = modelId
      const skinLabel = labelForSkin(pack, skinId)
      const variantLabel = VARIANT_LABELS[variant]
      let found: { dir: string; modelFile: string; atlasFile?: string } | null = null
      if (variant === 'live2d') {
        found = await findLive2D(modelDir)
      } else {
        found = await findSpine(modelDir)
      }
      if (!found) continue
      const { dir, modelFile, atlasFile } = found
      const skinImages = collectSkinImages(pack, images, skinId)
      const thumbnail = firstImage(skinImages.byRole, ['avatar', 'illustration', 'portrait'])
      const entry: CharacterPackModelEntry = {
        type: 'model',
        entryId: `pack-${sanitize(pack.slug)}-${sanitize(modelId)}-${variant}`,
        name: `${pack.name} · ${skinLabel} · ${variantLabel}`,        kind: variant === 'live2d' ? 'live2d' : 'spine',
        variant,
        variantLabel,
        modelId,
        skinId,
        skinLabel,
        sourceDir: dir,
        modelFile,
        atlasFile,
        thumbnail
      }
      modelEntryIds.add(entry.entryId)
      const list = modelsBySkin.get(skinId) ?? []
      list.push(entry)
      modelsBySkin.set(skinId, list)
    }
  }

  const orderedSkinIds = [...skinOrder(pack)]
  for (const skinId of [...modelsBySkin.keys(), ...images.flatMap((index) => [...index.files.keys()])]) {
    if (!orderedSkinIds.includes(skinId)) orderedSkinIds.push(skinId)
  }

  for (const skinId of orderedSkinIds) {
    const skinImages = collectSkinImages(pack, images, skinId)
    const cover = firstImage(skinImages.byRole, COVER_ROLES)
    if (!cover) continue
    const role = [...skinImages.byRole.entries()].find(([, file]) => file === cover)?.[0]
    if (!role) continue
    const roleLabel = IMAGE_ROLE_LABELS[role]
    const skinLabel = labelForSkin(pack, skinId)
    let entryId = `pack-${sanitize(pack.slug)}-${sanitize(skinId)}-${role}`
    if (modelEntryIds.has(entryId)) {
      entryId = `pack-${sanitize(pack.slug)}-${sanitize(skinId)}-image-${role}`
    }
    imageBySkin.set(skinId, {
      type: 'image',
      entryId,
      name: `${pack.name} · ${skinLabel} · ${roleLabel}`,
      kind: 'image',
      role,
      roleLabel,
      skinId,
      skinLabel,
      cover,
      assets: skinImages.assets,
      thumbnail: firstImage(skinImages.byRole, ['avatar', 'illustration', 'portrait']) ?? cover
    })
  }

  const entries: CharacterPackEntry[] = []
  for (const skinId of orderedSkinIds) {
    entries.push(...(modelsBySkin.get(skinId) ?? []))
    const image = imageBySkin.get(skinId)
    if (image) entries.push(image)
  }
  return entries
}
