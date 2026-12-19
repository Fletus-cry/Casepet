import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createWallpaperRegistry,
  mergeWallpaperRegistries
} from '../src/shared/wallpaper-manifest'

test('manifest 支持任意数量时段与静态组', () => {
  const registry = createWallpaperRegistry([
    {
      manifest: {
        schemaVersion: 1,
        id: 'pack-demo',
        groups: [
          {
            id: 'five',
            name: '五时段组',
            mode: 'time',
            slots: [
              { id: 'a', time: '06:00', label: '清晨', file: 'images/a.png' },
              { id: 'b', time: '10:00', label: '上午', file: 'images/b.png' },
              { id: 'c', time: '14:00', label: '下午', file: 'images/c.png' },
              { id: 'd', time: '18:00', label: '黄昏', file: 'images/d.png' },
              { id: 'e', time: '23:00', label: '夜晚', file: 'images/e.png' }
            ]
          },
          {
            id: 'still',
            name: '静态包',
            category: '静态',
            mode: 'static',
            slots: [{ id: 'still-a', label: '全天', file: 'images/still.png' }]
          }
        ]
      }
    }
  ])
  const five = registry.groups.find((group) => group.id === 'five')
  assert.ok(five)
  assert.equal(five.mode, 'time')
  assert.equal(five.slots.length, 5)
  assert.deepEqual(
    five.slots.map((slot) => slot.time),
    ['06:00', '10:00', '14:00', '18:00', '23:00']
  )
  assert.equal(registry.images.length, 6)
  assert.equal(registry.images[0].file, 'images/a.png')
  assert.equal(registry.images[0].category, '五时段组')
  assert.equal(registry.images[0].rotationEligible, true)

  const still = registry.groups.find((group) => group.id === 'still')
  assert.ok(still)
  assert.equal(still.mode, 'static')
  assert.equal(still.slots.length, 1)
  assert.equal(still.slots[0].time, '00:00')
  assert.equal(registry.images.find((image) => image.id === 'still-a')?.rotationEligible, false)
})

test('manifest 校验：静态组多张、越界路径、重复 id 与非法时间会被跳过', () => {
  const registry = createWallpaperRegistry([
    {
      manifest: {
        groups: [
          {
            id: 'bad-static',
            name: '坏静态组',
            mode: 'static',
            slots: [
              { id: 'x', file: 'x.png' },
              { id: 'y', file: 'y.png' }
            ]
          },
          {
            id: 'safe',
            name: '安全组',
            slots: [
              { id: 'ok', time: '08:00', file: 'ok.png' },
              { id: 'escape', time: '09:00', file: '../escape.png' },
              { id: 'absolute', time: '10:00', file: '/tmp/a.png' },
              { id: 'invalid-time', time: '25:99', file: 'bad.png' },
              { id: 'ok', time: '11:00', file: 'dup.png' },
              { time: '12:00', file: 'generated.png' }
            ]
          }
        ]
      }
    }
  ])
  assert.deepEqual(
    registry.groups.map((group) => group.id),
    ['safe']
  )
  assert.deepEqual(
    registry.images.map((image) => image.id),
    ['ok', 'safe-6']
  )
  assert.deepEqual(
    registry.images.map((image) => image.file),
    ['ok.png', 'generated.png']
  )
})

test('多个 manifest 合并时先出现的 id 优先', () => {
  const builtin = createWallpaperRegistry([
    {
      manifest: {
        groups: [
          {
            id: 'wave',
            name: '内置',
            slots: [{ id: 'shared', time: '08:00', file: 'a.png' }]
          }
        ]
      }
    }
  ])
  const pack = createWallpaperRegistry([
    {
      manifest: {
        groups: [
          {
            id: 'wave',
            name: '扩展',
            slots: [{ id: 'shared', time: '09:00', file: 'b.png' }]
          },
          {
            id: 'extra',
            name: '扩展包',
            slots: [{ id: 'extra-1', time: '10:00', file: 'c.png' }]
          }
        ]
      }
    }
  ])
  const merged = mergeWallpaperRegistries([builtin, pack])
  assert.equal(merged.groups.length, 2)
  assert.equal(merged.images.find((image) => image.id === 'shared')?.name, '内置 · 时段 1')
  assert.equal(merged.images.find((image) => image.id === 'extra-1')?.file, 'c.png')
})
