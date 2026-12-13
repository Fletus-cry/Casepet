export {}

declare global {
  interface Window {
    // 用户提供的 spine-webgl 4.2 运行时，无官方类型声明
    spine: any
  }
}
