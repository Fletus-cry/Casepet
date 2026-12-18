import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createDefaultDynamicWallpaper,
  formatClockTime,
  millisecondsUntilNextSlot,
  minutesInTimezone,
  normalizeDynamicWallpaper,
  parseClockTime,
  resolveSlot,
  resolveSlotIndex,
  resolveWallpaperIdAt,
  secondsInTimezone
} from '../src/shared/wallpapers'

test('默认时间表为 05:30 / 11:00 / 17:30 / 20:30，白天暂用 04 阴雨', () => {
  const config = createDefaultDynamicWallpaper()
  assert.deepEqual(
    config.slots.map((slot) => slot.time),
    ['05:30', '11:00', '17:30', '20:30']
  )
  assert.equal(config.slots[0].wallpaperId, 'wave-morning')
  assert.equal(config.slots[1].wallpaperId, 'wave-rain')
  assert.equal(config.slots[2].wallpaperId, 'wave-dusk')
  assert.equal(config.slots[3].wallpaperId, 'wave-night')
  assert.equal(config.standaloneMode, 'off')
  assert.equal(config.transitionMs, 4000)
  assert.equal(config.timezone, 'system')
})

test('时段解析覆盖边界与跨夜回绕', () => {
  const slots = createDefaultDynamicWallpaper().slots
  const cases: Array<[number, number, string]> = [
    [0, 3, 'night'],
    [329, 3, 'night'],
    [330, 0, 'morning'],
    [659, 0, 'morning'],
    [660, 1, 'day'],
    [1049, 1, 'day'],
    [1050, 2, 'dusk'],
    [1229, 2, 'dusk'],
    [1230, 3, 'night'],
    [1439, 3, 'night']
  ]
  for (const [minutes, index, id] of cases) {
    assert.equal(resolveSlotIndex(slots, minutes), index, `index at ${minutes}`)
    assert.equal(resolveSlot(slots, minutes)?.id, id, `slot at ${minutes}`)
  }
})

test('独立图只作为静态模式，不参与轮换', () => {
  const config = createDefaultDynamicWallpaper()
  config.standaloneMode = 'spinning-wheel-1'
  assert.equal(resolveWallpaperIdAt(config, 12 * 60), 'spinning-wheel-1')
  const normalized = normalizeDynamicWallpaper({
    ...config,
    slots: config.slots.map((slot, index) =>
      index === 0 ? { ...slot, wallpaperId: 'spinning-wheel-2' } : slot
    )
  })
  assert.equal(normalized.slots[0].wallpaperId, 'wave-morning')
  assert.equal(normalized.standaloneMode, 'spinning-wheel-1')
})

test('配置归一化会修正非法时间、重复节点、超范围时长与未知时区', () => {
  const normalized = normalizeDynamicWallpaper({
    enabled: 'yes',
    transitionMs: 999999,
    timezone: 'Mars/Olympus',
    standaloneMode: 'unknown',
    slots: [
      { id: 'morning', label: '清晨', time: '25:99', wallpaperId: 'wave-morning' },
      { id: 'day', label: '白天', time: '11:00', wallpaperId: 'garden-day' },
      { id: 'dusk', label: '黄昏', time: '11:00', wallpaperId: 'garden-dusk' },
      { id: 'night', label: '夜晚', time: '20:30', wallpaperId: 'nope' }
    ]
  })
  assert.equal(normalized.enabled, false)
  assert.equal(normalized.transitionMs, 15000)
  assert.equal(normalized.timezone, 'system')
  assert.equal(normalized.standaloneMode, 'off')
  assert.equal(normalized.slots[1].wallpaperId, 'garden-day')
  assert.equal(normalized.slots[3].wallpaperId, 'wave-night')
  const times = normalized.slots.map((slot) => slot.time)
  assert.equal(new Set(times).size, 4, `time slots should be unique: ${times.join(',')}`)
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
