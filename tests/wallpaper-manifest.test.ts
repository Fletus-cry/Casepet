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
  assert.deepEqual(registry.issues, [])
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
  assert.equal(still.slots[0].label, '全天')
  // 旧的单 slot 静态组保持原组名展示，避免影响已熟悉的入口。
  assert.equal(registry.images.find((image) => image.id === 'still-a')?.name, '静态包')
  assert.equal(registry.images.find((image) => image.id === 'still-a')?.rotationEligible, false)
})

test('静态组支持 1..32 个 slot，每个 slot 都是独立静态壁纸', () => {
  const registry = createWallpaperRegistry([
    {
      manifest: {
        groups: [
          {
            id: 'still-pack',
            name: '静态合辑',
            category: '静态',
            mode: 'static',
            slots: [
              { id: 'still-a', label: '清晨', file: 'a.png' },
              { id: 'still-b', file: 'b.png' },
              // 静态组的 time 可省略，也可忽略；这里给一个非法值验证不影响解析。
              { id: 'still-c', label: '夜晚', time: '25:99', file: 'c.png' }
            ]
          }
        ]
      }
    }
  ])
  assert.deepEqual(registry.issues, [])
  const group = registry.groups.find((item) => item.id === 'still-pack')
  assert.ok(group)
  assert.equal(group.mode, 'static')
  assert.equal(group.slots.length, 3)
  assert.deepEqual(
    group.slots.map((slot) => slot.time),
    ['00:00', '00:00', '00:00']
  )
  assert.deepEqual(
    group.slots.map((slot) => slot.label),
    ['清晨', '图片 2', '夜晚']
  )
  assert.deepEqual(
    registry.images.map((image) => image.name),
    ['静态合辑 · 清晨', '静态合辑 · 图片 2', '静态合辑 · 夜晚']
  )
  for (const image of registry.images) {
    assert.equal(image.rotationEligible, false)
    assert.equal(image.groupMode, 'static')
  }
})

test('静态组超过 32 个 slot 时截断，并记录可展示的提示', () => {
  const slots = Array.from({ length: 40 }, (_, index) => ({
    id: `still-${index + 1}`,
    label: `图 ${index + 1}`,
    file: `p${index + 1}.png`
  }))
  const registry = createWallpaperRegistry([
    { manifest: { groups: [{ id: 'many', name: '很多图', mode: 'static', slots }] } }
  ])
  assert.equal(registry.images.length, 32)
  assert.equal(registry.groups[0].slots.length, 32)
  assert.equal(registry.issues.length, 1)
  assert.equal(registry.issues[0].code, 'too-many-slots')
  assert.match(registry.issues[0].message, /32/)
})

test('manifest 校验：重复时间组被拒绝并列出重复的 HH:MM', () => {
  const registry = createWallpaperRegistry([
    {
      manifest: {
        groups: [
          {
            id: 'duplicated',
            name: '重复组',
            mode: 'time',
            slots: [
              { id: 'dup-a', time: '08:00', file: 'a.png' },
              { id: 'dup-b', time: '08:00', file: 'b.png' },
              { id: 'dup-c', time: '12:00', file: 'c.png' },
              { id: 'dup-d', time: '12:00', file: 'd.png' }
            ]
          },
          {
            id: 'safe',
            name: '安全组',
            slots: [{ id: 'ok', time: '08:00', file: 'ok.png' }]
          },
          {
            id: 'later',
            name: '后续组',
            // 重复组被拒绝后，它占用的 image id 应释放给后续组。
            slots: [{ id: 'dup-a', time: '09:00', file: 'later.png' }]
          }
        ]
      }
    }
  ])
  assert.deepEqual(
    registry.groups.map((group) => group.id),
    ['safe', 'later']
  )
  assert.deepEqual(
    registry.images.map((image) => image.id),
    ['ok', 'dup-a']
  )
  assert.equal(registry.issues.length, 1)
  const issue = registry.issues[0]
  assert.equal(issue.code, 'duplicate-time')
  assert.equal(issue.groupId, 'duplicated')
  assert.deepEqual(issue.duplicates, ['08:00', '12:00'])
  assert.match(issue.message, /08:00/)
  assert.match(issue.message, /12:00/)
})

test('manifest 校验：越界路径、非法时间与重复 id 会被跳过', () => {
  const registry = createWallpaperRegistry([
    {
      manifest: {
        groups: [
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
  assert.deepEqual(registry.issues, [])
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
