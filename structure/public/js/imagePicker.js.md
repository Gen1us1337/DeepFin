# public/js/imagePicker.js

## 职责
作品图片库选择器模态框（里程碑 4）：列出 `GET /projects/:id/images` 的图片（缩略图、类型标签、图注/情节描述），支持修改图注（PATCH）、临时上传本地图片（multipart，上传成功后自动选中）、点击「插入这张」/缩略图回调选中图片；供章节编辑器的「插入图片」使用，后续画图工坊可复用。

## 导出与签名
- `async openImagePicker({ projectId, onPick, title='选择插图' } = {}) -> void`：
  - 打开 `.modal-picker` 模态框：头部标题 + 关闭按钮；上传区（`input#pickerFile[type=file][accept="image/png,image/jpeg,image/webp"]` + 图注输入 `input#pickerCaption`（上传时作为 caption）+「上传本地图片」按钮 `[data-pick-action="upload"]`）；提示仅支持 PNG/JPG/WEBP 与大小限制由后端决定；图片网格 `.picker-grid`（每张卡片 `.picker-card`：可点击缩略图按钮 `.picker-thumb[data-pick-action="pick"][data-id]`、图注输入 `[data-pick-caption="<imageId>"]`、保存图注按钮 `[data-pick-action="save-caption"][data-id]`、类型/人物/时间元信息、「插入这张」按钮 `[data-pick-action="pick"][data-id]`）。
  - 数据：进入时 `api.get('/projects/<pid>/images')` 加载（失败显示错误与重试按钮 `[data-pick-action="reload"]`）；空态提示「还没有图片，先上传一张」。
  - 交互（模态框内事件委托，`data-pick-action`）：`cancel` → `closeModal()`；`reload` → 重新加载；`save-caption` → `PATCH /projects/<pid>/images/<imageId> { caption }` 成功更新本地列表并 toast「图注已保存」，失败 toast 错误；`upload` → 触发隐藏 `#pickerFile` 点击；`pick` → 取对应图片对象，`closeModal()` 后调用 `onPick(image)`。
  - `#pickerFile` change：校验有文件 → 设上传中状态 → `FormData(file, caption)` `POST /projects/<pid>/images` → 将该图片加入列表（置顶/选中）并自动 `onPick(newImage)` 关闭模态框 → 失败 toast 错误并恢复按钮；上传中禁用重复提交。
  - 关闭/清理：`onPick` 只在选中或上传成功时以图片对象调用；取消不调用；所有输入框值为用户已有图注。使用 `openModal/closeModal`，Esc 可关闭。
- 无其他导出；纯 UI 模块，不直接改章节 DOM（插入位置与块序列由 `work.js` 的 `insertImageBlock` 负责）。

## 调用方式
```js
import { openImagePicker } from '../imagePicker.js';
openImagePicker({ projectId: pid, title: '插入图片到章节', onPick: (img) => insertImageBlock(img) });
```
由 `pages/work.js` 的 `chapter-insert-image` 动作调用。

## 依赖
`./api.js`（get/post/patch/upload/mediaUrl）、`./ui.js`（icon/esc/toast/errorText/openModal/closeModal/emptyState/fmtDateTime）、`./content.js` 无关；模态框挂载到全局 `#overlayRoot`。

## 数据流
打开 → GET 图片库 → 渲染网格；上传：文件 → multipart POST → `images.json` + 文件 → `onPick(image)` → 章节编辑器插入图片块（`work.js` 同步 `st.images`）；保存图注：PATCH → 图片库 `caption` 更新（后续插入章节默认带入新图注）。

## 示例 / 选择器
- 输入：`#pickerFile`（上传）、`#pickerCaption`（上传图注）、每张卡片 `[data-pick-caption="<imageId>"]`；
- 按钮：`[data-pick-action="upload"|"pick"|"save-caption"|"cancel"|"reload"][data-id]`；
- 测试：`tests/ui/real-ui.mjs`（上传本地图自动插入 + 图库图注保存后选择插入 + 默认带入图注）。
