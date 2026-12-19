// Casepet 动态时间壁纸运行时。
// 由 Casepet 生成配置（assets/js/wallpaper-config.js），本文件保持自包含、无外部依赖。
;(function () {
  'use strict'

  var config = window.CASEPET_WALLPAPER_CONFIG
  var debugEl = document.getElementById('debug')

  function showFatal(message) {
    if (!debugEl) return
    debugEl.hidden = false
    debugEl.textContent = 'Casepet 动态壁纸配置错误\n' + message
  }

  if (!config || !Array.isArray(config.slots) || config.slots.length === 0) {
    showFatal('未找到有效的时间表，请从 Casepet 重新应用动态壁纸。')
    return
  }

  var params = new URLSearchParams(window.location.search)
  var debugEnabled = params.get('debug') === '1'
  var frozen = params.get('freeze') === '1'
  var forcedSlot = params.get('slot') || ''
  var transitionParam = params.get('transition')

  var defaultTransition =
    typeof config.transitionMs === 'number' && config.transitionMs >= 0
      ? config.transitionMs
      : 4000
  var transitionMs = defaultTransition
  if (transitionParam !== null && transitionParam !== '') {
    var parsedTransition = Number(transitionParam)
    if (isFinite(parsedTransition) && parsedTransition >= 0) {
      transitionMs = Math.round(parsedTransition * 1000)
    }
  }

  var slots = config.slots.slice().sort(function (a, b) {
    return slotMinutes(a) - slotMinutes(b)
  })
  var layers = Array.prototype.slice.call(document.querySelectorAll('.layer'))
  var layerImages = layers.map(function (layer) {
    return layer.querySelector('img')
  })
  var standaloneMode =
    typeof config.standaloneMode === 'string' ? config.standaloneMode : 'off'
  var standaloneSrc =
    standaloneMode !== 'off' && typeof config.standaloneSrc === 'string'
      ? config.standaloneSrc
      : ''

  var activeLayer = 0
  var currentSrc = ''
  var currentSlotId = ''
  var currentLabel = ''
  var currentTimeText = ''
  var desiredSrc = ''
  var pendingSrc = ''
  var transitioning = false
  var transitionTimer = 0
  var boundaryTimer = 0
  var preloaded = Object.create(null)

  document.documentElement.style.setProperty(
    '--casepet-transition',
    transitionMs + 'ms'
  )

  function pad(value) {
    return value < 10 ? '0' + value : String(value)
  }

  function slotMinutes(slot) {
    var match = /^(\d{1,2}):(\d{2})$/.exec(String(slot.time || '').trim())
    if (!match) return 0
    return (Number(match[1]) % 24) * 60 + (Number(match[2]) % 60)
  }

  // 供 Lively 属性面板动态修改任意时段的时间。
  function normalizeTimeText(value) {
    var match = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim())
    if (!match) return ''
    var hours = Number(match[1])
    var minutes = Number(match[2])
    if (hours > 23 || minutes > 59) return ''
    return pad(hours) + ':' + pad(minutes)
  }

  var timeFormatter = null
  function timeFormatterForZone() {
    if (timeFormatter) return timeFormatter
    var options = {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }
    try {
      if (config.timezone && config.timezone !== 'system') {
        options.timeZone = config.timezone
      }
      timeFormatter = new Intl.DateTimeFormat('en-GB', options)
    } catch (error) {
      timeFormatter = new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
      })
    }
    return timeFormatter
  }

  function secondsInTimezone(date) {
    try {
      var parts = timeFormatterForZone().formatToParts(date)
      var values = {}
      for (var i = 0; i < parts.length; i++) {
        values[parts[i].type] = Number(parts[i].value)
      }
      return (
        ((values.hour || 0) % 24) * 3600 +
        (values.minute || 0) * 60 +
        (values.second || 0)
      )
    } catch (error) {
      return (
        date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds()
      )
    }
  }

  // 调试参数 ?time=05:29:50 让模拟时钟从指定时间继续前进；
  // 配合 ?freeze=1 可固定画面，便于逐点截图核对。
  var bootReal = Date.now()
  var simulatedBase = bootReal
  var simulated = false
  ;(function initSimulatedClock() {
    var raw = params.get('time')
    if (!raw) return
    var match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim())
    if (!match) return
    var hours = Number(match[1])
    var minutes = Number(match[2])
    var seconds = Number(match[3] || 0)
    if (hours > 23 || minutes > 59 || seconds > 59) return
    var target = hours * 3600 + minutes * 60 + seconds
    var current = secondsInTimezone(new Date(bootReal))
    simulated = true
    simulatedBase = bootReal + (target - current) * 1000
  })()

  function nowMs() {
    if (!simulated) return Date.now()
    if (frozen) return simulatedBase
    return simulatedBase + (Date.now() - bootReal)
  }

  function resolveSlotIndex(minutes) {
    var index = -1
    for (var i = 0; i < slots.length; i++) {
      if (minutes >= slotMinutes(slots[i])) index = i
    }
    return index === -1 ? slots.length - 1 : index
  }

  function resolveSlot(slotId) {
    if (!slotId) return null
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].id === slotId) return slots[i]
    }
    return null
  }

  function nextBoundaryDelayMs(seconds) {
    var boundaries = slots
      .map(function (slot) {
        return slotMinutes(slot) * 60
      })
      .sort(function (a, b) {
        return a - b
      })
    var next = null
    for (var i = 0; i < boundaries.length; i++) {
      if (boundaries[i] > seconds) {
        next = boundaries[i]
        break
      }
    }
    var target = next === null ? boundaries[0] + 86400 : next
    return Math.max(0, target - seconds) * 1000
  }

  function preload(src) {
    if (!src) return Promise.resolve()
    if (preloaded[src]) return preloaded[src]
    preloaded[src] = new Promise(function (resolve) {
      var image = new Image()
      function done() {
        resolve()
      }
      image.onload = function () {
        if (typeof image.decode === 'function') {
          image.decode().then(done, done)
        } else {
          done()
        }
      }
      image.onerror = done
      image.src = src
    })
    return preloaded[src]
  }

  function setTransition(ms) {
    transitionMs = Math.max(0, Math.round(ms))
    document.documentElement.style.setProperty(
      '--casepet-transition',
      transitionMs + 'ms'
    )
  }

  function crossfadeTo(src, immediate) {
    if (!src) return
    desiredSrc = src
    if (src === currentSrc) return
    if (transitioning) {
      pendingSrc = src
      return
    }
    preload(src).then(function () {
      if (desiredSrc !== src) return
      if (immediate || transitionMs <= 0) {
        layerImages[activeLayer].src = src
        layers[activeLayer].classList.add('active')
        layers[1 - activeLayer].classList.remove('active')
        currentSrc = src
        return
      }
      var nextLayer = 1 - activeLayer
      layerImages[nextLayer].src = src
      // 读取一次布局，确保新图先以透明状态完成绘制，避免闪烁和抖动
      void layers[nextLayer].offsetWidth
      layers[nextLayer].classList.add('active')
      layers[activeLayer].classList.remove('active')
      activeLayer = nextLayer
      currentSrc = src
      transitioning = true
      if (transitionTimer) window.clearTimeout(transitionTimer)
      transitionTimer = window.setTimeout(function () {
        transitioning = false
        transitionTimer = 0
        if (pendingSrc && pendingSrc !== currentSrc) {
          var next = pendingSrc
          pendingSrc = ''
          crossfadeTo(next, false)
        }
      }, transitionMs + 80)
    })
  }

  function updateDebug(seconds, label, src) {
    if (!debugEnabled || !debugEl) return
    debugEl.hidden = false
    var hours = Math.floor(seconds / 3600) % 24
    var minutes = Math.floor((seconds % 3600) / 60)
    var timeText = pad(hours) + ':' + pad(minutes)
    var lines = [
      'Casepet 动态时间壁纸 · 调试',
      '时区：' +
        (config.timezone === 'system' ? '跟随系统' : config.timezone) +
        (simulated ? ' · 模拟时间' + (frozen ? '（已冻结）' : '') : ''),
      '当前时间：' + timeText + ' · 时段：' + label,
      '图片：' + (src || '未加载'),
      '过渡：' + (transitionMs / 1000).toFixed(1) + ' 秒',
      '独立图静态模式：' + (standaloneSrc ? standaloneMode : '关闭'),
      '节点：' +
        slots
          .map(function (slot) {
            return slot.time + ' ' + slot.label
          })
          .join(' / ')
    ]
    debugEl.textContent = lines.join('\n')
  }

  function scheduleBoundary(seconds) {
    if (standaloneSrc) return
    if (boundaryTimer) window.clearTimeout(boundaryTimer)
    var delay = nextBoundaryDelayMs(seconds)
    // 上限 60 秒：既保证节点准时切换，也能在系统时钟跳变后快速自愈
    boundaryTimer = window.setTimeout(function () {
      boundaryTimer = 0
      update(false)
    }, Math.min(Math.max(delay + 40, 500), 60000))
  }

  function update(immediate) {
    var date = new Date(nowMs())
    var seconds = secondsInTimezone(date)
    var minutes = Math.floor(seconds / 60)
    var slot = null
    var key = ''
    var label = ''
    var src = ''

    if (forcedSlot) {
      slot = resolveSlot(forcedSlot)
      if (slot) {
        key = slot.id
        label = slot.label
        src = slot.src
      }
    }

    if (!slot) {
      if (standaloneSrc) {
        key = 'standalone'
        label = '独立图静态模式'
        src = standaloneSrc
      } else {
        slot = slots[resolveSlotIndex(minutes)]
        key = slot.id
        label = slot.label
        src = slot.src
      }
    }

    currentSlotId = key
    currentLabel = label
    var hours = Math.floor(seconds / 3600) % 24
    currentTimeText = pad(hours) + ':' + pad(Math.floor((seconds % 3600) / 60))
    crossfadeTo(src, Boolean(immediate) || !currentSrc)
    updateDebug(seconds, label, src)
    scheduleBoundary(seconds)
  }

  // 预加载所有时段与独立图，节点切换时不再等待网络/磁盘
  slots.forEach(function (slot) {
    preload(slot.src)
  })
  if (standaloneSrc) preload(standaloneSrc)

  // Lively 自定义属性回调（若宿主调用则同步过渡时长、时区、任意时段与静态模式）
  window.LivelyPropertyListener = function (name, value) {
    if (name === 'transitionSeconds') {
      var seconds = Number(value)
      if (isFinite(seconds) && seconds >= 0) setTransition(seconds * 1000)
    }
    if (name === 'timezone' && typeof value === 'string') {
      config.timezone = value
      timeFormatter = null
      update(false)
    }
    if (name === 'standalone' && typeof value === 'string') {
      var nextMode = value.trim() || 'off'
      standaloneMode = nextMode
      standaloneSrc =
        nextMode !== 'off' &&
        config.images &&
        typeof config.images[nextMode] === 'string'
          ? config.images[nextMode]
          : ''
      if (standaloneSrc) preload(standaloneSrc)
      update(false)
    }
    var slotTimeMatch = /^slotTime_(.+)$/.exec(name)
    if (slotTimeMatch) {
      var slot = resolveSlot(slotTimeMatch[1])
      var nextTime = normalizeTimeText(value)
      if (slot && nextTime && slot.time !== nextTime) {
        slot.time = nextTime
        slots.sort(function (a, b) {
          return slotMinutes(a) - slotMinutes(b)
        })
        update(false)
      }
    }
  }

  window.__casepetWallpaper = {
    getState: function () {
      return {
        slotId: currentSlotId,
        label: currentLabel,
        src: currentSrc,
        timeText: currentTimeText,
        simulated: simulated,
        standalone: Boolean(standaloneSrc),
        slotCount: slots.length,
        timezone: config.timezone
      }
    },
    // 宿主热更新配置时无需重载页面
    applyConfig: function (next) {
      if (!next || !Array.isArray(next.slots) || next.slots.length === 0) {
        return false
      }
      config = next
      slots = config.slots.slice().sort(function (a, b) {
        return slotMinutes(a) - slotMinutes(b)
      })
      var nextTransition =
        typeof config.transitionMs === 'number' && config.transitionMs >= 0
          ? config.transitionMs
          : 4000
      setTransition(nextTransition)
      standaloneMode =
        typeof config.standaloneMode === 'string' ? config.standaloneMode : 'off'
      standaloneSrc =
        standaloneMode !== 'off' && typeof config.standaloneSrc === 'string'
          ? config.standaloneSrc
          : ''
      timeFormatter = null
      slots.forEach(function (slot) {
        preload(slot.src)
      })
      if (standaloneSrc) preload(standaloneSrc)
      update(false)
      return true
    },
    // 锁屏 / 睡眠唤醒后由宿主调用，立即重新校准时区与时段
    refresh: function () {
      update(false)
    }
  }

  function recalibrate() {
    update(false)
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) recalibrate()
  })
  window.addEventListener('focus', recalibrate)
  window.addEventListener('pageshow', recalibrate)
  window.addEventListener('online', recalibrate)

  // 睡眠/唤醒后计时器可能延迟，定时对比当前时段并重新校准
  window.setInterval(recalibrate, 15000)

  update(true)
})()
