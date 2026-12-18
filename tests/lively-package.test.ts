import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { createDefaultDynamicWallpaper } from '../src/shared/wallpapers'
import {
  buildLivelyPackage,
  createBrowserConfig
} from '../src/main/lively-package'

const templateDir = resolve('resources/lively')
const wallpaperDir = resolve('resources/wallpapers')

test('生成 Lively Web 壁纸包：类型 1、入口、配置与图片齐全', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-lively-package-'))
  const outputDir = join(dir, 'CasepetDynamicWallpaper')
  try {
    const built = await buildLivelyPackage({
      config: createDefaultDynamicWallpaper(),
      outputDir,
      templateDir,
      wallpaperDir,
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
    ) as unknown[]
    assert.ok(Array.isArray(properties))
    assert.ok(properties.length >= 1)

    const script = await fs.readFile(built.configPath, 'utf8')
    const browser = JSON.parse(
      script.slice(script.indexOf('{'), script.lastIndexOf('}') + 1)
    ) as {
      transitionMs: number
      slots: Array<{ id: string; time: string; wallpaperId: string; src: string }>
      images: Record<string, string>
    }
    assert.equal(browser.transitionMs, 4000)
    assert.deepEqual(
      browser.slots.map((slot) => slot.time),
      ['05:30', '11:00', '17:30', '20:30']
    )
    assert.equal(browser.slots[1].wallpaperId, 'wave-rain')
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

test('自定义映射与独立图静态模式会写入生成配置且不进入轮换', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-lively-package-'))
  const outputDir = join(dir, 'CasepetDynamicWallpaper')
  try {
    const config = createDefaultDynamicWallpaper()
    config.slots = config.slots.map((slot) =>
      slot.id === 'day' ? { ...slot, wallpaperId: 'garden-day' } : slot
    )
    config.standaloneMode = 'spinning-wheel-1'
    config.transitionMs = 2500

    const built = await buildLivelyPackage({
      config,
      outputDir,
      templateDir,
      wallpaperDir,
      generatedAt: new Date('2026-06-01T04:00:00.000Z')
    })
    const browser = createBrowserConfig(config, new Date('2026-06-01T04:00:00.000Z'))
    assert.equal(browser.slots[1].wallpaperId, 'garden-day')
    assert.equal(browser.slots[1].src, 'assets/images/06-garden-day.png')
    assert.equal(browser.standaloneSrc, 'assets/images/09-spinning-wheel-1.png')
    assert.equal(
      browser.slots.some((slot) => slot.wallpaperId.startsWith('spinning-wheel')),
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
        wallpaperDir
      }),
      /Lively 壁纸模板缺失/
    )
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
