import { createHash } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { ModelMeta } from '../shared/types'

const IGNORED_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '__macosx'])

function shouldIgnoreEntry(name: string, isRoot: boolean): boolean {
  if (name.startsWith('.')) return true
  const lower = name.toLowerCase()
  if (IGNORED_NAMES.has(lower)) return true
  if (isRoot && lower === 'meta.json') return true
  return false
}

function compareRel(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

async function listRelativeFiles(root: string, rel = '', out: string[] = []): Promise<string[]> {
  const entries = await fs.readdir(rel ? join(root, rel) : root, { withFileTypes: true })
  for (const entry of entries) {
    if (shouldIgnoreEntry(entry.name, rel === '')) continue
    const childRel = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) await listRelativeFiles(root, childRel, out)
    else if (entry.isFile()) out.push(childRel)
  }
  return out
}

export async function listModelContentFiles(root: string): Promise<string[]> {
  return (await listRelativeFiles(root)).sort(compareRel)
}

export interface ContentFileSource {
  /** 导入后模型目录内的相对路径（posix 风格） */
  rel: string
  /** 源文件绝对路径 */
  source: string
}

function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk: Buffer | string) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

/**
 * 按“相对路径 + 文件字节”计算内容指纹，不读取文件时间戳。
 * 同一路径重复出现时以后者为准，用于角色包缩略图覆盖等场景。
 */
export async function hashContentFiles(entries: ContentFileSource[]): Promise<string> {
  const byRel = new Map<string, string>()
  for (const entry of entries) {
    const rel = entry.rel.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!rel) continue
    byRel.set(rel, entry.source)
  }
  const hash = createHash('sha256')
  for (const rel of [...byRel.keys()].sort(compareRel)) {
    const fileHash = await hashFile(byRel.get(rel)!)
    hash.update(`file\0${rel}\0${fileHash}\n`, 'utf8')
  }
  return hash.digest('hex')
}

export async function hashDirectoryContent(root: string): Promise<string> {
  const files = await listModelContentFiles(root)
  return hashContentFiles(files.map((rel) => ({ rel, source: join(root, rel) })))
}

export async function readModelMeta(dir: string): Promise<ModelMeta | null> {
  try {
    const raw = (await fs.readFile(join(dir, 'meta.json'), 'utf8')).replace(/^\uFEFF/, '')
    const meta = JSON.parse(raw) as ModelMeta
    if (!meta || typeof meta.id !== 'string' || !meta.id) return null
    if (typeof meta.modelFile !== 'string' || !meta.modelFile) return null
    return meta
  } catch {
    return null
  }
}

export async function writeModelMeta(dir: string, meta: ModelMeta): Promise<void> {
  const target = join(dir, 'meta.json')
  const temp = join(dir, `.meta-${process.pid}-${Date.now()}.tmp`)
  await fs.writeFile(temp, JSON.stringify(meta, null, 2), 'utf8')
  try {
    await fs.rename(temp, target)
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

async function storeContentHash(
  dir: string,
  meta: ModelMeta,
  contentHash: string
): Promise<ModelMeta> {
  if (meta.contentHash === contentHash) return meta
  const updated = { ...meta, contentHash }
  try {
    await writeModelMeta(dir, updated)
  } catch {
    // 指纹缓存失败不影响导入本身
  }
  return updated
}

/**
 * 指定模型目录与给定内容指纹完全一致时返回已有 meta，否则返回 null。
 */
export async function findModelMetaWithSameContent(
  dir: string,
  expectedHash: string
): Promise<ModelMeta | null> {
  const meta = await readModelMeta(dir)
  if (!meta) return null
  const actual = await hashDirectoryContent(dir).catch(() => null)
  if (actual !== expectedHash) return null
  return storeContentHash(dir, meta, expectedHash)
}

/**
 * 在所有已导入模型中查找内容完全相同的条目；优先复用 meta 中缓存的指纹，
 * 命中时再校验一次真实内容，避免文件被外部修改后误跳过。
 */
export async function findModelByContentHash(
  modelsRoot: string,
  expectedHash: string
): Promise<ModelMeta | null> {
  const entries = await fs.readdir(modelsRoot, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const dir = join(modelsRoot, entry.name)
    const meta = await readModelMeta(dir)
    if (!meta) continue
    if (meta.contentHash && meta.contentHash !== expectedHash) continue
    const actual = await hashDirectoryContent(dir).catch(() => null)
    if (!actual) continue
    const updated =
      meta.contentHash === actual ? meta : await storeContentHash(dir, meta, actual)
    if (actual === expectedHash) return updated
  }
  return null
}
