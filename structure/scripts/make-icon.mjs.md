# scripts/make-icon.mjs

## 职责
零依赖生成应用图标：纯 Node 标准库（`zlib` + 自实现 PNG 编码与 ICO 封装）绘制青蓝圆角底 + 白色小鱼（与 `public/favicon.svg` 同一意象），输出 `build/icon.png`（256×256）与 `build/icon.ico`（16/24/32/48/64/128/256 多尺寸 PNG-in-ICO），供 Electron 窗口/electron-builder `win.icon` 与启动器 `/win32icon` 使用。

## 导出与签名
CLI 脚本（无模块导出）。主要函数：
- `insideRoundedRect(x, y, r=0.225)`、`insideEllipse(x,y,cx,cy,rx,ry)`、`insidePolygon(x,y,pts)`：归一化坐标命中测试。
- `sampleColor(x, y)`：返回 `BG=[16,167,196]`（#10A7C4）/`FG=[255,255,255]`/`null`（圆角外透明）——背景、鱼身椭圆、尾鳍多边形、背鳍三角、眼睛（青蓝点）。
- `renderIcon(size)`：每像素 5×5 超采样抗锯齿 → RGBA Buffer。
- `encodePng(width,height,rgba)`：PNG 签名 + IHDR/IDAT（`zlib.deflateSync`，level 9）/IEND，带 CRC32。
- `buildIco(pngList)`：ICO 头（type=1）+ 目录项（32 位、PNG 数据偏移）+ PNG 数据。
- 主流程：写 `build/icon.png`、`build/icon.ico`，打印字节数与尺寸列表。

## 调用方式 / 参数 / 返回
`node scripts/make-icon.mjs`；被 `npm run build:win` 第一步调用。无参数；总是覆盖 `build/icon.png` 与 `build/icon.ico`；退出码 0。

## 依赖
Node 内置 `fs/promises`、`path`、`zlib`、`url`；无第三方库。产物被 `electron/main.cjs`（窗口图标）、`package.json` build 配置与 `scripts/build-launcher.mjs` 使用；`build/` 入库。

## 数据流
几何参数 → 超采样渲染每尺寸 RGBA → PNG 编码 → 写入 `build/icon.png`（256）→ 各尺寸 PNG 打包 ICO → 写入 `build/icon.ico`。

## 示例
```text
$ node scripts/make-icon.mjs
icon written: build/icon.ico (7210 bytes, 16/24/32/48/64/128/256px) · build/icon.png (3421 bytes)
```

## 限制 / 备注
- 图形为程序化近似（圆角底 + 椭圆鱼身/尾鳍/背鳍/眼），与 `favicon.svg` 线描鱼并非逐点一致，但同色系/同意象；如需精确矢量可用外部工具重生成 `build/icon.ico` 并更新本文档字节数。
- 透明圆角（ICO 外角 alpha=0）；小尺寸（16/24）下细节简化但可辨识。
