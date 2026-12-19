# 壁纸资源包格式

Casepet 的动态壁纸、静态壁纸列表和可选 Lively 导出都由 manifest 驱动，不再内置固定四张图。
时段数量可以是 1..N，`mode: "static"` 的组固定只有 1 张图并全天显示。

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
      "name": "静态图",
      "category": "独立图 · 静态",
      "mode": "static",
      "slots": [{ "id": "still-pack", "label": "全天", "file": "images/still.png" }]
    }
  ]
}
```

字段说明：

- `group.id`：组 id，唯一；同时用于把静态壁纸列表分区。
- `group.name`：组显示名，也用于生成默认图片名。
- `group.mode`：`time`（时间组）或 `static`（静态组，必须且只能 1 个 slot）。
- `group.category`（可选）：静态壁纸列表的分组标题，缺省为 `group.name`。
- `slot.id`（可选）：图片 id，全局唯一；建议显式提供以保持用户配置稳定。
  缺省为 `<group-id>-<序号>`。
- `slot.time`：`HH:MM`；时间组必填，静态组缺省 `00:00`。
- `slot.label`：时段名，缺省 `时段 N` / 静态组 `全天`。
- `slot.name`（可选）：图片显示名；缺省为 `<组名> · <时段名>` 或静态组名。
- `slot.file`：相对于 manifest 所在目录的图片路径；禁止绝对路径和 `..`。
- 非法时段会被跳过；时间重复是允许的，同一分钟由排序后靠后的时段生效。

新增资源包后重启 Casepet 生效；内置宿主热更新时会重新读取 manifest。
