// 主进程与独立壁纸宿主进程之间的本地控制协议常量。

export const WALLPAPER_WORKER_FLAG = '--wallpaper-host'
export const WALLPAPER_WORKER_STATE_FILE = 'wallpaper-host.json'
export const WALLPAPER_WORKER_LOGIN_NAME = 'CasepetWallpaperHost'

export interface WallpaperWorkerState {
  pid: number
  port: number
  token: string
  startedAt: number
}

export interface WallpaperWorkerStatus {
  ok: boolean
  pid: number
  initialized: boolean
  ready: boolean
  running: boolean
  attached: boolean
  hostClass: string
  hwnd: string | null
  lastError: string | null
}
