# public/js/pages/work.js

## 职责
单个作品页（`#/work/<id>`）——本里程碑为**占位页**（创作台留待里程碑 4）：读取作品详情并展示「作品已创建」横幅（仅当 `sessionStorage['deepfin.justCreated'] === id` 时，展示后移除）、作品头部（封面色、书名、状态徽标、模式/节奏标签、创建/更新时间）、「删除作品」（二次确认 → `DELETE /projects/:id` → 清缓存 → 回 `#/works`）、基础信息卡（一句话灵感、题材/标签、写作模式、创作节奏、每章字数、计划章数、视角、尺度、口味档案列表与权重、同人来源书书名）、口味与口味档案摘要、以及「创作台即将上线」提示卡（列出里程碑 4 将提供的逐章生成/对话式创作/大纲/故事圣经/自动连写等能力，附「返回作品列表」链接）。

## 导出与签名
- `export async function renderWork(container, ctx): Promise<void>`：`ctx.route.id` 为作品 id；读 `GET /projects/:id`；`justCreated` 标记消费；动作 `[data-work-action]`：`delete`（`confirmDialog({title:'删除这部作品？',…,danger:true})` → `api.del('/projects/:id')` → `store.invalidate('works')` → `emit('works:changed')` → `navigate('/works')`）、`retry`。加载/错误（404/网络）/删除中状态内联；`ctx.isActive()` 防过期写 DOM。

## 调用方式 / 参数 / 返回
由 `app.js` 路由 `work` 调用。依赖端点：`GET /api/v1/projects/:id`（返回 `{project, outline?, …}` 或项目详情）、`DELETE /api/v1/projects/:id`。`sessionStorage` 键 `deepfin.justCreated` 由 `work.js`（本页）创建后的 `workModal` 写入。

## 依赖
`api.js`、`store.js`（`invalidate`、`getCached('books')` 可选用于标题映射，详情已含口味档案摘要/来源书标题）、`ui.js`（`icon/esc/fmtWords/fmtNum/fmtDateTime/timeAgo/coverHtml/confirmDialog/toast/errorText/emptyState`）、`router.js`（`navigate`）。

## 数据流
创建成功 → `workModal` 存 `justCreated` 并导航 → 本页读取详情 → 头部显示「作品已创建」横幅（只显示一次）→ 用户删除需确认 → DELETE → 失效缓存 + 事件 → 返回作品列表。直接访问/刷新（无 justCreated）仍可看作品信息与删除；不存在则错误卡（返回列表/重试）。

## 示例
```js
const { project, profileRefs, sourceBook } = await api.get(`/projects/${encodeURIComponent(id)}`);
if (justCreated === id) { sessionStorage.removeItem('deepfin.justCreated'); showBanner = true; }
```

## 限制 / 备注
- 本页**没有**章节/大纲/对话/自动连写交互（创作台为里程碑 4），仅占位说明与基础信息；后端创作 API 已在里程碑 2 就绪（`docs/API.md` 第 12 节）。
- 删除不可恢复（二次确认文案已写明）；会级联删除该作品目录（后端处理）。
- 口味档案权重、来源书等展示字段取决于详情响应；缺失时以「—」占位，不报错。
