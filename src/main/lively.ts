import { app, shell } from 'electron'
import { execFile } from 'node:child_process'
import { promises as fs, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import {
  DEFAULT_STATIC_WALLPAPER_ID,
  findWallpaper,
  normalizeDynamicWallpaper,
  type DynamicWallpaperConfig,
  type LivelyActionResult,
  type LivelySettings,
  type LivelyState,
  type LivelyStatus
} from '../shared/wallpapers'
import { buildLivelyPackage, type BuiltLivelyPackage } from './lively-package'
import { readLivelySettings, writeLivelySettings } from './lively-settings'
import { setSystemWallpaper, wallpaperDir, wallpaperPath } from './wallpaper'

const execFileAsync = promisify(execFile)
const PACKAGE_FOLDER = 'CasepetDynamicWallpaper'

let cachedSettings: LivelySettings | null = null

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'lively-wallpaper.json')
}

export function livelyPackageDir(): string {
  return join(app.getPath('userData'), 'lively', PACKAGE_FOLDER)
}

export function livelyTemplateDir(): string | null {
  const candidates = [
    join(process.resourcesPath, 'lively'),
    join(app.getAppPath(), 'resources', 'lively'),
    join(__dirname, '../../resources/lively')
  ]
  return candidates.find((dir) => existsSync(join(dir, 'index.html'))) ?? null
}

async function loadSettings(): Promise<LivelySettings> {
  if (!cachedSettings) {
    cachedSettings = await readLivelySettings(settingsPath())
  }
  return cachedSettings
}

async function persistSettings(settings: LivelySettings): Promise<LivelySettings> {
  cachedSettings = await writeLivelySettings(settingsPath(), settings)
  return cachedSettings
}

function localAppDataRoots(): string[] {
  const roots = new Set<string>()
  if (process.env.LOCALAPPDATA) roots.add(process.env.LOCALAPPDATA)
  if (process.env.USERPROFILE) {
    roots.add(join(process.env.USERPROFILE, 'AppData', 'Local'))
  }
  roots.add(join(homedir(), 'AppData', 'Local'))
  return [...roots]
}

function installRoots(): string[] {
  const roots: string[] = []
  for (const localAppData of localAppDataRoots()) {
    roots.push(join(localAppData, 'Lively Wallpaper'))
    roots.push(join(localAppData, 'Programs', 'Lively Wallpaper'))
  }
  if (process.env.ProgramFiles) roots.push(join(process.env.ProgramFiles, 'Lively Wallpaper'))
  if (process.env['ProgramFiles(x86)']) {
    roots.push(join(process.env['ProgramFiles(x86)'], 'Lively Wallpaper'))
  }
  return roots
}

interface LivelyEnvironment {
  supported: boolean
  libraryDir: string | null
  executablePath: string | null
}

async function detectEnvironment(): Promise<LivelyEnvironment> {
  const supported = process.platform === 'win32'
  let libraryDir: string | null = null
  let executablePath: string | null = null

  for (const root of installRoots()) {
    if (!libraryDir) {
      const candidates = [
        join(root, 'Library', 'Wallpapers'),
        join(root, 'Library')
      ]
      libraryDir = candidates.find((candidate) => existsSync(candidate)) ?? null
    }
    if (!executablePath) {
      const exe = join(root, 'Lively.exe')
      if (existsSync(exe)) executablePath = exe
    }
  }

  // 非标准安装目录时退回 where.exe 查找，仍找不到则交给 UI 给出可操作提示
  if (!executablePath && supported) {
    try {
      const result = await execFileAsync('where.exe', ['Lively.exe'], {
        windowsHide: true,
        timeout: 5000
      })
      const first = result.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => Boolean(line) && existsSync(line))
      if (first) {
        executablePath = first
        if (!libraryDir) {
          const localLib = join(first, '..', 'Library', 'Wallpapers')
          if (existsSync(localLib)) libraryDir = localLib
        }
      }
    } catch {
      // Lively 未加入 PATH，属于常见情况，不算错误
    }
  }

  return { supported, libraryDir, executablePath }
}

async function buildStatus(settings: LivelySettings): Promise<LivelyStatus> {
  const environment = await detectEnvironment()
  const packageDir = livelyPackageDir()
  const installedInfo = environment.libraryDir
    ? join(environment.libraryDir, PACKAGE_FOLDER, 'LivelyInfo.json')
    : ''
  return {
    supported: environment.supported,
    libraryDir: environment.libraryDir,
    executablePath: environment.executablePath,
    packageDir,
    templateDir: livelyTemplateDir(),
    installed: Boolean(installedInfo && existsSync(installedInfo)),
    installedAt: settings.installedAt,
    lastAppliedAt: settings.lastAppliedAt,
    lastStaticWallpaperId: settings.lastStaticWallpaperId
  }
}

export async function getLivelyState(): Promise<LivelyState> {
  const settings = await loadSettings()
  return {
    config: settings.dynamic,
    status: await buildStatus(settings)
  }
}

export async function saveLivelyConfig(value: unknown): Promise<LivelyState> {
  const settings = await loadSettings()
  const dynamic: DynamicWallpaperConfig = normalizeDynamicWallpaper(value)
  const next = await persistSettings({ ...settings, dynamic })
  return {
    config: next.dynamic,
    status: await buildStatus(next)
  }
}

async function generatePackage(settings: LivelySettings): Promise<BuiltLivelyPackage> {
  const templateDir = livelyTemplateDir()
  if (!templateDir) {
    throw new Error('未找到 Lively 壁纸模板（resources/lively），请重新安装 Casepet')
  }
  const wallpaperRoot = wallpaperDir()
  if (!existsSync(wallpaperRoot)) throw new Error('未找到内置壁纸资源')
  return buildLivelyPackage({
    config: settings.dynamic,
    outputDir: livelyPackageDir(),
    templateDir,
    wallpaperDir: wallpaperRoot
  })
}

function actionError(
  message: string,
  hint: string,
  state?: LivelyState
): LivelyActionResult {
  return { ok: false, error: message, hint, state }
}

export async function generateLivelyWallpaper(): Promise<LivelyActionResult> {
  const settings = await loadSettings()
  try {
    const built = await generatePackage(settings)
    const state = await getLivelyState()
    return {
      ok: true,
      packageDir: built.outputDir,
      state,
      hint: '壁纸包已生成，可先预览，或在 Lively 中手动添加该目录。'
    }
  } catch (error) {
    return actionError(errorText(error), '请检查 resources/lively 模板与 resources/wallpapers 是否完整。', await getLivelyState())
  }
}

async function installPackage(): Promise<{ built: BuiltLivelyPackage; state: LivelyState } | LivelyActionResult> {
  const settings = await loadSettings()
  const built = await generatePackage(settings)
  const environment = await detectEnvironment()
  if (!environment.supported) {
    return actionError(
      'Lively Wallpaper 仅支持 Windows',
      '当前系统仍可生成壁纸包并用浏览器预览，但无法安装到 Lively。'
    )
  }
  if (!environment.libraryDir) {
    return actionError(
      '未找到 Lively 壁纸库目录',
      `请先安装并启动一次 Lively Wallpaper。已尝试：${installRoots()
        .map((root) => join(root, 'Library', 'Wallpapers'))
        .join('；')}`
    )
  }

  const targetDir = join(environment.libraryDir, PACKAGE_FOLDER)
  try {
    await fs.rm(targetDir, { recursive: true, force: true })
    await fs.cp(built.outputDir, targetDir, { recursive: true })
  } catch (error) {
    return actionError(
      `写入 Lively 壁纸库失败：${errorText(error)}`,
      '请关闭 Lively 后重试，或检查壁纸库目录的写入权限。'
    )
  }

  const next = await persistSettings({ ...settings, installedAt: Date.now() })
  return {
    built: { ...built, outputDir: targetDir, infoPath: join(targetDir, 'LivelyInfo.json') },
    state: {
      config: next.dynamic,
      status: await buildStatus(next)
    }
  }
}

export async function installLivelyWallpaper(): Promise<LivelyActionResult> {
  try {
    const result = await installPackage()
    if ('ok' in result) return result
    return {
      ok: true,
      state: result.state,
      packageDir: result.built.outputDir,
      hint: '已复制到 Lively 壁纸库。可在 Lively 的“已安装”中看到 Casepet 动态时间壁纸。'
    }
  } catch (error) {
    return actionError(errorText(error), '请查看上方错误信息后重试。', await getLivelyState())
  }
}

export async function applyLivelyWallpaper(): Promise<LivelyActionResult> {
  try {
    const result = await installPackage()
    if ('ok' in result) return result

    const environment = await detectEnvironment()
    if (!environment.executablePath) {
      return actionError(
        '已复制到 Lively 壁纸库，但未找到 Lively.exe',
        '请打开 Lively → 添加壁纸 → 选择“CasepetDynamicWallpaper”，或手动指定 Lively 安装目录后重试。',
        result.state
      )
    }

    try {
      await execFileAsync(
        environment.executablePath,
        ['setwp', '--file', result.built.infoPath],
        { windowsHide: true, timeout: 20000 }
      )
    } catch (error) {
      return actionError(
        `Lively 设置壁纸失败：${errorText(error)}`,
        '请确认 Lively 已安装并可正常启动；也可在 Lively 中手动选择 Casepet 动态时间壁纸。',
        result.state
      )
    }

    const settings = await loadSettings()
    const next = await persistSettings({
      ...settings,
      dynamic: { ...settings.dynamic, enabled: true },
      lastAppliedAt: Date.now()
    })
    return {
      ok: true,
      state: {
        config: next.dynamic,
        status: await buildStatus(next)
      },
      hint: '已通过 Lively 应用动态时间壁纸；关闭 Casepet 后仍会按本地时间切换。'
    }
  } catch (error) {
    return actionError(errorText(error), '请查看上方错误信息后重试。', await getLivelyState())
  }
}

export async function restoreStaticWallpaper(): Promise<LivelyActionResult> {
  const settings = await loadSettings()
  const preferred =
    settings.lastStaticWallpaperId &&
    findWallpaper(settings.lastStaticWallpaperId)
      ? settings.lastStaticWallpaperId
      : DEFAULT_STATIC_WALLPAPER_ID
  const path = wallpaperPath(preferred) ?? wallpaperPath(DEFAULT_STATIC_WALLPAPER_ID)
  if (!path) {
    return actionError(
      '未找到可恢复的静态壁纸文件',
      '请确认 resources/wallpapers 完整后重试。',
      await getLivelyState()
    )
  }
  try {
    await setSystemWallpaper(path)
  } catch (error) {
    return actionError(
      `恢复静态壁纸失败：${errorText(error)}`,
      '设置系统壁纸需要 Windows 环境；可先用「预览」确认动态壁纸效果。',
      await getLivelyState()
    )
  }
  const next = await persistSettings({
    ...settings,
    dynamic: { ...settings.dynamic, enabled: false }
  })
  return {
    ok: true,
    state: {
      config: next.dynamic,
      status: await buildStatus(next)
    },
    hint: `已恢复静态壁纸「${findWallpaper(preferred)?.name ?? preferred}」。`
  }
}

export async function openLivelyPreview(): Promise<LivelyActionResult> {
  const settings = await loadSettings()
  try {
    const built = await generatePackage(settings)
    await shell.openExternal(pathToFileURL(built.indexPath).toString())
    return {
      ok: true,
      packageDir: built.outputDir,
      state: await getLivelyState(),
      hint: '已用默认浏览器打开预览；可在地址后追加 ?time=18:30&debug=1 模拟时间。'
    }
  } catch (error) {
    return actionError(errorText(error), '可先点击「壁纸包目录」检查生成结果。', await getLivelyState())
  }
}

export async function openLivelyPackageFolder(): Promise<LivelyActionResult> {
  const settings = await loadSettings()
  try {
    const built = await generatePackage(settings)
    const message = await shell.openPath(built.outputDir)
    if (message) {
      return actionError(`打开壁纸包目录失败：${message}`, '请手动打开上方路径。', await getLivelyState())
    }
    return {
      ok: true,
      packageDir: built.outputDir,
      state: await getLivelyState()
    }
  } catch (error) {
    return actionError(errorText(error), '请查看上方错误信息后重试。', await getLivelyState())
  }
}

// 用户主动应用静态壁纸时记录，并停用动态壁纸，保证“恢复静态壁纸”有明确目标
export async function rememberStaticWallpaper(id: string): Promise<void> {
  if (!findWallpaper(id)) return
  const settings = await loadSettings()
  await persistSettings({
    ...settings,
    lastStaticWallpaperId: id,
    dynamic: { ...settings.dynamic, enabled: false }
  })
}
