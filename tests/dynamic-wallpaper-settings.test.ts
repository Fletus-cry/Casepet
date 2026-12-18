import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createDefaultDynamicWallpaperSettings } from '../src/shared/wallpapers'
import {
  normalizeDynamicWallpaperSettings,
  readDynamicWallpaperSettings,
  writeDynamicWallpaperSettings
} from '../src/main/dynamic-wallpaper-settings'

test('配置文件缺失时返回默认动态壁纸设置', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-dynamic-settings-'))
  try {
    const settings = await readDynamicWallpaperSettings(join(dir, 'missing.json'))
    assert.deepEqual(settings, createDefaultDynamicWallpaperSettings())
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('配置持久化可往返保存时区、时间表、独立图与上次静态壁纸', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'casepet-dynamic-settings-'))
  const file = join(dir, 'settings', 'dynamic.json')
  try {
    const defaults = createDefaultDynamicWallpaperSettings()
    const saved = await writeDynamicWallpaperSettings(file, {
      ...defaults,
      dynamic: {
        ...defaults.dynamic,
        enabled: true,
        transitionMs: 6500,
        timezone: 'Asia/Shanghai',
        standaloneMode: 'spinning-wheel-2',
        slots: defaults.dynamic.slots.map((slot) =>
          slot.id === 'day' ? { ...slot, wallpaperId: 'garden-day' } : slot
        )
      },
      lastStaticWallpaperId: 'garden-night',
      lastAppliedAt: 1790000000000
    })
    assert.equal(saved.dynamic.enabled, true)
    const loaded = await readDynamicWallpaperSettings(file)
    assert.equal(loaded.dynamic.transitionMs, 6500)
    assert.equal(loaded.dynamic.timezone, 'Asia/Shanghai')
    assert.equal(loaded.dynamic.standaloneMode, 'spinning-wheel-2')
    assert.equal(
      loaded.dynamic.slots.find((slot) => slot.id === 'day')?.wallpaperId,
      'garden-day'
    )
    assert.equal(loaded.lastStaticWallpaperId, 'garden-night')
    assert.equal(loaded.lastAppliedAt, 1790000000000)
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
