import test from 'node:test'
import assert from 'node:assert/strict'
import type { ModelMeta } from '../src/shared/types'
import { resolveModelInfos } from '../src/main/model-links'

function baseMeta(overrides: Partial<ModelMeta>): ModelMeta {
  return {
    id: 'model',
    name: '模型',
    modelFile: 'model.webp',
    importedAt: 1,
    source: 'local',
    packId: '3007',
    packSlug: 'a_knight',
    packName: '未锈铠',
    skinId: '300701',
    skinName: '默认',
    ...overrides
  }
}

test('立绘条目复用同皮肤的 Live2D 动态模型', () => {
  const infos = resolveModelInfos([
    baseMeta({
      id: 'pack-a_knight-300731-illustration',
      name: '未锈铠 · 魂灵长青 · 立绘',
      kind: 'image',
      variant: 'illustration',
      skinId: '300731',
      modelFile: 'illustration.webp',
      thumbnailFile: 'avatar.webp'
    }),
    baseMeta({
      id: 'pack-a_knight-300731-live2d',
      name: '未锈铠 · 魂灵长青 · Live2D',
      kind: 'live2d',
      variant: 'live2d',
      skinId: '300731',
      modelFile: '300731.model3.json'
    })
  ])
  const illustration = infos.find((info) => info.id === 'pack-a_knight-300731-illustration')
  assert.ok(illustration)
  assert.equal(illustration.kind, 'live2d')
  assert.equal(illustration.modelFile, '300731.model3.json')
  assert.equal(illustration.url, 'pet-model://local/pack-a_knight-300731-live2d/300731.model3.json')
  assert.equal(illustration.atlasFile, undefined)
  assert.equal(illustration.atlasUrl, undefined)
  assert.equal(illustration.assetModelId, 'pack-a_knight-300731-live2d')
  assert.equal(illustration.name, '未锈铠 · 魂灵长青 · 立绘')
  assert.equal(
    illustration.thumbnailUrl,
    'pet-model://local/pack-a_knight-300731-illustration/avatar.webp'
  )
})

test('同时存在 Live2D 与 Spine 时立绘使用 Live2D', () => {
  const infos = resolveModelInfos([
    baseMeta({
      id: 'pack-x-301001-illustration',
      kind: 'image',
      variant: 'illustration',
      packSlug: 'x',
      skinId: '301001',
      modelFile: 'illustration.webp'
    }),
    baseMeta({
      id: 'pack-x-301001-live2d',
      kind: 'live2d',
      variant: 'live2d',
      packSlug: 'x',
      skinId: '301001',
      modelFile: '301001.model3.json'
    }),
    baseMeta({
      id: 'pack-x-301001-spine',
      kind: 'spine',
      variant: 'spine',
      packSlug: 'x',
      skinId: '301001',
      modelFile: '301001.skel',
      atlasFile: '301001.atlas'
    })
  ])
  const illustration = infos.find((info) => info.id === 'pack-x-301001-illustration')
  assert.ok(illustration)
  assert.equal(illustration.kind, 'live2d')
  assert.equal(illustration.assetModelId, 'pack-x-301001-live2d')
})

test('没有同皮肤 Live2D 时立绘保持静态图片，不用 Spine 替代', () => {
  const infos = resolveModelInfos([
    baseMeta({
      id: 'pack-a_knight-300701-illustration',
      name: '未锈铠 · 默认 · 立绘',
      kind: 'image',
      variant: 'illustration',
      modelFile: 'illustration.webp',
      thumbnailFile: 'avatar.webp'
    }),
    baseMeta({
      id: 'pack-a_knight-300701-spine',
      name: '未锈铠 · 默认 · Spine',
      kind: 'spine',
      variant: 'spine',
      modelFile: '300701.skel',
      atlasFile: '300701.atlas'
    })
  ])
  const illustration = infos.find((info) => info.id === 'pack-a_knight-300701-illustration')
  assert.ok(illustration)
  assert.equal(illustration.kind, 'image')
  assert.equal(illustration.assetModelId, undefined)
  assert.equal(illustration.url, 'pet-model://local/pack-a_knight-300701-illustration/illustration.webp')
  assert.equal(illustration.atlasUrl, undefined)
})

test('其他皮肤的 Live2D 不会被错误关联', () => {
  const infos = resolveModelInfos([
    baseMeta({
      id: 'pack-x-301001-illustration',
      kind: 'image',
      variant: 'illustration',
      packSlug: 'x',
      skinId: '301001',
      modelFile: 'illustration.webp',
      thumbnailFile: 'avatar.webp'
    }),
    baseMeta({
      id: 'pack-x-301002-live2d',
      kind: 'live2d',
      variant: 'live2d',
      packSlug: 'x',
      skinId: '301002',
      modelFile: '301002.model3.json'
    })
  ])
  const illustration = infos.find((info) => info.id === 'pack-x-301001-illustration')
  assert.ok(illustration)
  assert.equal(illustration.kind, 'image')
  assert.equal(illustration.assetModelId, undefined)
  assert.equal(illustration.url, 'pet-model://local/pack-x-301001-illustration/illustration.webp')
  assert.equal(
    illustration.thumbnailUrl,
    'pet-model://local/pack-x-301001-illustration/avatar.webp'
  )
})
