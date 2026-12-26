import { BrowserWindow } from 'electron'
import AdmZip from 'adm-zip'
import { promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import type { ImportProgress, ModelInfo, ModelKind, ModelMeta } from '../shared/types'
import {
  findCharacterPackRoots,
  isCharacterPackRoot,
  planCharacterPack,
  readCharacterPack,
  type CharacterPack,
  type CharacterPackEntry
} from './character-pack'
import {
  findModelByContentHash,
  findModelMetaWithSameContent,
  hashContentFiles,
  hashDirectoryContent,
  listModelContentFiles
} from './model-content'
import { modelsDir, toModelInfo } from './store'

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const READ_CHUNK = 256 * 1024
const DOWNLOAD_HELPER = `(() => {
  window.__petBuffers = Object.create(null);
  window.__petFetch = async (key, url) => {
    const response = await fetch(url, { credentials: 'omit' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const bytes = new Uint8Array(await response.arrayBuffer());
    window.__petBuffers[key] = bytes;
    return bytes.length;
  };
  window.__petRead = (key, start, size) => {
    const bytes = window.__petBuffers[key];
    if (!bytes) throw new Error('buffer missing');
    const end = Math.min(bytes.length, start + size);
    let binary = '';
    for (let i = start; i < end; i++) binary += String.fromCharCode(bytes[i]);
    if (end >= bytes.length) delete window.__petBuffers[key];
    return btoa(binary);
  };
  return true;
})()`

type ProgressCallback = (progress: ImportProgress) => void

interface LocalModelCandidate {
  kind: ModelKind
  modelFile: string
  atlasFile?: string
}

interface LocalImportOutcome {
  imported: ModelInfo[]
  skipped: number
}

interface PackEntryOutcome {
  info: ModelInfo
  skipped: boolean
}

interface Model3FileReference {
  Moc?: string
  Textures?: string[]
  Physics?: string
  Pose?: string
  UserData?: string
  DisplayInfo?: string
  Expressions?: Array<{ File?: string } | string>
  Motions?: Record<string, Array<{ File?: string; Sound?: string }>>
}

interface Model3Json {
  Name?: string
  FileReferences?: Model3FileReference
}

interface RefFile {
  url: string
  rel: string
  optional: boolean
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sanitizeId(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
  return cleaned || 'model'
}

function safeJoin(root: string, rel: string): string {
  const base = resolve(root)
  const target = resolve(base, rel)
  if (target !== base && !target.startsWith(base + sep)) {
    throw new Error(`资源路径越界：${rel}`)
  }
  return target
}

export function parseModelInput(raw: string): { id: string; modelUrl: string } | null {
  const input = raw.trim()
  if (!input) return null

  if (/^\d{4,10}$/.test(input)) {
    return {
      id: input,
      modelUrl: `https://model.merui.net/l2d/${input}/${input}.model3.json`
    }
  }

  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null

  let modelUrl = url
  if (!/\.model3\.json$/i.test(url.pathname)) {
    const match = url.pathname.match(/\/l2d\/(\d+)(?:\/|$)/)
    if (!match) return null
    modelUrl = new URL(`https://${url.host}/l2d/${match[1]}/${match[1]}.model3.json`)
  }

  const meruiMatch = modelUrl.pathname.match(/\/l2d\/(\d+)\//)
  let id = meruiMatch?.[1]
  if (!id) {
    const pathname = decodeURIComponent(modelUrl.pathname)
    const parent = basename(dirname(pathname))
    const fileBase = basename(pathname).replace(/\.model3\.json$/i, '')
    const slug = parent && parent !== '/' ? parent : fileBase
    id = `${sanitizeId(slug)}-${createHash('sha1')
      .update(modelUrl.toString())
      .digest('hex')
      .slice(0, 6)}`
  }
  return { id: sanitizeId(id), modelUrl: modelUrl.toString() }
}

type Downloader = (url: string) => Promise<Buffer>

function delay(ms: number): Promise<void> {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms))
}

async function openDownloader(modelUrl: string): Promise<BrowserWindow> {
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    const win = new BrowserWindow({ show: false, width: 480, height: 360 })
    try {
      await win.loadURL(modelUrl, { userAgent: USER_AGENT })
      return win
    } catch (error) {
      lastError = error
      if (!win.isDestroyed()) win.destroy()
      await delay(500 * (attempt + 1))
    }
  }
  throw new Error(
    `无法打开模型地址（${modelUrl}）：${errorText(lastError)}。可以尝试改用“本地文件 / 本地文件夹”导入。`
  )
}

async function withDownloader<T>(
  modelUrl: string,
  task: (download: Downloader) => Promise<T>
): Promise<T> {
  const win = await openDownloader(modelUrl)

  try {
    await win.webContents.executeJavaScript(DOWNLOAD_HELPER, true)

    let sequence = 0
    const download: Downloader = async (url) => {
      let lastError: unknown
      for (let attempt = 0; attempt < 2; attempt++) {
        const key = `b${++sequence}`
        try {
          const size = (await win.webContents.executeJavaScript(
            `window.__petFetch(${JSON.stringify(key)}, ${JSON.stringify(url)})`,
            true
          )) as number
          const chunks: Buffer[] = []
          for (let offset = 0; offset < size; offset += READ_CHUNK) {
            const base64 = (await win.webContents.executeJavaScript(
              `window.__petRead(${JSON.stringify(key)}, ${offset}, ${READ_CHUNK})`,
              true
            )) as string
            chunks.push(Buffer.from(base64, 'base64'))
          }
          return Buffer.concat(chunks)
        } catch (error) {
          lastError = error
          await delay(350 * (attempt + 1))
        }
      }
      throw new Error(`下载失败（${url}）：${errorText(lastError)}`)
    }

    return await task(download)
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}

function relativeToBase(target: URL, base: URL): string | null {
  if (target.origin !== base.origin) return null
  let basePath: string
  let targetPath: string
  try {
    basePath = decodeURIComponent(base.pathname)
    targetPath = decodeURIComponent(target.pathname)
  } catch {
    return null
  }
  if (!targetPath.startsWith(basePath)) return null
  const rel = targetPath.slice(basePath.length)
  return rel.split('/').filter(Boolean).join('/')
}

function collectReferences(json: Model3Json, modelUrl: string): {
  modelRel: string
  files: RefFile[]
} {
  const fileReferences = json.FileReferences
  if (!fileReferences) throw new Error('model3.json 缺少 FileReferences，不是有效的 Live2D 模型')
  if (!fileReferences.Moc) throw new Error('model3.json 未声明 moc3 文件，不是有效的 Live2D 模型')

  const base = new URL('.', modelUrl)
  const files = new Map<string, RefFile>()

  const add = (reference: string | undefined, optional = false): void => {
    if (!reference) return
    let absolute: URL
    try {
      absolute = new URL(reference, base)
    } catch {
      throw new Error(`模型资源地址无效：${reference}`)
    }
    const rel = relativeToBase(absolute, base)
    if (!rel) throw new Error(`模型引用了模型目录之外的资源：${reference}`)
    if (!files.has(rel)) files.set(rel, { url: absolute.toString(), rel, optional })
  }

  add(fileReferences.Moc)
  for (const texture of fileReferences.Textures ?? []) add(texture)
  add(fileReferences.Physics)
  add(fileReferences.Pose)
  add(fileReferences.UserData)
  add(fileReferences.DisplayInfo)
  for (const expression of fileReferences.Expressions ?? []) {
    add(typeof expression === 'string' ? expression : expression.File)
  }
  for (const motions of Object.values(fileReferences.Motions ?? {})) {
    for (const motion of motions ?? []) {
      add(motion.File)
      add(motion.Sound, true)
    }
  }

  const modelRel = decodeURIComponent(basename(new URL(modelUrl).pathname))
  return { modelRel, files: [...files.values()] }
}

async function downloadFiles(
  files: RefFile[],
  targetDir: string,
  download: Downloader,
  onProgress: ProgressCallback
): Promise<void> {
  const total = files.length
  let completed = 0
  let nextIndex = 0
  let failure: unknown = null

  const worker = async (): Promise<void> => {
    while (!failure) {
      const index = nextIndex++
      if (index >= files.length) return
      const file = files[index]
      try {
        const buffer = await download(file.url)
        const destination = safeJoin(targetDir, file.rel)
        await fs.mkdir(dirname(destination), { recursive: true })
        await fs.writeFile(destination, buffer)
      } catch (error) {
        if (!file.optional) {
          failure = error
          return
        }
      }
      completed += 1
      onProgress({
        stage: 'download',
        current: completed,
        total,
        message: `下载模型资源 ${completed}/${total}`
      })
    }
  }

  const workerCount = Math.min(4, Math.max(1, files.length))
  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  if (failure) throw failure
}

async function validateModel(root: string, modelFile: string): Promise<void> {
  const jsonPath = safeJoin(root, modelFile)
  let json: Model3Json
  try {
    json = JSON.parse(await fs.readFile(jsonPath, 'utf8')) as Model3Json
  } catch {
    throw new Error('model3.json 解析失败，资源可能不是有效的 Live2D 模型')
  }
  const mocReference = json.FileReferences?.Moc
  if (!mocReference) {
    throw new Error('不是有效的 Live2D 模型：缺少 moc3 引用')
  }

  const mocPath = safeJoin(dirname(jsonPath), decodeURIComponent(mocReference))
  const handle = await fs.open(mocPath, 'r')
  try {
    const header = Buffer.alloc(4)
    await handle.read(header, 0, 4, 0)
    if (header.toString('ascii') !== 'MOC3') {
      throw new Error('moc3 校验失败：仅支持 Live2D Cubism 3/4 模型')
    }
  } finally {
    await handle.close()
  }
}

async function validateSpineModel(
  root: string,
  candidate: LocalModelCandidate
): Promise<void> {
  const skeletonPath = safeJoin(root, candidate.modelFile)
  const skeletonStat = await fs.stat(skeletonPath).catch(() => null)
  if (!skeletonStat?.isFile() || skeletonStat.size === 0) {
    throw new Error('Spine 骨架文件为空或不存在')
  }
  if (!candidate.atlasFile) throw new Error('Spine 模型缺少 .atlas 文件')

  const atlasPath = safeJoin(root, candidate.atlasFile)
  const atlasStat = await fs.stat(atlasPath).catch(() => null)
  if (!atlasStat?.isFile() || atlasStat.size === 0) {
    throw new Error('Spine atlas 文件为空或不存在')
  }

  const atlasText = await fs.readFile(atlasPath, 'utf8')
  const pages: string[] = []
  for (const line of atlasText.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (trimmed.includes(':')) break
    pages.push(trimmed)
  }
  if (!pages.length) throw new Error('atlas 中没有找到贴图页')

  const pageDir = dirname(atlasPath)
  for (const page of pages) {
    let name = page
    try {
      name = decodeURIComponent(page)
    } catch {
      name = page
    }
    const target = safeJoin(pageDir, name)
    const stat = await fs.stat(target).catch(() => null)
    if (!stat?.isFile() || stat.size === 0) {
      throw new Error(`atlas 引用的贴图缺失：${name}`)
    }
  }
}

async function commitModel(tempDir: string, id: string): Promise<void> {
  const target = join(modelsDir(), id)
  try {
    await fs.rm(target, { recursive: true, force: true })
    await fs.rename(tempDir, target)
  } catch (error) {
    throw new Error(
      `写入模型缓存失败：${errorText(error)}。如果该模型正在使用，请退出应用后重试。`
    )
  }
}

export async function importRemoteModel(
  input: string,
  onProgress: ProgressCallback
): Promise<ModelInfo> {
  if (/\.(skel|atlas)$/i.test(input.trim())) {
    throw new Error('Spine 首版仅支持本地文件夹或 ZIP 导入')
  }
  const parsed = parseModelInput(input)
  if (!parsed) {
    throw new Error(
      '请输入在线模型 ID 或 model3.json 链接；Spine 首版仅支持本地文件夹或 ZIP'
    )
  }
  const { id, modelUrl } = parsed

  onProgress({ stage: 'prepare', current: 0, total: 1, message: `读取模型 ${id} 的配置…` })
  return withDownloader(modelUrl, async (download) => {
    const modelText = (await download(modelUrl)).toString('utf8')
    let json: Model3Json
    try {
      json = JSON.parse(modelText) as Model3Json
    } catch {
      throw new Error('model3.json 解析失败，请确认输入的是 Live2D 模型资源')
    }

    const { modelRel, files } = collectReferences(json, modelUrl)
    const tempDir = join(modelsDir(), `.import-${id}-${randomUUID().slice(0, 8)}`)
    await fs.rm(tempDir, { recursive: true, force: true })
    await fs.mkdir(tempDir, { recursive: true })

    try {
      await fs.writeFile(safeJoin(tempDir, modelRel), modelText, 'utf8')
      onProgress({
        stage: 'download',
        current: 0,
        total: files.length,
        message: `下载模型资源 0/${files.length}`
      })
      await downloadFiles(files, tempDir, download, onProgress)

      onProgress({
        stage: 'validate',
        current: files.length,
        total: files.length,
        message: '校验 Live2D 模型…'
      })
      await validateModel(tempDir, modelRel)

      const contentHash = await hashDirectoryContent(tempDir)
      const existingMeta = await findModelMetaWithSameContent(join(modelsDir(), id), contentHash)
      if (existingMeta) {
        await fs.rm(tempDir, { recursive: true, force: true })
        onProgress({
          stage: 'done',
          current: files.length,
          total: files.length,
          message: `素材内容未变化，已跳过：${existingMeta.name}`
        })
        return toModelInfo(existingMeta)
      }

      const fileBase = decodeURIComponent(basename(new URL(modelUrl).pathname)).replace(
        /\.model3\.json$/i,
        ''
      )
      const meta: ModelMeta = {
        id,
        name: json.Name ?? fileBase ?? id,
        kind: 'live2d',
        modelFile: modelRel,
        importedAt: Date.now(),
        source: 'remote',
        sourceUrl: modelUrl,
        contentHash
      }
      await fs.writeFile(join(tempDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8')
      await commitModel(tempDir, id)
      onProgress({
        stage: 'done',
        current: files.length,
        total: files.length,
        message: `${meta.name} 已就绪`
      })
      return toModelInfo(meta)
    } catch (error) {
      await fs.rm(tempDir, { recursive: true, force: true })
      throw error
    }
  })
}

async function copyDirContents(source: string, destination: string): Promise<void> {
  await fs.mkdir(destination, { recursive: true })
  const entries = await fs.readdir(source, { withFileTypes: true })
  for (const entry of entries) {
    await fs.cp(join(source, entry.name), join(destination, entry.name), { recursive: true })
  }
}

async function collectFiles(
  root: string,
  rel = '',
  depth = 0,
  out: string[] = []
): Promise<string[]> {
  if (depth > 5) return out
  const entries = await fs
    .readdir(join(root, rel), { withFileTypes: true })
    .catch(() => [] as Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>)
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const childRel = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      await collectFiles(root, childRel, depth + 1, out)
    } else if (entry.isFile()) {
      out.push(childRel)
    }
  }
  return out
}

function posixDirname(rel: string): string {
  const index = rel.lastIndexOf('/')
  return index >= 0 ? rel.slice(0, index) : ''
}

function posixBase(rel: string): string {
  const index = rel.lastIndexOf('/')
  return index >= 0 ? rel.slice(index + 1) : rel
}

async function findSpineCandidate(
  root: string,
  files: string[]
): Promise<LocalModelCandidate | null> {
  const atlases = files.filter((file) => /\.atlas$/i.test(file))
  const skeletons = files.filter((file) => /\.skel$/i.test(file))

  if (skeletons.length) {
    for (const skeleton of skeletons) {
      const dir = posixDirname(skeleton)
      const base = posixBase(skeleton).replace(/\.skel$/i, '').toLowerCase()
      const siblings = atlases.filter((atlas) => posixDirname(atlas) === dir)
      const same = siblings.find(
        (atlas) => posixBase(atlas).replace(/\.atlas$/i, '').toLowerCase() === base
      )
      const atlas = same ?? (siblings.length === 1 ? siblings[0] : null)
      if (atlas) return { kind: 'spine', modelFile: skeleton, atlasFile: atlas }
    }
    throw new Error('找到 .skel，但同目录没有匹配的 .atlas 文件')
  }

  // Spine JSON 骨架：与同名 atlas 同目录时兼容
  for (const file of files) {
    if (!/\.json$/i.test(file) || /\.model3\.json$/i.test(file)) continue
    const dir = posixDirname(file)
    const siblings = atlases.filter((atlas) => posixDirname(atlas) === dir)
    if (!siblings.length) continue
    const fullPath = safeJoin(root, file)
    const stat = await fs.stat(fullPath).catch(() => null)
    if (!stat?.isFile() || stat.size > 32 * 1024 * 1024) continue
    const text = await fs.readFile(fullPath, 'utf8').catch(() => '')
    if (!text.includes('"skeleton"') || !text.includes('"animations"')) continue
    const base = posixBase(file).replace(/\.json$/i, '').toLowerCase()
    const same = siblings.find(
      (atlas) => posixBase(atlas).replace(/\.atlas$/i, '').toLowerCase() === base
    )
    return { kind: 'spine', modelFile: file, atlasFile: same ?? siblings[0] }
  }
  return null
}

async function findModelCandidate(root: string): Promise<LocalModelCandidate> {
  const files = await collectFiles(root)
  const live2d = files.find((file) => /\.model3\.json$/i.test(file))
  if (live2d) return { kind: 'live2d', modelFile: live2d }
  const spine = await findSpineCandidate(root, files)
  if (spine) return spine
  throw new Error('没有找到模型：需要 .model3.json，或 Spine 的 .skel + .atlas + 贴图')
}

async function validateImage(root: string, file: string): Promise<void> {
  const target = safeJoin(root, file)
  const stat = await fs.stat(target).catch(() => null)
  if (!stat?.isFile() || stat.size === 0) {
    throw new Error('图片资源为空或不存在')
  }
}

interface StagedSource {
  root: string
  displayName: string
}

async function stageLocalSource(sourcePath: string): Promise<StagedSource> {
  const stat = await fs.stat(sourcePath)
  const tempRoot = join(modelsDir(), `.import-local-${randomUUID().slice(0, 8)}`)
  await fs.rm(tempRoot, { recursive: true, force: true })
  await fs.mkdir(tempRoot, { recursive: true })

  if (stat.isDirectory()) {
    await copyDirContents(sourcePath, tempRoot)
    return { root: tempRoot, displayName: basename(sourcePath) }
  }

  if (/\.(zip|r1999)$/i.test(sourcePath)) {
    try {
      new AdmZip(sourcePath).extractAllTo(tempRoot, true)
    } catch {
      await fs.rm(tempRoot, { recursive: true, force: true })
      throw new Error('压缩包解压失败，请确认是 zip 或站点导出的 .r1999 场景包')
    }
    return { root: tempRoot, displayName: basename(sourcePath, extname(sourcePath)) }
  }

  if (/\.(model3\.json|json|skel|atlas)$/i.test(sourcePath)) {
    await copyDirContents(dirname(sourcePath), tempRoot)
    const fileBase = basename(sourcePath, extname(sourcePath))
    return {
      root: tempRoot,
      displayName: /\.model3\.json$/i.test(sourcePath)
        ? basename(sourcePath).replace(/\.model3\.json$/i, '')
        : fileBase
    }
  }

  await fs.rm(tempRoot, { recursive: true, force: true })
  throw new Error('请选择 .model3.json、.skel、.atlas、模型文件夹、zip 或 .r1999 包')
}

function packMeta(
  pack: CharacterPack,
  entry: CharacterPackEntry,
  importedAt: number,
  modelFile: string,
  thumbnailFile?: string
): ModelMeta {
  const meta: ModelMeta = {
    id: entry.entryId,
    name: entry.name,
    kind: entry.type === 'image' ? 'image' : entry.kind,
    modelFile,
    importedAt,
    source: 'local',
    packId: pack.id,
    packSlug: pack.slug,
    packName: pack.name,
    skinId: entry.skinId,
    skinName: entry.skinLabel,
    variant: entry.type === 'image' ? entry.role : entry.variant
  }
  if (entry.type === 'model' && entry.atlasFile) meta.atlasFile = entry.atlasFile
  if (thumbnailFile) meta.thumbnailFile = thumbnailFile
  return meta
}

async function importPackEntry(
  pack: CharacterPack,
  entry: CharacterPackEntry,
  importedAt: number
): Promise<PackEntryOutcome> {
  const targetDir = join(modelsDir(), entry.entryId)

  if (entry.type === 'model') {
    const sources = new Map<string, string>()
    for (const rel of await listModelContentFiles(entry.sourceDir)) {
      sources.set(rel, safeJoin(entry.sourceDir, rel))
    }
    if (entry.thumbnail) sources.set(entry.thumbnail.file, entry.thumbnail.source)
    const contentHash = await hashContentFiles(
      [...sources.entries()].map(([rel, source]) => ({ rel, source }))
    )
    const existingMeta = await findModelMetaWithSameContent(targetDir, contentHash)
    if (existingMeta) return { info: toModelInfo(existingMeta), skipped: true }

    const tempDir = join(modelsDir(), `.import-pack-${randomUUID().slice(0, 8)}`)
    await fs.rm(tempDir, { recursive: true, force: true })
    await fs.mkdir(tempDir, { recursive: true })
    try {
      await copyDirContents(entry.sourceDir, tempDir)
      if (entry.kind === 'spine') {
        if (!entry.atlasFile) throw new Error('Spine 模型缺少 .atlas 文件')
        await validateSpineModel(tempDir, {
          kind: 'spine',
          modelFile: entry.modelFile,
          atlasFile: entry.atlasFile
        })
      } else {
        await validateModel(tempDir, entry.modelFile)
      }

      let thumbnailFile: string | undefined
      if (entry.thumbnail) {
        thumbnailFile = entry.thumbnail.file
        await fs.copyFile(entry.thumbnail.source, safeJoin(tempDir, thumbnailFile))
      }
      const meta = packMeta(pack, entry, importedAt, entry.modelFile, thumbnailFile)
      meta.contentHash = contentHash
      await fs.writeFile(join(tempDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8')
      await commitModel(tempDir, entry.entryId)
      return { info: toModelInfo(meta), skipped: false }
    } catch (error) {
      await fs.rm(tempDir, { recursive: true, force: true })
      throw error
    }
  }

  const contentHash = await hashContentFiles(
    entry.assets.map((asset) => ({ rel: asset.file, source: asset.source }))
  )
  const existingMeta = await findModelMetaWithSameContent(targetDir, contentHash)
  if (existingMeta) return { info: toModelInfo(existingMeta), skipped: true }

  const tempDir = join(modelsDir(), `.import-pack-${randomUUID().slice(0, 8)}`)
  await fs.rm(tempDir, { recursive: true, force: true })
  await fs.mkdir(tempDir, { recursive: true })
  try {
    for (const asset of entry.assets) {
      await fs.copyFile(asset.source, safeJoin(tempDir, asset.file))
    }
    await validateImage(tempDir, entry.cover.file)
    const meta = packMeta(pack, entry, importedAt, entry.cover.file, entry.thumbnail.file)
    meta.contentHash = contentHash
    await fs.writeFile(join(tempDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8')
    await commitModel(tempDir, entry.entryId)
    return { info: toModelInfo(meta), skipped: false }
  } catch (error) {
    await fs.rm(tempDir, { recursive: true, force: true })
    throw error
  }
}

interface PlannedCharacterPack {
  pack: CharacterPack
  entries: CharacterPackEntry[]
}

async function importPackEntries(
  planned: PlannedCharacterPack[],
  onProgress: ProgressCallback
): Promise<LocalImportOutcome> {
  const total = planned.reduce((sum, item) => sum + item.entries.length, 0)
  let stamp = Date.now() + total
  let completed = 0
  let skipped = 0
  const imported: ModelInfo[] = []
  for (const { pack, entries } of planned) {
    for (const entry of entries) {
      onProgress({
        stage: 'validate',
        current: completed,
        total,
        message:
          planned.length > 1
            ? `导入角色包 ${pack.name}（${completed + 1}/${total}）：${entry.name}`
            : `导入角色包 ${pack.name} ${completed + 1}/${total}：${entry.name}`
      })
      try {
        const outcome = await importPackEntry(pack, entry, stamp)
        imported.push(outcome.info)
        if (outcome.skipped) {
          skipped += 1
          console.log(`[pet] 跳过内容相同的素材：${entry.name}`)
        }
      } catch (error) {
        console.warn(`[pet] 角色包条目导入失败：${entry.name}`, error)
      }
      stamp -= 1
      completed += 1
    }
  }
  return { imported, skipped }
}

/**
 * 导入本地模型或 Casepet-resourse 角色包。
 * 普通模型返回 1 条；角色包会按皮肤/类型展开为多条（Live2D、Q 版、Spine、尤提姆、立绘）。
 */
export async function importLocalModels(
  sourcePath: string,
  onProgress: ProgressCallback
): Promise<LocalImportOutcome> {
  onProgress({
    stage: 'prepare',
    current: 0,
    total: 1,
    message: /\.(zip|r1999)$/i.test(sourcePath)
      ? `解压 ${basename(sourcePath)}…`
      : '准备本地模型 / 角色包…'
  })
  const staged = await stageLocalSource(sourcePath)
  const tempRoot = staged.root
  let committed = false

  try {
    onProgress({
      stage: 'prepare',
      current: 0,
      total: 1,
      message: '识别本地模型 / 角色包…'
    })

    const packRoots = await findCharacterPackRoots(tempRoot)
    if (packRoots.length) {
      const planned: PlannedCharacterPack[] = []
      for (const packRoot of packRoots) {
        const pack = await readCharacterPack(packRoot)
        if (!pack) continue
        const entries = await planCharacterPack(pack)
        if (entries.length) planned.push({ pack, entries })
      }
      if (planned.length) {
        const totalEntries = planned.reduce((sum, item) => sum + item.entries.length, 0)
        const packOutcome = await importPackEntries(planned, onProgress)
        const { imported, skipped } = packOutcome
        if (imported.length) {
          const importedPackCount = new Set(
            imported.map((info) => info.packSlug ?? info.packId).filter(Boolean)
          ).size
          const skippedSuffix = skipped ? `，跳过 ${skipped} 个相同素材` : ''
          const message =
            skipped >= imported.length
              ? `素材内容未变化，已跳过 ${skipped} 个模型 / 资源`
              : importedPackCount > 1
                ? `已导入 ${importedPackCount} 个角色包，共 ${imported.length} 个模型 / 资源${skippedSuffix}`
                : `${imported[0]?.packName ?? planned[0].pack.name}：${imported.length} 个模型 / 资源已就绪${skippedSuffix}`
          onProgress({
            stage: 'done',
            current: totalEntries,
            total: totalEntries,
            message
          })
          return packOutcome
        }
      }
    }

    const candidate: LocalModelCandidate = await findModelCandidate(tempRoot)
    const contentHash = await hashDirectoryContent(tempRoot)
    const existingMeta = await findModelByContentHash(modelsDir(), contentHash)
    if (existingMeta) {
      onProgress({
        stage: 'done',
        current: 1,
        total: 1,
        message: `素材内容未变化，已跳过：${existingMeta.name}`
      })
      return { imported: [toModelInfo(existingMeta)], skipped: 1 }
    }

    onProgress({
      stage: 'validate',
      current: 1,
      total: 1,
      message: candidate.kind === 'spine' ? '校验 Spine 模型…' : '校验 Live2D 模型…'
    })
    if (candidate.kind === 'spine') await validateSpineModel(tempRoot, candidate)
    else await validateModel(tempRoot, candidate.modelFile)

    let displayName = staged.displayName
    if (!displayName) {
      const dirName = posixDirname(candidate.modelFile)
      displayName = dirName ? posixBase(dirName) : '本地模型'
    }
    const name = displayName || '本地模型'
    const id = `local-${sanitizeId(name)}-${createHash('sha1')
      .update(`${sourcePath}:${Date.now()}`)
      .digest('hex')
      .slice(0, 6)}`
    const meta: ModelMeta = {
      id,
      name,
      kind: candidate.kind,
      modelFile: candidate.modelFile,
      importedAt: Date.now(),
      source: 'local',
      contentHash
    }
    if (candidate.atlasFile) meta.atlasFile = candidate.atlasFile
    await fs.writeFile(join(tempRoot, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8')
    await commitModel(tempRoot, id)
    committed = true
    onProgress({ stage: 'done', current: 1, total: 1, message: `${meta.name} 已就绪` })
    return { imported: [toModelInfo(meta)], skipped: 0 }
  } finally {
    if (!committed) await fs.rm(tempRoot, { recursive: true, force: true })
  }
}

interface BatchImportSummary {
  imported: ModelInfo[]
  failed: Array<{ source: string; error: string }>
  skipped: number
}

async function hasModelDirectly(dir: string): Promise<boolean> {
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch(() => [] as Array<{ name: string; isFile(): boolean }>)
  const files = entries.filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
  if (files.some((entry) => /\.model3\.json$/i.test(entry.name))) return true

  const atlases = files.filter((entry) => /\.atlas$/i.test(entry.name))
  const skeletons = files.filter((entry) => /\.skel$/i.test(entry.name))
  for (const skeleton of skeletons) {
    const base = skeleton.name.replace(/\.skel$/i, '').toLowerCase()
    if (atlases.some((atlas) => atlas.name.replace(/\.atlas$/i, '').toLowerCase() === base)) {
      return true
    }
  }
  return skeletons.length > 0 && atlases.length === 1
}

async function collectModelRoots(
  root: string,
  depth = 0,
  out: string[] = []
): Promise<string[]> {
  if (depth > 8) return out
  if (await isCharacterPackRoot(root)) {
    out.push(root)
    return out
  }
  if (await hasModelDirectly(root)) {
    out.push(root)
    return out
  }
  const entries = await fs
    .readdir(root, { withFileTypes: true })
    .catch(() => [] as Array<{ name: string; isDirectory(): boolean }>)
  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      entry.name.startsWith('.') ||
      entry.name === '__MACOSX' ||
      entry.name === 'node_modules'
    ) {
      continue
    }
    await collectModelRoots(join(root, entry.name), depth + 1, out)
  }
  return out
}

export async function importLocalBatchFolder(
  root: string,
  onProgress: ProgressCallback
): Promise<BatchImportSummary> {
  const modelRoots = await collectModelRoots(root)
  if (!modelRoots.length) {
    throw new Error('所选文件夹中没有找到 Live2D / Spine 模型')
  }
  const imported: ModelInfo[] = []
  const seenIds = new Set<string>()
  const failed: Array<{ source: string; error: string }> = []
  let skipped = 0
  for (let index = 0; index < modelRoots.length; index++) {
    const dir = modelRoots[index]
    onProgress({
      stage: 'prepare',
      current: index,
      total: modelRoots.length,
      message: `批量导入 ${index + 1}/${modelRoots.length}：${basename(dir)}`
    })
    try {
      const outcome = await importLocalModels(dir, onProgress)
      for (const info of outcome.imported) {
        if (!seenIds.has(info.id)) {
          seenIds.add(info.id)
          imported.push(info)
        }
      }
      skipped += outcome.skipped
    } catch (error) {
      failed.push({ source: dir, error: errorText(error) })
    }
  }
  return { imported, failed, skipped }
}

export async function importLocalBatchFiles(
  paths: string[],
  onProgress: ProgressCallback
): Promise<BatchImportSummary> {
  const imported: ModelInfo[] = []
  const seenIds = new Set<string>()
  const failed: Array<{ source: string; error: string }> = []
  let skipped = 0
  for (let index = 0; index < paths.length; index++) {
    const source = paths[index]
    onProgress({
      stage: 'prepare',
      current: index,
      total: paths.length,
      message: `批量导入 ${index + 1}/${paths.length}：${basename(source)}`
    })
    try {
      const outcome = await importLocalModels(source, onProgress)
      for (const info of outcome.imported) {
        if (!seenIds.has(info.id)) {
          seenIds.add(info.id)
          imported.push(info)
        }
      }
      skipped += outcome.skipped
    } catch (error) {
      failed.push({ source, error: errorText(error) })
    }
  }
  return { imported, failed, skipped }
}
