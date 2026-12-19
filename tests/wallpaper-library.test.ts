import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import {
  listPackDirs,
  scanWallpaperManifestDirs,
  watchWallpaperDirectories
} from '../src/main/wallpaper-library'

async function writeJson(path: string, value: unknown): Promise<void> {
  await fs.mkdir(dirname(path), { recursive: true })
  await fs.writeFile(path, JSON.stringify(value), 'utf8')
}

async function writeImages(dir: string, names: readonly string[]): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
  for (const name of names) {
    await fs.writeFile(join(dir, name), 'png', 'utf8')
  }
}

function staticPack(id: string, name: string, labels: readonly string[]) {
  return {
    groups: [
      {
        id,
        name,
        mode: 'static',
        category: '测试静态',
        slots: labels.map((label, index) => ({
          id: `${id}-${index + 1}`,
          label,
          file: `images/${id}-${index + 1}.png`
        }))
      }
    ]
  }
}

test('重新扫描目录即可看到新增/修改/删除的壁纸包，无需重启', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'casepet-wallpaper-library-'))
  const userDir = join(root, 'wallpapers')
  try {
    await writeImages(userDir, ['root.png'])
    await writeJson(join(userDir, 'manifest.json'), staticPack('root', '根目录包', ['唯一']))

    const first = scanWallpaperManifestDirs([userDir], userDir)
    assert.deepEqual(first.registry.images.map((image) => image.id), ['root-1'])

    // 新增 pack
    const packDir = join(userDir, 'packs', 'demo')
    await writeImages(join(packDir, 'images'), ['demo-1.png', 'demo-2.png'])
    await writeJson(join(packDir, 'manifest.json'), staticPack('demo', '演示包', ['一', '二']))
    assert.deepEqual(listPackDirs(userDir), [packDir])

    const dirs = [userDir, ...listPackDirs(userDir)]
    const second = scanWallpaperManifestDirs(dirs, userDir)
    assert.equal(second.registry.images.length, 3)
    const demo = second.registry.groups.find((group) => group.id === 'demo')
    assert.ok(demo)
    assert.equal(demo.mode, 'static')
    assert.deepEqual(
      demo.slots.map((slot) => slot.label),
      ['一', '二']
    )
    assert.deepEqual(
      second.registry.images.slice(1).map((image) => image.name),
      ['演示包 · 一', '演示包 · 二']
    )
    assert.ok(second.paths.get('demo-2')?.endsWith(join('demo', 'images', 'demo-2.png')))

    // 修改 pack：新增第三个 slot
    await writeImages(join(packDir, 'images'), ['demo-3.png'])
    await writeJson(join(packDir, 'manifest.json'), staticPack('demo', '演示包', ['一', '二', '三']))
    const third = scanWallpaperManifestDirs(dirs, userDir)
    assert.equal(third.registry.images.length, 4)

    // 删除 pack
    await fs.rm(packDir, { recursive: true, force: true })
    const fourth = scanWallpaperManifestDirs(dirs, userDir)
    assert.deepEqual(fourth.registry.images.map((image) => image.id), ['root-1'])
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('文件监听在 pack 新增时防抖触发刷新通知', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'casepet-wallpaper-watch-'))
  const userDir = join(root, 'wallpapers')
  const packsDir = join(userDir, 'packs')
  try {
    await fs.mkdir(packsDir, { recursive: true })
    let changes = 0
    let resolveChange: (() => void) | null = null
    const changed = new Promise<void>((resolve) => {
      resolveChange = resolve
    })
    const watcher = watchWallpaperDirectories(
      () => [userDir, packsDir],
      () => {
        changes += 1
        resolveChange?.()
      },
      60
    )
    try {
      // 等 fs.watch 就绪后再写入，避免极少数平台上丢事件。
      await new Promise((resolve) => setTimeout(resolve, 80))
      const packDir = join(packsDir, 'new-pack')
      await writeImages(join(packDir, 'images'), ['a.png', 'b.png'])
      await writeJson(join(packDir, 'manifest.json'), staticPack('new-pack', '新包', ['A', 'B']))
      await Promise.race([
        changed,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('等待壁纸库监听事件超时')), 5000)
        )
      ])
      assert.ok(changes >= 1)
    } finally {
      watcher.close()
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
