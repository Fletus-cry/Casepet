import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import {
  BUILTIN_WALLPAPER_REGISTRY,
  createDefaultDynamicWallpaper,
  findWallpaperImage
} from '../src/shared/wallpapers'
import {
  createWallpaperPageConfig,
  renderWallpaperPageConfigScript,
  wallpaperImageUrl,
  wallpaperPageUrl
} from '../src/main/wallpaper-page'

const registry = BUILTIN_WALLPAPER_REGISTRY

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
  assert.equal(page.slots[0].image, 'wave-morning')
  assert.equal(page.slots[0].src, wallpaperImageUrl('wave-morning'))
  assert.equal(page.slots[0].src, 'wallpaper://local/wave-morning')
  assert.equal(page.standaloneSrc, null)
  for (const slot of page.slots) {
    assert.ok(findWallpaperImage(registry, slot.image), `${slot.image} 应存在于 registry`)
    assert.equal(page.images[slot.image], slot.src)
  }
})

test('任意 N 个 slot（含 5 个）都会完整进入页面配置', () => {
  const config = createDefaultDynamicWallpaper()
  config.slots = [
    { id: 's1', label: '凌晨', time: '00:30', image: 'garden-night' },
    { id: 's2', label: '清晨', time: '06:00', image: 'garden-morning' },
    { id: 's3', label: '白天', time: '11:00', image: 'garden-day' },
    { id: 's4', label: '黄昏', time: '18:00', image: 'garden-dusk' },
    { id: 's5', label: '深夜', time: '23:30', image: 'garden-night' }
  ]
  const page = createWallpaperPageConfig(config, new Date('2026-06-01T04:00:00.000Z'))
  assert.equal(page.slots.length, 5)
  assert.deepEqual(
    page.slots.map((slot) => slot.image),
    ['garden-night', 'garden-morning', 'garden-day', 'garden-dusk', 'garden-night']
  )
  assert.equal(Object.keys(page.images).length, 4)
  for (const slot of page.slots) assert.ok(slot.src.startsWith('wallpaper://local/'))
})

test('静态组只有一个 slot 时页面配置也只有一张图', () => {
  const group = registry.groups.find((item) => item.id === 'spinning-wheel-2')
  assert.ok(group)
  const config = createDefaultDynamicWallpaper()
  config.slots = group.slots.map((slot) => ({ ...slot }))
  const page = createWallpaperPageConfig(config, new Date('2026-06-01T04:00:00.000Z'))
  assert.equal(page.slots.length, 1)
  assert.equal(page.slots[0].src, 'wallpaper://local/spinning-wheel-2')
})

test('独立图静态模式与自定义映射会进入页面配置', () => {
  const config = createDefaultDynamicWallpaper()
  config.transitionMs = 2500
  config.timezone = 'Asia/Shanghai'
  config.standaloneMode = 'spinning-wheel-1'
  config.slots = config.slots.map((slot) =>
    slot.id === 'wave-rain' ? { ...slot, image: 'garden-day' } : slot
  )

  const page = createWallpaperPageConfig(config, new Date('2026-06-01T04:00:00.000Z'))
  assert.equal(page.transitionMs, 2500)
  assert.equal(page.timezone, 'Asia/Shanghai')
  assert.equal(page.standaloneMode, 'spinning-wheel-1')
  assert.equal(page.standaloneSrc, 'wallpaper://local/spinning-wheel-1')
  assert.equal(page.slots[1].image, 'garden-day')
  assert.equal(page.slots[1].src, 'wallpaper://local/garden-day')
})

test('生成的配置脚本可被壁纸页面直接执行，且长度跟随 slot 数', () => {
  const config = createDefaultDynamicWallpaper()
  config.slots = config.slots.slice(0, 2)
  const script = renderWallpaperPageConfigScript(config)
  assert.match(script, /^\/\/ 由 Casepet 动态生成/)
  assert.match(script, /window\.CASEPET_WALLPAPER_CONFIG = \{/)
  const json = script.slice(script.indexOf('{'), script.lastIndexOf('}') + 1)
  const parsed = JSON.parse(json) as { slots: Array<{ src: string }> }
  assert.equal(parsed.slots.length, 2)
  assert.ok(parsed.slots.every((slot) => slot.src.startsWith('wallpaper://local/')))
})

test('页面地址带缓存键且使用自定义协议', () => {
  assert.equal(
    wallpaperPageUrl(123),
    'casepet-wallpaper://wallpaper/index.html?t=123'
  )
})

test('壁纸运行时提供宿主热更新、唤醒刷新与任意时段属性入口', async () => {
  const script = await fs.readFile(
    resolve('resources/lively/assets/js/wallpaper.js'),
    'utf8'
  )
  assert.match(script, /applyConfig:\s*function/)
  assert.match(script, /refresh:\s*function/)
  assert.match(script, /__casepetWallpaper/)
  assert.match(script, /slotTime_/)
  assert.match(script, /slotCount:\s*slots\.length/)
})
