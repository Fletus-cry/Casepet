import type { ModelInfo, ModelKind, ModelMeta } from '../shared/types'

function encodeRel(rel: string): string {
  return rel
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/')
}

export function resolveModelKind(meta: ModelMeta): ModelKind {
  if (meta.kind === 'spine' || meta.kind === 'live2d' || meta.kind === 'image') return meta.kind
  if (meta.kind === undefined && /\.(webp|png|jpe?g)$/i.test(meta.modelFile)) return 'image'
  return /\.skel$/i.test(meta.modelFile) ? 'spine' : 'live2d'
}

function modelUrl(id: string, rel: string): string {
  return `pet-model://local/${encodeURIComponent(id)}/${encodeRel(rel)}`
}

function buildModelInfo(meta: ModelMeta, assetMeta: ModelMeta = meta): ModelInfo {
  const assetId = assetMeta.id
  const info: ModelInfo = {
    ...meta,
    kind: resolveModelKind(assetMeta),
    modelFile: assetMeta.modelFile,
    url: modelUrl(assetId, assetMeta.modelFile)
  }
  if (assetMeta.atlasFile) {
    info.atlasFile = assetMeta.atlasFile
    info.atlasUrl = modelUrl(assetId, assetMeta.atlasFile)
  }
  if (meta.thumbnailFile) {
    info.thumbnailUrl = modelUrl(meta.id, meta.thumbnailFile)
  } else if (assetMeta.thumbnailFile) {
    info.thumbnailUrl = modelUrl(assetId, assetMeta.thumbnailFile)
  }
  if (assetId !== meta.id) info.assetModelId = assetId
  return info
}

export function toModelInfo(meta: ModelMeta): ModelInfo {
  return buildModelInfo(meta)
}

function packSkinKey(meta: ModelMeta): string | null {
  const pack = meta.packSlug ?? meta.packId
  if (!pack || !meta.skinId) return null
  return `${pack}:${meta.skinId}`
}

// 角色包立绘只对应同皮肤的 Live2D 动态模型；没有 Live2D 时保留静态图，不用其他类型替代
export function resolveModelInfos(metas: ModelMeta[]): ModelInfo[] {
  const valid = metas.filter((meta) => Boolean(meta.id && meta.modelFile))
  const live2dBySkin = new Map<string, ModelMeta>()

  for (const meta of valid) {
    const key = packSkinKey(meta)
    if (!key) continue
    const kind = resolveModelKind(meta)
    if (meta.variant === 'live2d' && kind === 'live2d' && !live2dBySkin.has(key)) {
      live2dBySkin.set(key, meta)
    }
  }

  return valid.map((meta) => {
    const kind = resolveModelKind(meta)
    if (kind === 'image' && meta.variant === 'illustration') {
      const key = packSkinKey(meta)
      const assetMeta = key ? live2dBySkin.get(key) : undefined
      if (assetMeta) return buildModelInfo(meta, assetMeta)
    }
    return toModelInfo(meta)
  })
}
