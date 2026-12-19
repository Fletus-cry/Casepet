import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BUILTIN_WALLPAPER_REGISTRY,
  createDefaultDynamicWallpaper,
  duplicateSlotTimes,
  formatClockTime,
  millisecondsUntilNextSlot,
  minutesInTimezone,
  normalizeDynamicWallpaper,
  parseClockTime,
  resolveSlot,
  resolveSlotIndex,
  resolveWallpaperIdAt,
  secondsInTimezone,
  staticGroupImages,
  type WallpaperSlot
} from '../src/shared/wallpapers'

const registry = BUILTIN_WALLPAPER_REGISTRY

function makeSlots(times: string[], images: string[] = []): WallpaperSlot[] {
  return times.map((time, index) => ({
    id: `slot-${index + 1}`,
    label: `时段${index + 1}`,
    time,
    image: images[index] ?? 'wave-morning'
  }))
}

test('内置 manifest 驱动默认时间表，内置两组与静态组均可用', () => {
  const wave = registry.groups.find((group) => group.id === 'wave')
  const garden = registry.groups.find((group) => group.id === 'garden')
  assert.ok(wave)
  assert.ok(garden)
  assert.equal(wave.slots.length, 4)
  assert.equal(garden.slots.length, 4)
  assert.deepEqual(
    wave.slots.map((slot) => slot.time),
    ['05:30', '11:00', '17:30', '20:30']
  )
  assert.equal(wave.slots[0].image, 'wave-morning')
  assert.equal(wave.slots[1].image, 'wave-rain')

  const staticGroups = registry.groups.filter((group) => group.mode === 'static')
  assert.equal(staticGroups.length, 2)
  for (const group of staticGroups) {
    assert.equal(group.slots.length, 1)
    assert.equal(group.slots[0].time, '00:00')
  }

  const config = createDefaultDynamicWallpaper()
  assert.deepEqual(
    config.slots.map((slot) => slot.time),
    ['05:30', '11:00', '17:30', '20:30']
  )
  assert.equal(config.slots[0].image, 'wave-morning')
  assert.equal(config.standaloneMode, 'off')
  assert.equal(config.transitionMs, 4000)
  assert.equal(config.timezone, 'system')
})

test('1 个 slot：全天命中同一天，次日边界为 24 小时', () => {
  const slots = makeSlots(['12:00'])
  for (const minutes of [0, 1, 719, 720, 1439]) {
    assert.equal(resolveSlotIndex(slots, minutes), 0, `at ${minutes}`)
  }
  assert.equal(resolveWallpaperIdAt({ ...createDefaultDynamicWallpaper(), slots }, 0), 'wave-morning')
  assert.equal(millisecondsUntilNextSlot(slots, 0), 12 * 3600 * 1000)
  assert.equal(millisecondsUntilNextSlot(slots, 12 * 3600), 86400 * 1000)
})

test('2 个 slot：跨夜回绕到前一天最后一个时段', () => {
  const slots = makeSlots(['06:00', '18:00'])
  const cases: Array<[number, number]> = [
    [0, 1],
    [359, 1],
    [360, 0],
    [1079, 0],
    [1080, 1],
    [1439, 1]
  ]
  for (const [minutes, index] of cases) {
    assert.equal(resolveSlotIndex(slots, minutes), index, `at ${minutes}`)
  }
  assert.equal(millisecondsUntilNextSlot(slots, 0), 6 * 3600 * 1000)
  assert.equal(millisecondsUntilNextSlot(slots, 6 * 3600), 12 * 3600 * 1000)
  assert.equal(millisecondsUntilNextSlot(slots, 23 * 3600), 7 * 3600 * 1000)
})

test('3 个乱序 slot 也能正确解析', () => {
  const slots = makeSlots(['20:00', '06:00', '12:00'])
  // 05:00 早于所有节点，按跨夜规则沿用前一天最晚的 20:00
  assert.equal(resolveSlot(slots, 5 * 60)?.time, '20:00')
  assert.equal(resolveSlot(slots, 6 * 60)?.time, '06:00')
  assert.equal(resolveSlot(slots, 13 * 60)?.time, '12:00')
  assert.equal(resolveSlot(slots, 21 * 60)?.time, '20:00')
  // 早于所有节点时沿用时间最晚的节点
  assert.equal(resolveSlot(slots, 0)?.time, '20:00')
})

test('5 个乱序 slot 的时间轴与下一节点计算', () => {
  const slots = makeSlots(['23:00', '02:00', '07:30', '13:15', '19:45'])
  assert.equal(resolveSlot(slots, 1 * 60)?.time, '23:00')
  assert.equal(resolveSlot(slots, 2 * 60)?.time, '02:00')
  assert.equal(resolveSlot(slots, 8 * 60)?.time, '07:30')
  assert.equal(resolveSlot(slots, 14 * 60)?.time, '13:15')
  assert.equal(resolveSlot(slots, 20 * 60)?.time, '19:45')
  assert.equal(resolveSlot(slots, 23.5 * 60)?.time, '23:00')
  assert.equal(
    millisecondsUntilNextSlot(slots, 13 * 3600 + 15 * 60),
    (6 * 60 + 30) * 60 * 1000
  )
})

test('重复时间：同一分钟由靠后的节点生效，其余时间仍按最晚节点回绕', () => {
  const slots = makeSlots(['08:00', '08:00', '12:00'])
  slots[1].label = '同名后段'
  assert.equal(resolveSlotIndex(slots, 8 * 60), 1)
  assert.equal(resolveSlot(slots, 8 * 60)?.label, '同名后段')
  assert.equal(resolveSlot(slots, 7 * 60)?.time, '12:00')
  assert.equal(resolveSlot(slots, 12 * 60)?.time, '12:00')
  assert.equal(resolveSlot(slots, 18 * 60)?.time, '12:00')
  assert.deepEqual(duplicateSlotTimes(slots), ['08:00'])
})

test('旧配置含重复时间时按 last-wins 兼容加载，并可通过 helper 给出警告依据', () => {
  const config = normalizeDynamicWallpaper({
    enabled: true,
    slots: [
      { id: 'a', label: '早', time: '08:00', image: 'wave-morning' },
      { id: 'b', label: '晚', time: '08:00', image: 'wave-rain' },
      { id: 'c', label: '中午', time: '12:00', image: 'wave-dusk' }
    ]
  })
  assert.equal(config.slots.length, 3)
  assert.equal(config.slots.filter((slot) => slot.time === '08:00').length, 2)
  assert.deepEqual(duplicateSlotTimes(config.slots), ['08:00'])
  // 兼容模式：同一分钟由排序后靠后的节点生效。
  assert.equal(resolveSlot(config.slots, 8 * 60)?.image, 'wave-rain')
})

test('静态组的多张 slot 都进入静态壁纸列表，全天显示各自图片', () => {
  const imageIds = ['still-a', 'still-b', 'still-c']
  const registry = {
    ...BUILTIN_WALLPAPER_REGISTRY,
    images: [
      ...BUILTIN_WALLPAPER_REGISTRY.images,
      ...imageIds.map((id) => ({
        id,
        name: `静态合辑 · ${id}`,
        file: `${id}.png`,
        groupId: 'still-pack',
        groupName: '静态合辑',
        category: '静态',
        groupMode: 'static' as const,
        rotationEligible: false
      }))
    ]
  }
  assert.deepEqual(
    staticGroupImages(registry).map((image) => image.id),
    ['spinning-wheel-1', 'spinning-wheel-2', 'still-a', 'still-b', 'still-c']
  )
  // 选择其中一张作为独立图静态模式后，任意时刻都显示它。
  for (const id of imageIds) {
    const config = normalizeDynamicWallpaper(
      { standaloneMode: id },
      registry
    )
    assert.equal(config.standaloneMode, id)
    assert.equal(resolveWallpaperIdAt(config, 0, registry), id)
    assert.equal(resolveWallpaperIdAt(config, 23 * 60 + 59, registry), id)
  }
})

test('归一化支持任意数量 slot，并保持乱序输入排序', () => {
  for (const times of [
    ['09:00'],
    ['18:00', '06:00'],
    ['20:00', '06:00', '12:00'],
    ['23:00', '02:00', '07:30', '13:15', '19:45']
  ]) {
    const config = normalizeDynamicWallpaper({
      slots: [...times].reverse().map((time, index) => ({
        id: `custom-${index}`,
        label: `L${index}`,
        time,
        image: 'wave-morning'
      }))
    })
    assert.equal(config.slots.length, times.length)
    const sorted = [...times].sort((a, b) => (parseClockTime(a) ?? 0) - (parseClockTime(b) ?? 0))
    assert.deepEqual(config.slots.map((slot) => slot.time), sorted)
  }
})

test('旧四时段配置自动迁移 wallpaperId -> image，并保留独立图', () => {
  const legacy = {
    enabled: true,
    transitionMs: 2500,
    timezone: 'Asia/Shanghai',
    standaloneMode: 'spinning-wheel-1',
    slots: [
      { id: 'morning', label: '清晨', time: '05:30', wallpaperId: 'wave-morning' },
      { id: 'day', label: '白天', time: '11:00', wallpaperId: 'wave-rain' },
      { id: 'dusk', label: '黄昏', time: '17:30', wallpaperId: 'wave-dusk' },
      { id: 'night', label: '夜晚', time: '20:30', wallpaperId: 'wave-night' }
    ]
  }
  const migrated = normalizeDynamicWallpaper(legacy)
  assert.equal(migrated.slots.length, 4)
  assert.deepEqual(
    migrated.slots.map((slot) => slot.id),
    ['morning', 'day', 'dusk', 'night']
  )
  assert.deepEqual(
    migrated.slots.map((slot) => slot.image),
    ['wave-morning', 'wave-rain', 'wave-dusk', 'wave-night']
  )
  assert.equal('wallpaperId' in migrated.slots[0], false)
  assert.equal(migrated.standaloneMode, 'spinning-wheel-1')
  assert.equal(migrated.enabled, true)
  assert.equal(migrated.transitionMs, 2500)
  assert.equal(migrated.timezone, 'Asia/Shanghai')
})

test('归一化修正非法时间、未知图片、重复 id、越界时长与未知时区', () => {
  const normalized = normalizeDynamicWallpaper({
    enabled: 'yes',
    transitionMs: 999999,
    timezone: 'Mars/Olympus',
    standaloneMode: 'unknown',
    slots: [
      { id: 'morning', label: '清晨', time: '25:99', image: 'wave-morning' },
      { id: 'day', label: '白天', time: '11:00', image: 'garden-day' },
      { id: 'day', label: '黄昏', time: '11:00', image: 'garden-dusk' },
      { id: 'night', label: '夜晚', time: '20:30', image: 'nope' }
    ]
  })
  assert.equal(normalized.enabled, false)
  assert.equal(normalized.transitionMs, 15000)
  assert.equal(normalized.timezone, 'system')
  assert.equal(normalized.standaloneMode, 'off')
  assert.equal(normalized.slots[0].time, '05:30')
  assert.equal(normalized.slots[1].image, 'garden-day')
  assert.equal(normalized.slots[3].image, 'wave-morning')
  assert.equal(normalized.slots.length, 4)
  assert.equal(new Set(normalized.slots.map((slot) => slot.id)).size, 4)
  // 重复时间现在被允许，不再被悄悄挪动
  assert.equal(
    normalized.slots.filter((slot) => slot.time === '11:00').length,
    2
  )
})

test('静态组只有一个 slot 时全天显示', () => {
  const group = registry.groups.find((item) => item.id === 'spinning-wheel-1')
  assert.ok(group)
  const config = normalizeDynamicWallpaper({
    slots: group.slots,
    standaloneMode: 'off'
  })
  assert.equal(config.slots.length, 1)
  assert.equal(config.slots[0].time, '00:00')
  for (const minutes of [0, 600, 1439]) {
    assert.equal(resolveSlot(config.slots, minutes)?.image, 'spinning-wheel-1')
  }
})

test('时间解析与格式化', () => {
  assert.equal(parseClockTime('05:30'), 330)
  assert.equal(parseClockTime('5:30'), 330)
  assert.equal(parseClockTime('24:00'), null)
  assert.equal(parseClockTime('12:60'), null)
  assert.equal(parseClockTime('abc'), null)
  assert.equal(formatClockTime(330), '05:30')
  assert.equal(formatClockTime(1440), '00:00')
})

test('时区换算与下一节点间隔', () => {
  const date = new Date('2026-01-01T00:00:00.000Z')
  assert.equal(secondsInTimezone(date, 'UTC'), 0)
  assert.equal(secondsInTimezone(date, 'Asia/Shanghai'), 8 * 3600)
  assert.equal(minutesInTimezone(date, 'Asia/Shanghai'), 480)

  const slots = createDefaultDynamicWallpaper().slots
  assert.equal(millisecondsUntilNextSlot(slots, 0), 330 * 60 * 1000)
  assert.equal(millisecondsUntilNextSlot(slots, 330 * 60), 330 * 60 * 1000)
  assert.equal(
    millisecondsUntilNextSlot(slots, 23 * 3600),
    (6 * 60 + 30) * 60 * 1000
  )
})
