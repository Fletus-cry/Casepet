import assert from 'node:assert/strict'
import test from 'node:test'
import { findWallpaperHost, probeWallpaperLayer } from '../src/main/wallpaper-layer'

test(
  '非 Windows 平台安全返回空宿主，不加载原生模块',
  { skip: process.platform === 'win32' },
  () => {
    assert.equal(findWallpaperHost(), null)
    assert.deepEqual(probeWallpaperLayer(), {
      supported: false,
      reason: 'native unavailable'
    })
  }
)
