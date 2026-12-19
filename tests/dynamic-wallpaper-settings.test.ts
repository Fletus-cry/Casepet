import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  BUILTIN_WALLPAPER_REGISTRY,
  createDefaultDynamicWallpaperSettings
} from '../src/shared/wallpapers'
import {
  normalizeDynamicWallpaperSettings,
  readDynamicWallpaperSettings,
  writeDynamicWallpaperSettings
} from '../src/main/dynamic-wallpaper-settings'

const registry = BUILTIN_WALLPAPER_REGISTRY

test('配置文件缺失时返回默认动态壁纸设置', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-dynamic-settings-'))
  try {
    const settings = await readDynamicWallpaperSettings(join(dir, 'missing.json'))
    assert.deepEqual(settings, createDefaultDynamicWallpaperSettings())
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('任意 N 个时段可往返保存时区、独立图与上次静态壁纸', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-dynamic-settings-'))
  const file = join(dir, 'settings', 'dynamic.json')
  try {
    const defaults = createDefaultDynamicWallpaperSettings()
    const saved = await writeDynamicWallpaperSettings(
      file,
      {
        ...defaults,
        dynamic: {
          ...defaults.dynamic,
          enabled: true,
          transitionMs: 6500,
          timezone: 'Asia/Shanghai',
          standaloneMode: 'spinning-wheel-2',
          slots: [
            { id: 'night', label: '夜晚', time: '23:30', image: 'garden-night' },
            { id: 'morning', label: '清晨', time: '05:30', image: 'garden-morning' },
            { id: 'day', label: '白天', time: '11:00', image: 'garden-day' },
            { id: 'dusk', label: '黄昏', time: '17:30', image: 'garden-dusk' },
            { id: 'late', label: '深夜', time: '21:30', image: 'garden-night' }
          ]
        },
        lastStaticWallpaperId: 'garden-night',
        lastAppliedAt: 1790000000000
      },
      registry
    )
    assert.equal(saved.dynamic.enabled, true)
    assert.equal(saved.dynamic.slots.length, 5)
    const loaded = await readDynamicWallpaperSettings(file, registry)
    assert.equal(loaded.dynamic.transitionMs, 6500)
    assert.equal(loaded.dynamic.timezone, 'Asia/Shanghai')
    assert.equal(loaded.dynamic.standaloneMode, 'spinning-wheel-2')
    assert.equal(loaded.dynamic.slots.length, 5)
    assert.deepEqual(
      loaded.dynamic.slots.map((slot) => slot.time),
      ['05:30', '11:00', '17:30', '21:30', '23:30']
    )
    assert.equal(
      loaded.dynamic.slots.find((slot) => slot.id === 'day')?.image,
      'garden-day'
    )
    assert.equal(loaded.lastStaticWallpaperId, 'garden-night')
    assert.equal(loaded.lastAppliedAt, 1790000000000)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('旧四时段 wallpaperId 配置读取时自动迁移', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-dynamic-settings-'))
  const file = join(dir, 'legacy.json')
  try {
    await fs.writeFile(
      file,
      JSON.stringify({
        version: 1,
        dynamic: {
          enabled: true,
          transitionMs: 3000,
          timezone: 'system',
          standaloneMode: 'off',
          slots: [
            { id: 'morning', label: '清晨', time: '05:30', wallpaperId: 'wave-morning' },
            { id: 'day', label: '白天', time: '11:00', wallpaperId: 'wave-rain' },
            { id: 'dusk', label: '黄昏', time: '17:30', wallpaperId: 'wave-dusk' },
            { id: 'night', label: '夜晚', time: '20:30', wallpaperId: 'wave-night' }
          ]
        },
        lastStaticWallpaperId: 'wave-dusk',
        lastAppliedAt: 1780000000000
      }),
      'utf8'
    )
    const loaded = await readDynamicWallpaperSettings(file, registry)
    assert.equal(loaded.dynamic.slots.length, 4)
    assert.equal(loaded.dynamic.slots[1].image, 'wave-rain')
    assert.equal('wallpaperId' in loaded.dynamic.slots[1], false)
    assert.equal(loaded.lastStaticWallpaperId, 'wave-dusk')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('损坏或不完整的配置会回退到安全默认值', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-dynamic-settings-'))
  const file = join(dir, 'broken.json')
  try {
    await fs.writeFile(file, '{ not json', 'utf8')
    const loaded = await readDynamicWallpaperSettings(file)
    assert.deepEqual(loaded, createDefaultDynamicWallpaperSettings())

    const normalized = normalizeDynamicWallpaperSettings({
      dynamic: { transitionMs: -5 },
      lastStaticWallpaperId: 'not-a-wallpaper',
      lastAppliedAt: Number.NaN,
      installedAt: 'yesterday'
    })
    assert.equal(normalized.lastStaticWallpaperId, null)
    assert.equal(normalized.lastAppliedAt, null)
    assert.equal(normalized.dynamic.transitionMs, 0)
    assert.equal(normalized.dynamic.slots.length, 4)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
