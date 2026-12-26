import { test } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  findModelByContentHash,
  findModelMetaWithSameContent,
  hashContentFiles,
  hashDirectoryContent,
  readModelMeta
} from '../src/main/model-content'
import type { ModelMeta } from '../src/shared/types'

async function tempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(join(tmpdir(), prefix))
}

async function writeFile(root: string, rel: string, content: string): Promise<string> {
  const target = join(root, rel)
  await fs.mkdir(dirname(target), { recursive: true })
  await fs.writeFile(target, content, 'utf8')
  return target
}

function metaFor(id: string, name = id, extra: Partial<ModelMeta> = {}): ModelMeta {
  return {
    id,
    name,
    modelFile: 'model.model3.json',
    importedAt: 123,
    source: 'local',
    ...extra
  }
}

test('内容相同时忽略文件时间、meta.json 与系统杂项文件', async () => {
  const root = await tempDir('casepet-content-')
  try {
    const a = join(root, 'a')
    const b = join(root, 'b')
    const aModel = await writeFile(a, 'model.model3.json', '{"Name":"Same"}')
    await writeFile(a, 'textures/tex.png', 'PNG-BYTES')
    await writeFile(a, 'meta.json', JSON.stringify(metaFor('a', '旧名称')))
    await writeFile(a, '.DS_Store', 'mac-junk')

    const bModel = await writeFile(b, 'model.model3.json', '{"Name":"Same"}')
    await writeFile(b, 'textures/tex.png', 'PNG-BYTES')
    await writeFile(
      b,
      'meta.json',
      JSON.stringify(metaFor('b', '新名称', { importedAt: 999, source: 'remote' }))
    )
    await writeFile(b, 'Thumbs.db', 'windows-junk')
    await writeFile(b, 'desktop.ini', 'ini')

    await fs.utimes(aModel, new Date('2030-01-01T00:00:00Z'), new Date('2030-01-01T00:00:00Z'))
    await fs.utimes(bModel, new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'))
    await fs.utimes(
      join(b, 'textures/tex.png'),
      new Date('2021-02-02T00:00:00Z'),
      new Date('2021-02-02T00:00:00Z')
    )

    assert.equal(await hashDirectoryContent(a), await hashDirectoryContent(b))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('文件内容或相对路径变化时内容指纹变化', async () => {
  const root = await tempDir('casepet-content-change-')
  try {
    const base = join(root, 'base')
    await writeFile(base, 'model.model3.json', '{"Name":"A"}')
    await writeFile(base, 'textures/tex.png', 'TEX-A')
    const baseHash = await hashDirectoryContent(base)

    const changedBytes = join(root, 'changed-bytes')
    await writeFile(changedBytes, 'model.model3.json', '{"Name":"A"}')
    await writeFile(changedBytes, 'textures/tex.png', 'TEX-B')
    assert.notEqual(await hashDirectoryContent(changedBytes), baseHash)

    const renamed = join(root, 'renamed')
    await writeFile(renamed, 'model.model3.json', '{"Name":"A"}')
    await writeFile(renamed, 'textures/other.png', 'TEX-A')
    assert.notEqual(await hashDirectoryContent(renamed), baseHash)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('hashContentFiles 支持同一相对路径由后者覆盖（缩略图覆盖场景）', async () => {
  const root = await tempDir('casepet-content-override-')
  try {
    const original = await writeFile(root, 'original.png', 'ORIGINAL')
    const override = await writeFile(root, 'override.png', 'OVERRIDE')
    const replaced = await hashContentFiles([{ rel: 'avatar.png', source: override }])
    const merged = await hashContentFiles([
      { rel: 'avatar.png', source: original },
      { rel: 'avatar.png', source: override }
    ])
    assert.equal(merged, replaced)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('指定目录内容相同时复用已有 meta 与名称，并缓存指纹', async () => {
  const root = await tempDir('casepet-content-meta-')
  try {
    const existing = join(root, 'existing')
    const source = join(root, 'source')
    await writeFile(existing, 'model.model3.json', '{"Name":"A"}')
    await writeFile(existing, 'textures/tex.png', 'TEX')
    await writeFile(existing, 'meta.json', JSON.stringify(metaFor('existing', '用户改名')))

    await writeFile(source, 'model.model3.json', '{"Name":"A"}')
    await writeFile(source, 'textures/tex.png', 'TEX')
    await writeFile(source, 'meta.json', JSON.stringify(metaFor('source', '另一个名称')))
    const sourceModel = join(source, 'model.model3.json')
    await fs.utimes(sourceModel, new Date('2019-01-01'), new Date('2019-01-01'))

    const sourceHash = await hashDirectoryContent(source)
    const matched = await findModelMetaWithSameContent(existing, sourceHash)
    assert.ok(matched)
    assert.equal(matched.id, 'existing')
    assert.equal(matched.name, '用户改名')
    assert.equal(matched.importedAt, 123)
    assert.equal(matched.contentHash, sourceHash)

    const cached = await readModelMeta(existing)
    assert.equal(cached?.contentHash, sourceHash)
    assert.equal(cached?.name, '用户改名')

    await fs.utimes(join(existing, 'textures/tex.png'), new Date('2018-01-01'), new Date('2018-01-01'))
    assert.ok(await findModelMetaWithSameContent(existing, sourceHash))

    await fs.writeFile(join(existing, 'textures/tex.png'), 'TEX-CHANGED', 'utf8')
    assert.equal(await findModelMetaWithSameContent(existing, sourceHash), null)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('跨已有模型按内容查找，不依赖随机 ID，并能识别被外部修改的模型', async () => {
  const root = await tempDir('casepet-content-scan-')
  try {
    const modelsRoot = join(root, 'models')
    const a = join(modelsRoot, 'local-A-old-id')
    const b = join(modelsRoot, 'local-B-old-id')
    await writeFile(a, 'model.model3.json', '{"Name":"A"}')
    await writeFile(a, 'textures/tex.png', 'TEX-A')
    await writeFile(a, 'meta.json', JSON.stringify(metaFor('local-A-old-id', '甲')))
    await writeFile(b, 'model.model3.json', '{"Name":"B"}')
    await writeFile(b, 'textures/tex.png', 'TEX-B')
    await writeFile(b, 'meta.json', JSON.stringify(metaFor('local-B-old-id', '乙')))

    const duplicate = join(root, 'duplicate-source')
    await writeFile(duplicate, 'model.model3.json', '{"Name":"A"}')
    await writeFile(duplicate, 'textures/tex.png', 'TEX-A')
    const duplicateModel = join(duplicate, 'model.model3.json')
    await fs.utimes(duplicateModel, new Date('2017-05-05'), new Date('2017-05-05'))

    const hashA = await hashDirectoryContent(a)
    const hashDuplicate = await hashDirectoryContent(duplicate)
    assert.equal(hashDuplicate, hashA)

    const found = await findModelByContentHash(modelsRoot, hashDuplicate)
    assert.equal(found?.id, 'local-A-old-id')
    assert.equal(found?.name, '甲')
    assert.equal((await readModelMeta(a))?.contentHash, hashA)

    const hashB = await hashDirectoryContent(b)
    assert.equal((await findModelByContentHash(modelsRoot, hashB))?.id, 'local-B-old-id')

    await fs.writeFile(join(a, 'textures/tex.png'), 'TEX-A-EDIT', 'utf8')
    assert.equal(await findModelByContentHash(modelsRoot, hashA), null)
    assert.equal((await readModelMeta(a))?.contentHash, await hashDirectoryContent(a))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
