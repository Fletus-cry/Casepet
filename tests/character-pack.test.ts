import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  findCharacterPackRoot,
  isCharacterPackRoot,
  planCharacterPack,
  readCharacterPack
} from '../src/main/character-pack'

async function writeFile(root: string, rel: string, content = 'x'): Promise<void> {
  const target = join(root, rel)
  await fs.mkdir(join(target, '..'), { recursive: true })
  await fs.writeFile(target, content)
}

async function createPack(): Promise<string> {
  const root = await fs.mkdtemp(join(tmpdir(), 'casepet-pack-'))
  const pack = join(root, 'x')
  await writeFile(
    pack,
    'character.json',
    JSON.stringify({
      slug: 'x',
      id: '3010',
      name_zh: 'X',
      name_en: 'X',
      skins: [
        { id: '301001', slug: 'default', zh: '默认', en: 'Default' },
        {
          id: '301002',
          slug: 'genius-of-useless-inventions',
          zh: '“无用”的天才',
          en: 'Genius of Useless Inventions'
        }
      ]
    })
  )
  for (const skin of ['301001', '301002']) {
    await writeFile(pack, `images/avatar/${skin}_skin.webp`)
    await writeFile(pack, `images/illustration/${skin}_skin.webp`)
    await writeFile(pack, `images/portrait/${skin}_skin.webp`)
    await writeFile(pack, `models/live2d/${skin}/${skin}.model3.json`, '{}')
    await writeFile(pack, `models/live2d/${skin}/${skin}.moc3`, 'MOC3')
    await writeFile(pack, `models/live2d/${skin}/textures/${skin}_x.webp`)
    await writeFile(pack, `models/chibi/${skin}/${skin}.skel`)
    await writeFile(pack, `models/chibi/${skin}/${skin}.atlas`)
    await writeFile(pack, `models/chibi/${skin}/${skin}.webp`)
  }
  await writeFile(pack, 'models/spine/301001/301001.skel')
  await writeFile(pack, 'models/spine/301001/301001.atlas')
  await writeFile(pack, 'models/spine/301001/301001.webp')
  await writeFile(pack, 'models/udimo/301001/301001.skel')
  await writeFile(pack, 'models/udimo/301001/301001.atlas')
  await writeFile(pack, 'models/udimo/301001/301001.webp')
  await writeFile(pack, 'signature/3010_x.webp')
  return root
}

test('识别 zip 解压后的单层角色包目录', async () => {
  const root = await createPack()
  try {
    assert.equal(await findCharacterPackRoot(root), join(root, 'x'))
    assert.equal(await isCharacterPackRoot(root), false)
    assert.equal(await isCharacterPackRoot(join(root, 'x')), true)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('生成多模型与皮肤立绘导入计划', async () => {
  const root = await createPack()
  try {
    const packRoot = await findCharacterPackRoot(root)
    assert.ok(packRoot)
    const pack = await readCharacterPack(packRoot)
    assert.ok(pack)
    assert.equal(pack.name, 'X')
    assert.equal(pack.skins.length, 2)

    const entries = await planCharacterPack(pack)
    assert.equal(entries.length, 8)

    const models = entries.filter((entry) => entry.type === 'model')
    assert.equal(models.length, 6)
    assert.deepEqual(
      models.map((entry) => entry.name),
      [
        'X · 默认 · Live2D',
        'X · 默认 · Q版',
        'X · 默认 · Spine',
        'X · 默认 · 尤提姆',
        'X · “无用”的天才 · Live2D',
        'X · “无用”的天才 · Q版'
      ]
    )
    const live2d = models[0]
    assert.equal(live2d.type, 'model')
    assert.equal(live2d.kind, 'live2d')
    assert.equal(live2d.modelFile, '301001.model3.json')
    assert.equal(
      live2d.thumbnail?.file,
      'avatar.webp',
      '模型条目应带皮肤头像作为缩略图'
    )
    const udimo = models[3]
    assert.equal(udimo.type, 'model')
    assert.equal(udimo.kind, 'spine')
    assert.equal(udimo.atlasFile, '301001.atlas')

    const images = entries.filter((entry) => entry.type === 'image')
    assert.equal(images.length, 2)
    const defaultImage = images[0]
    assert.equal(defaultImage.type, 'image')
    assert.equal(defaultImage.name, 'X · 默认 · 立绘')
    assert.equal(defaultImage.cover.file, 'illustration.webp')
    assert.ok(defaultImage.assets.some((asset) => asset.file === 'avatar.webp'))
    assert.ok(defaultImage.assets.some((asset) => asset.file === 'signature.webp'))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('普通模型目录不会被误判为角色包', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'casepet-model-'))
  try {
    await writeFile(root, 'model/301001.model3.json', '{}')
    await writeFile(root, 'model/301001.moc3', 'MOC3')
    assert.equal(await findCharacterPackRoot(root), null)
    assert.equal(await isCharacterPackRoot(root), false)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
