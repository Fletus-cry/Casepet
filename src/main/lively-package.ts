import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import {
  findWallpaper,
  minutesInTimezone,
  resolveWallpaperIdAt,
  standaloneWallpaperId,
  type DynamicWallpaperConfig
} from '../shared/wallpapers'

export interface BuildLivelyPackageOptions {
  config: DynamicWallpaperConfig
  outputDir: string
  templateDir: string
  wallpaperDir: string
  generatedAt?: Date
}

export interface LivelyBrowserSlot {
  id: string
  label: string
  time: string
  wallpaperId: string
  src: string
}

export interface LivelyBrowserConfig {
  version: 1
  generatedAt: string
  timezone: string
  transitionMs: number
  standaloneMode: string
  standaloneSrc: string | null
  slots: LivelyBrowserSlot[]
  images: Record<string, string>
}

export interface BuiltLivelyPackage {
  outputDir: string
  indexPath: string
  infoPath: string
  propertiesPath: string
  configPath: string
  previewWallpaperId: string
  referencedWallpaperIds: string[]
}

const IMAGE_DIR = 'assets/images'

function imageSrc(file: string): string {
  return `${IMAGE_DIR}/${file}`
}

export function createBrowserConfig(
  config: DynamicWallpaperConfig,
  generatedAt: Date
): LivelyBrowserConfig {
  const standalone = standaloneWallpaperId(config.standaloneMode)
  const referenced = new Set<string>()
  for (const slot of config.slots) referenced.add(slot.wallpaperId)
  if (standalone) referenced.add(standalone)

  const images: Record<string, string> = {}
  for (const id of referenced) {
    const item = findWallpaper(id)
    if (item) images[id] = imageSrc(item.file)
  }

  return {
    version: 1,
    generatedAt: generatedAt.toISOString(),
    timezone: config.timezone,
    transitionMs: config.transitionMs,
    standaloneMode: config.standaloneMode,
    standaloneSrc: standalone ? (images[standalone] ?? null) : null,
    slots: config.slots.map((slot) => ({
      id: slot.id,
      label: slot.label,
      time: slot.time,
      wallpaperId: slot.wallpaperId,
      src: images[slot.wallpaperId] ?? ''
    })),
    images
  }
}

function buildLivelyInfo(
  config: DynamicWallpaperConfig,
  browser: LivelyBrowserConfig,
  previewWallpaperId: string
): Record<string, unknown> {
  const schedule = config.slots.map((slot) => `${slot.time} ${slot.label}`).join(' · ')
  return {
    AppVersion: '1.0.0.0',
    Title: 'Casepet · 动态时间壁纸',
    Thumbnail: browser.images[previewWallpaperId] ?? '',
    Desc: `${schedule}；交叉淡入淡出 ${(config.transitionMs / 1000).toFixed(1)} 秒。由 Casepet 生成，独立于 Casepet 运行。`,
    Author: 'Casepet',
    License: 'MIT',
    Contact: 'https://github.com/HBrOcean/Casepet',
    Type: 1,
    FileName: 'index.html',
    Arguments: '',
    IsAbsolutePath: false
  }
}

function buildLivelyProperties(config: DynamicWallpaperConfig): unknown[] {
  return [
    {
      name: 'transitionSeconds',
      text: '交叉淡入淡出（秒）',
      type: 'slider',
      value: Math.round(config.transitionMs / 100) / 10,
      min: 0,
      max: 15,
      step: 0.5
    },
    {
      name: 'timezone',
      text: '时区（system 或 IANA 名称）',
      type: 'textbox',
      value: config.timezone
    },
    {
      name: 'standalone',
      text: '独立图静态模式（off / spinning-wheel-1 / spinning-wheel-2）',
      type: 'textbox',
      value: config.standaloneMode
    }
  ]
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await fs.access(path)
    return true
  } catch {
    return false
  }
}

export async function buildLivelyPackage(
  options: BuildLivelyPackageOptions
): Promise<BuiltLivelyPackage> {
  const { config, outputDir, templateDir, wallpaperDir } = options
  const generatedAt = options.generatedAt ?? new Date()

  const templateIndex = join(templateDir, 'index.html')
  const templateScript = join(templateDir, 'assets', 'js', 'wallpaper.js')
  if (!(await pathExists(templateIndex)) || !(await pathExists(templateScript))) {
    throw new Error(`Lively 壁纸模板缺失：${templateDir}`)
  }

  await fs.rm(outputDir, { recursive: true, force: true })
  await fs.mkdir(outputDir, { recursive: true })
  await fs.cp(templateDir, outputDir, { recursive: true })

  const browser = createBrowserConfig(config, generatedAt)
  const previewWallpaperId = resolveWallpaperIdAt(
    config,
    minutesInTimezone(generatedAt, config.timezone)
  )

  const imageDir = join(outputDir, IMAGE_DIR)
  await fs.mkdir(imageDir, { recursive: true })
  const referencedWallpaperIds: string[] = []
  for (const id of Object.keys(browser.images)) {
    const item = findWallpaper(id)
    if (!item) continue
    const source = join(wallpaperDir, item.file)
    if (!(await pathExists(source))) {
      throw new Error(`壁纸图片缺失：${source}`)
    }
    await fs.copyFile(source, join(imageDir, item.file))
    referencedWallpaperIds.push(id)
  }

  const configPath = join(outputDir, 'assets', 'js', 'wallpaper-config.js')
  const configScript = `// 由 Casepet 生成，请勿手动修改；重新应用会覆盖。\nwindow.CASEPET_WALLPAPER_CONFIG = ${JSON.stringify(browser, null, 2)};\n`
  await fs.writeFile(configPath, configScript, 'utf8')

  const infoPath = join(outputDir, 'LivelyInfo.json')
  const info = buildLivelyInfo(config, browser, previewWallpaperId)
  await fs.writeFile(infoPath, `${JSON.stringify(info, null, 2)}\n`, 'utf8')

  const propertiesPath = join(outputDir, 'LivelyProperties.json')
  await fs.writeFile(
    propertiesPath,
    `${JSON.stringify(buildLivelyProperties(config), null, 2)}\n`,
    'utf8'
  )

  return {
    outputDir,
    indexPath: join(outputDir, 'index.html'),
    infoPath,
    propertiesPath,
    configPath,
    previewWallpaperId,
    referencedWallpaperIds
  }
}
