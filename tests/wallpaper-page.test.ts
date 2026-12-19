import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import {
  createDefaultDynamicWallpaper,
  findWallpaper
} from '../src/shared/wallpapers'
import {
  createWallpaperPageConfig,
  renderWallpaperPageConfigScript,
  wallpaperImageUrl,
  wallpaperPageUrl
} from '../src/main/wallpaper-page'

test('内部宿主页面配置直接复用 wallpaper:// 图片，不复制资源', () => {
  const config = createDefaultDynamicWallpaper()
  const page = createWallpaperPageConfig(
    config,
    new Date('2026-06-01T04:00:00.000Z')
  )

  assert.equal(page.transitionMs, 4000)
  assert.equal(page.timezone, 'system')
  assert.deepEqual(
    page.slots.map((slot) => slot.time),
    ['05:30', '11:00', '17:30', '20:30']
  )
  assert.equal(page.slots[0].src, wallpaperImageUrl('wave-morning'))
  assert.equal(page.slots[0].src, 'wallpaper://local/wave-morning')
  assert.equal(page.standaloneSrc, null)
  for (const slot of page.slots) {
    assert.ok(findWallpaper(slot.wallpaperId), `${slot.wallpaperId} 应存在于目录`)
    assert.equal(page.images[slot.wallpaperId], slot.src)
  }
})

test('独立图静态模式与自定义映射会进入页面配置', () => {
  const config = createDefaultDynamicWallpaper()
  config.transitionMs = 2500
  config.timezone = 'Asia/Shanghai'
  config.standaloneMode = 'spinning-wheel-1'
  config.slots = config.slots.map((slot) =>
    slot.id === 'day' ? { ...slot, wallpaperId: 'garden-day' } : slot
  )

  const page = createWallpaperPageConfig(config, new Date('2026-06-01T04:00:00.000Z'))
  assert.equal(page.transitionMs, 2500)
  assert.equal(page.timezone, 'Asia/Shanghai')
  assert.equal(page.standaloneMode, 'spinning-wheel-1')
  assert.equal(page.standaloneSrc, 'wallpaper://local/spinning-wheel-1')
  assert.equal(page.slots[1].wallpaperId, 'garden-day')
  assert.equal(page.slots[1].src, 'wallpaper://local/garden-day')
})

test('生成的配置脚本可被壁纸页面直接执行', () => {
  const script = renderWallpaperPageConfigScript(createDefaultDynamicWallpaper())
  assert.match(script, /^\/\/ 由 Casepet 动态生成/)
  assert.match(script, /window\.CASEPET_WALLPAPER_CONFIG = \{/)
  const json = script.slice(script.indexOf('{'), script.lastIndexOf('}') + 1)
  const parsed = JSON.parse(json) as { slots: Array<{ src: string }> }
  assert.equal(parsed.slots.length, 4)
  assert.ok(parsed.slots.every((slot) => slot.src.startsWith('wallpaper://local/')))
})

test('页面地址带缓存键且使用自定义协议', () => {
  assert.equal(
    wallpaperPageUrl(123),
    'casepet-wallpaper://wallpaper/index.html?t=123'
  )
})

test('壁纸运行时提供宿主热更新与唤醒刷新入口', async () => {
  const script = await fs.readFile(
    resolve('resources/lively/assets/js/wallpaper.js'),
    'utf8'
  )
  assert.match(script, /applyConfig:\s*function/)
  assert.match(script, /refresh:\s*function/)
  assert.match(script, /__casepetWallpaper/)
})
