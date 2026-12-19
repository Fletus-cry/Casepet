# 壁纸资源包格式

Casepet 的动态壁纸、静态壁纸列表和可选 Lively 导出都由 manifest 驱动，不再内置固定四张图。
时间组的时段数量可以是 1..N；`mode: "static"` 的组可以包含 1..32 个 slot，每个 slot 都是一张全天显示的独立静态壁纸。
新增或修改资源包后无需重启 Casepet：打开主题面板、点击「刷新壁纸库」或由文件监听自动推送后即可看到变化。

## 目录

```
resources/wallpapers/
├── manifest.json                 # 内置包（随程序分发）
├── *.png                         # 内置图片
└── packs/
    └── <pack-id>/
        ├── manifest.json         # 扩展包（后续 Casepet-resourse 投放位置）
        └── images/...            # 图片，路径相对于本 manifest
```

用户目录同样支持：

```
<userData>/wallpapers/manifest.json
<userData>/wallpapers/packs/<pack-id>/manifest.json
```

加载顺序为内置包 → `resources/wallpapers/packs` → 用户根 manifest → 用户 `packs`；
重复的 group id / image id 以先出现的为准，因此内置壁纸不会被资源包覆盖。

主进程会监听 `<userData>/wallpapers`、`<userData>/wallpapers/packs` 与每个已存在的 pack 目录，
变化后 300ms 防抖重新扫描，并把新的静态壁纸列表、组预设和时段图片选项推送给已打开的主题面板。
如果当前动态壁纸引用的图片被删除，面板会提示具体图片并回退到可用壁纸，不会崩溃。

## manifest

```json
{
  "schemaVersion": 1,
  "id": "example-pack",
  "name": "示例资源包",
  "groups": [
    {
      "id": "morning-noon-night",
      "name": "三段式",
      "mode": "time",
      "slots": [
        { "id": "pack-morning", "time": "06:00", "label": "清晨", "file": "images/morning.png" },
        { "id": "pack-noon", "time": "12:00", "label": "正午", "file": "images/noon.png" },
        { "id": "pack-night", "time": "21:00", "label": "夜晚", "file": "images/night.png" }
      ]
    },
    {
      "id": "still-pack",
      "name": "静态合辑",
      "category": "独立图 · 静态",
      "mode": "static",
      "slots": [
        { "id": "still-spring", "label": "春", "file": "images/spring.png" },
        { "id": "still-summer", "label": "夏", "file": "images/summer.png" },
        { "id": "still-autumn", "label": "秋", "file": "images/autumn.png" }
      ]
    }
  ]
}
```

字段说明：

- `group.id`：组 id，唯一；同时用于把静态壁纸列表分区。
- `group.name`：组显示名，也用于生成默认图片名。
- `group.mode`：`time`（时间组）或 `static`（静态组，1..32 个 slot）。
- `group.category`（可选）：静态壁纸列表的分组标题，缺省为 `group.name`。
- `slot.id`（可选）：图片 id，全局唯一；建议显式提供以保持用户配置稳定。
  缺省为 `<group-id>-<序号>`。
- `slot.time`：`HH:MM`；时间组必填且同一组内不能重复，静态组可省略/忽略。
- `slot.label`：时段名，缺省 `时段 N`；静态组单 slot 缺省 `全天`，多 slot 缺省 `图片 N`。
- `slot.name`（可选）：图片显示名；缺省为 `<组名> · <时段名>`。
  旧的单 slot 静态组仍以组名显示，多 slot 静态组按 `<组名> · <slot 名>` 展示。
- `slot.file`：相对于 manifest 所在目录的图片路径；禁止绝对路径和 `..`。
- 非法时段会被跳过；时间组出现重复 `HH:MM` 时整组被拒绝，主题面板会列出重复时间，
  不再静默“后者覆盖”。超过 32 个 slot 的组只保留前 32 个并给出提示。
- 旧版用户配置若已存在重复时间，加载时仍按 last-wins 兼容显示并给出警告；用户修改后保存为无重复时间。
