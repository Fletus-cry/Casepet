import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import {
  BUILTIN_WALLPAPER_REGISTRY,
  createDefaultDynamicWallpaper,
  findWallpaperImage
} from '../src/shared/wallpapers'
import {
  buildLivelyPackage,
  createBrowserConfig
} from '../src/main/lively-package'

const templateDir = resolve('resources/lively')
const wallpaperDir = resolve('resources/wallpapers')
const registry = BUILTIN_WALLPAPER_REGISTRY

function resolveImagePath(id: string): string | null {
  const image = findWallpaperImage(registry, id)
  return image ? join(wallpaperDir, image.file) : null
}

test('生成 Lively Web 壁纸包：类型 1、入口、配置与图片齐全', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-lively-package-'))
  const outputDir = join(dir, 'CasepetDynamicWallpaper')
  try {
    const built = await buildLivelyPackage({
      config: createDefaultDynamicWallpaper(),
      outputDir,
      templateDir,
      registry,
      resolveImagePath,
      generatedAt: new Date('2026-06-01T04:00:00.000Z')
    })

    const info = JSON.parse(await fs.readFile(built.infoPath, 'utf8')) as Record<
      string,
      unknown
    >
    assert.equal(info.Type, 1)
    assert.equal(info.FileName, 'index.html')
    assert.match(String(info.Thumbnail), /^assets\/images\//)

    const properties = JSON.parse(
      await fs.readFile(built.propertiesPath, 'utf8')
    ) as Array<{ name: string }>
    assert.ok(Array.isArray(properties))
    assert.equal(properties.filter((item) => item.name.startsWith('slotTime_')).length, 4)

    const script = await fs.readFile(built.configPath, 'utf8')
    const browser = JSON.parse(
      script.slice(script.indexOf('{'), script.lastIndexOf('}') + 1)
    ) as {
      transitionMs: number
      slots: Array<{ id: string; time: string; image: string; src: string }>
      images: Record<string, string>
    }
    assert.equal(browser.transitionMs, 4000)
    assert.deepEqual(
      browser.slots.map((slot) => slot.time),
      ['05:30', '11:00', '17:30', '20:30']
    )
    assert.equal(browser.slots[1].image, 'wave-rain')
    for (const slot of browser.slots) {
      const stat = await fs.stat(join(outputDir, slot.src))
      assert.ok(stat.size > 0, `${slot.src} should be copied`)
    }

    const indexHtml = await fs.readFile(built.indexPath, 'utf8')
    assert.match(indexHtml, /assets\/js\/wallpaper-config\.js/)
    assert.match(indexHtml, /assets\/js\/wallpaper\.js/)
    assert.match(indexHtml, /assets\/css\/wallpaper\.css/)
    const wallpaperScript = await fs.readFile(
      join(outputDir, 'assets', 'js', 'wallpaper.js'),
      'utf8'
    )
    assert.match(wallpaperScript, /visibilitychange/)
    const css = await fs.readFile(
      join(outputDir, 'assets', 'css', 'wallpaper.css'),
      'utf8'
    )
    assert.match(css, /object-fit:\s*cover/)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('任意 5 个 slot 会生成 5 条时段属性并复制全部引用图片', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-lively-package-'))
  const outputDir = join(dir, 'CasepetDynamicWallpaper')
  try {
    const config = createDefaultDynamicWallpaper()
    config.slots = [
      { id: 'a', label: '凌晨', time: '00:30', image: 'garden-night' },
      { id: 'b', label: '清晨', time: '06:00', image: 'garden-morning' },
      { id: 'c', label: '白天', time: '11:00', image: 'garden-day' },
      { id: 'd', label: '黄昏', time: '18:00', image: 'garden-dusk' },
      { id: 'e', label: '深夜', time: '23:30', image: 'garden-night' }
    ]
    const built = await buildLivelyPackage({
      config,
      outputDir,
      templateDir,
      registry,
      resolveImagePath,
      generatedAt: new Date('2026-06-01T04:00:00.000Z')
    })
    const browser = createBrowserConfig(
      config,
      new Date('2026-06-01T04:00:00.000Z'),
      registry
    )
    assert.equal(browser.slots.length, 5)
    assert.equal(Object.keys(browser.images).length, 4)
    for (const slot of browser.slots) {
      const stat = await fs.stat(join(outputDir, slot.src))
      assert.ok(stat.size > 0)
    }
    const properties = JSON.parse(
      await fs.readFile(built.propertiesPath, 'utf8')
    ) as Array<{ name: string; value: string }>
    const slotProps = properties.filter((item) => item.name.startsWith('slotTime_'))
    assert.equal(slotProps.length, 5)
    assert.deepEqual(
      slotProps.map((item) => item.value),
      ['00:30', '06:00', '11:00', '18:00', '23:30']
    )
    assert.equal(built.referencedWallpaperIds.length, 4)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('静态组只有 1 个 slot 时也能导出', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-lively-package-'))
  const outputDir = join(dir, 'CasepetDynamicWallpaper')
  const group = registry.groups.find((item) => item.id === 'spinning-wheel-2')
  assert.ok(group)
  try {
    const config = createDefaultDynamicWallpaper()
    config.slots = group.slots.map((slot) => ({ ...slot }))
    const built = await buildLivelyPackage({
      config,
      outputDir,
      templateDir,
      registry,
      resolveImagePath,
      generatedAt: new Date('2026-06-01T04:00:00.000Z')
    })
    const browser = createBrowserConfig(
      config,
      new Date('2026-06-01T04:00:00.000Z'),
      registry
    )
    assert.equal(browser.slots.length, 1)
    assert.equal(browser.slots[0].image, 'spinning-wheel-2')
    await fs.access(join(outputDir, 'assets', 'images', '10-spinning-wheel-2.png'))
    const properties = JSON.parse(
      await fs.readFile(built.propertiesPath, 'utf8')
    ) as Array<{ name: string }>
    assert.equal(properties.filter((item) => item.name.startsWith('slotTime_')).length, 1)
    assert.equal(built.previewWallpaperId, 'spinning-wheel-2')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('自定义映射与独立图静态模式会写入生成配置且不进入轮换', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-lively-package-'))
  const outputDir = join(dir, 'CasepetDynamicWallpaper')
  try {
    const config = createDefaultDynamicWallpaper()
    config.slots = config.slots.map((slot) =>
      slot.id === 'wave-rain' ? { ...slot, image: 'garden-day' } : slot
    )
    config.standaloneMode = 'spinning-wheel-1'
    config.transitionMs = 2500

    const built = await buildLivelyPackage({
      config,
      outputDir,
      templateDir,
      registry,
      resolveImagePath,
      generatedAt: new Date('2026-06-01T04:00:00.000Z')
    })
    const browser = createBrowserConfig(
      config,
      new Date('2026-06-01T04:00:00.000Z'),
      registry
    )
    assert.equal(browser.slots[1].image, 'garden-day')
    assert.equal(browser.slots[1].src, 'assets/images/06-garden-day.png')
    assert.equal(browser.standaloneSrc, 'assets/images/09-spinning-wheel-1.png')
    assert.equal(
      browser.slots.some((slot) => slot.image.startsWith('spinning-wheel')),
      false
    )
    await fs.access(join(outputDir, 'assets', 'images', '09-spinning-wheel-1.png'))
    assert.equal(built.previewWallpaperId, 'spinning-wheel-1')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('模板缺失时生成失败并给出明确错误', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-lively-package-'))
  try {
    await assert.rejects(
      buildLivelyPackage({
        config: createDefaultDynamicWallpaper(),
        outputDir: join(dir, 'out'),
        templateDir: join(dir, 'missing-template'),
        registry,
        resolveImagePath
      }),
      /Lively 壁纸模板缺失/
    )
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
