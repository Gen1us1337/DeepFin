// 通过 CDP 在真实页面上下文里跑交互自测（纯 DOM click/input/change/submit 事件）。
import fs from 'node:fs';

const PORT = process.env.CDP_PORT || '50559';
const BASE = 'file:///C:/Users/Administrator/DS%20Bot/DeepFin/design/ui-prototype.html';
const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = list.find(t => t.type === 'page');
if (!page) throw new Error('no page target');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0; const pending = new Map(); let errors = [];
ws.onmessage = ev => {
  const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
  if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); return; }
  if (msg.method === 'Runtime.exceptionThrown') { const d = msg.params.exceptionDetails; errors.push('EXCEPTION: ' + (d.exception && d.exception.description ? d.exception.description : d.text)); }
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push('CONSOLE.ERROR: ' + msg.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 300));
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

const PRE = `
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const Q = s => document.querySelector(s);
  const QA = s => Array.from(document.querySelectorAll(s));
  const click = s => { const el = typeof s === 'string' ? Q(s) : s; if (!el) throw new Error('click: missing ' + s); el.click(); return el; };
  const setVal = (s, v) => { const el = typeof s === 'string' ? Q(s) : s; if (!el) throw new Error('setVal: missing ' + s); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const sel = (s, v) => { const el = typeof s === 'string' ? Q(s) : s; if (!el) throw new Error('sel: missing ' + s); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
  const waitFor = async (fn, ms = 6000, label = '') => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (fn()) return true; } catch (e) {} await sleep(40); } throw new Error('timeout ' + label); };
  const ok = (cond, msg) => { if (!cond) throw new Error('assert failed: ' + msg); checks.push(msg); };
  const toastText = () => (Q('#toastRoot') ? Q('#toastRoot').textContent : '');
  const go = async (hash) => { location.hash = hash; await sleep(120); };
  const pngBytes = () => Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
`;

let runSeq = 0;
async function load(hash) {
  errors = [];
  // 每轮加唯一 query，强制整页重载，避免同 URL 仅 hash 变化导致状态沿用
  await send('Page.navigate', { url: `${BASE}?theme=light&g=${++runSeq}#${hash}` });
  await sleep(1000);
}
async function group(name, body, hash = '/library') {
  await load(hash);
  const expr = `(async () => { const checks = []; try { ${PRE}\n${body}\n return JSON.stringify({ ok: true, checks }); } catch (e) { return JSON.stringify({ ok: false, error: String(e && e.message || e), checks }); } })()`;
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) {
    console.log(`\n[${name}] EVAL EXCEPTION: ${JSON.stringify(r.exceptionDetails).slice(0, 500)}`);
    return false;
  }
  const out = JSON.parse(r.result.value);
  console.log(`\n[${name}] ${out.ok ? 'PASS' : 'FAIL'} (${out.checks.length} checks)${out.ok ? '' : ' :: ' + out.error}`);
  if (!out.ok) console.log('  passed so far:', out.checks.slice(-4).join(' | '));
  if (errors.length) console.log('  JS errors:', errors.join(' || ').slice(0, 600));
  return out.ok && errors.length === 0;
}

const results = [];
results.push(await group('G1 路由/主题/书库筛选/导入/作品筛选', `
  // 路由
  click('a.nav-item[href="#/works"]'); await waitFor(() => location.hash === '#/works' && !!Q('.works-page'), 2000); ok(!!Q('.works-page'), '导航到我的作品');
  click('.work-card'); await waitFor(() => location.hash === '#/work/1' && !!Q('.desk'), 2000); ok(!!Q('.desk'), '点击作品进入创作台');
  click('a.nav-item[href="#/taste"]'); await waitFor(() => location.hash === '#/taste' && !!Q('.taste-page'), 2000); ok(!!Q('.taste-page'), '导航到我的口味');
  click('a.nav-item[href="#/settings"]'); await waitFor(() => location.hash === '#/settings' && !!Q('.settings-page'), 2000); ok(!!Q('.settings-page'), '导航到设置');
  click('a.nav-item[href="#/library"]'); await waitFor(() => location.hash === '#/library' && !!Q('.library-page'), 2000); ok(!!Q('.library-page'), '导航回参考书库');
  // 主题切换
  click('#sidebar .theme-opt[data-theme="dark"]'); await sleep(100);
  ok(document.documentElement.dataset.theme === 'dark', '切到暗色主题'); ok(localStorage.getItem('deepfin.theme') === 'dark', '暗色主题已记住');
  ok(Q('#sidebar .theme-opt[data-theme="dark"]').classList.contains('active'), '侧栏暗色按钮高亮');
  click('#sidebar .theme-opt[data-theme="light"]'); await sleep(100);
  ok(document.documentElement.dataset.theme === 'light' && localStorage.getItem('deepfin.theme') === 'light', '切回亮色并记住');
  // 筛选
  click('[data-action="set-library-filter"][data-filter="pending"]'); await sleep(80);
  ok(QA('.book-card').length === 1 && Q('.book-card .book-name').textContent === '南方有雪', '待分析筛选：1 本《南方有雪》');
  click('[data-action="set-library-filter"][data-filter="all"]'); await sleep(80);
  ok(QA('.book-card').length === 4, '全部筛选：4 本');
  // 导入：示例文件
  click('.page-actions [data-action="open-import"]'); await waitFor(() => !!Q('#importFile'), 1500); ok(!!Q('#dropzone'), '打开导入弹窗（拖拽区 + 文件输入）');
  click('[data-action="import-demo"]'); await sleep(120); ok(QA('.file-picked').length === 1, '导入解析中显示文件名');
  await waitFor(() => state.modal === null && state.books.length === 5, 3000, 'demo import');
  ok(state.books[4].title === '雾中列岛' && state.books[4].status === 'pending', '示例导入新增《雾中列岛》（待分析）');
  ok(QA('.book-card').length === 5 && QA('.side-item').length === 5 && !!Q('.side-add'), '列表与侧栏同步新增（5 本书 + 导入按钮）');
  // 导入：真实文件对象（本地模拟解析）
  click('.page-actions [data-action="open-import"]'); await waitFor(() => !!Q('#importFile'), 1500);
  const f = new File(['第一章 测试内容'], '我的测试书.txt', { type: 'text/plain' });
  const dt = new DataTransfer(); dt.items.add(f);
  const inp = Q('#importFile'); inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true }));
  await waitFor(() => state.modal === null && state.books.length === 6, 3000, 'file import');
  ok(state.books[5].title === '我的测试书', '选择文件导入：《我的测试书》');
  // 作品筛选空状态
  click('a.nav-item[href="#/works"]'); await waitFor(() => !!Q('.works-page'), 1500);
  click('[data-action="set-works-filter"][data-filter="done"]'); await sleep(80);
  ok(Q('.works-page .empty h3').textContent.includes('已完结'), '作品「已完结」筛选显示空状态');
  click('[data-action="set-works-filter"][data-filter="all"]'); await sleep(80);
  ok(QA('.work-card').length === 2, '作品筛选恢复：2 部作品');
`));

results.push(await group('G2 口味报告：分析/重新分析/补充说明/章节预览/CTA/空状态', `
  await go('#/book/4'); await waitFor(() => !!Q('.report-page'), 1500);
  ok(Q('.bh-title').textContent === '南方有雪', '打开待分析书《南方有雪》');
  ok(!!Q('.report-main .empty') && Q('.report-main .empty h3').textContent.includes('还没有口味报告'), '未分析时显示空状态');
  click('.bh-actions [data-action="analyze"]'); await sleep(150);
  ok(!!Q('.analysis-card') && !!Q('#anFill'), '点击开始分析：出现进度动画');
  ok(Q('.bh-actions [data-action="analyze"]').disabled === true, '分析中按钮禁用');
  await waitFor(() => state.analysis === null && state.books.find(b => b.id === 4).status === 'done', 11000, 'analysis 1');
  ok(!!Q('.dims-grid') && QA('.dim-card').length === 4, '分析完成：四张维度卡（文风/结构/内容/雷点）');
  ok(Q('.bh-time').textContent.includes('刚刚') && state.books.find(b => b.id === 4).lastAnalyzed === '刚刚', '上次分析时间更新为「刚刚」');
  ok(QA('.quote-card').length === 2 && !!Q('[data-action="write-from-book"]'), '原文例句与「按这个口味开始写」出现');
  ok(Q('.note-meta') && Q('.note-meta').textContent.includes('已分析 1 次'), '关键词卡显示已分析 1 次');
  // 重新分析
  click('.bh-actions [data-action="analyze"]'); await sleep(120);
  ok(!!Q('.analysis-card'), '重新分析：进度条再次出现');
  await waitFor(() => state.analysis === null && state.books.find(b => b.id === 4).analysisCount === 2, 11000, 'analysis 2');
  ok(Q('.note-meta').textContent.includes('已分析 2 次'), '重新分析完成，次数累计为 2');
  // 补充说明
  click('.bh-actions [data-action="edit-note"]'); await waitFor(() => !!Q('#noteInput'), 1500);
  setVal('#noteInput', '分析时请重点留意结尾的留白，不要只看情节。');
  Q('#modalForm').requestSubmit(); await waitFor(() => state.modal === null, 1500);
  ok(state.books.find(b => b.id === 4).note.includes('结尾的留白'), '补充说明已保存到数据');
  ok(Q('.note-body') && Q('.note-body').textContent.includes('结尾的留白'), '补充说明显示在侧栏卡片');
  // 章节预览
  click('.chapter-toggle'); await sleep(80);
  ok(Q('.chapter-toggle').getAttribute('aria-expanded') === 'true' && !Q('[data-ch-text]').hidden, '原书章节预览可展开试读');
  click('.chapter-toggle'); await sleep(80);
  ok(Q('[data-ch-text]').hidden === true, '章节预览可再次收起');
  // 复制例句
  click('.quote-card [data-action="copy"]'); await sleep(150);
  ok(toastText().includes('已复制'), '复制例句出现 toast');
  // CTA → 新建作品弹窗预选口味
  click('[data-action="write-from-book"]'); await waitFor(() => !!Q('#modalForm'), 1500);
  ok(state.modal && state.modal.type === 'work', '「按这个口味开始写」打开新建作品弹窗');
  ok(QA('.pick-chip.selected').length === 2 && QA('.pick-chip.selected')[1].textContent.includes('南方有雪'), '弹窗已预选全局画像 + 本书口味');
  click('.modal [data-action="close-modal"]'); await sleep(100); ok(state.modal === null, '关闭新建作品弹窗');
  // 回书库：待分析清空 → 空状态
  await go('#/library'); await waitFor(() => !!Q('.library-page'), 1500);
  click('[data-action="set-library-filter"][data-filter="pending"]'); await sleep(80);
  ok(Q('.library-page .empty h3').textContent.includes('待分析的参考书已经清空'), '待分析清空后显示空状态');
  click('[data-action="set-library-filter"][data-filter="all"]'); await sleep(60);
`));

results.push(await group('G3 我的口味：全局画像 / 编辑补充 / 重新归纳', `
  await go('#/taste'); await waitFor(() => !!Q('.taste-page'), 1500);
  ok(QA('.pref-card').length === 4 && Q('.pref-card .pref-title').textContent === '修罗场', '偏好情节 4 张（含修罗场）');
  ok(QA('.source-chip').length === 3, '来源书籍 3 本');
  const ta = Q('#tasteNoteInput'); setVal(ta, '最近更想看群像戏份多一点，少一点感情线拉扯。');
  click('[data-action="taste-save"]'); await sleep(120);
  ok(state.tasteNote.includes('群像戏份'), '全局补充已保存到数据');
  ok(Q('.note-current').textContent.includes('群像戏份') && Q('#tasteNoteState').textContent.includes('已保存'), '全局补充显示在「当前生效」与保存状态');
  click('[data-action="taste-clear"]'); await sleep(120);
  ok(state.tasteNote === '' && Q('.note-current').textContent.includes('还没有全局补充'), '清空全局补充');
  click('#tasteRefreshBtn'); await sleep(150);
  ok(Q('#tasteRefreshBtn').disabled === true, '重新归纳中按钮禁用');
  await waitFor(() => state.tasteRefreshedAt === '刚刚' && state.ui.tasteBusy === false, 3000, 'taste refresh');
  ok(Q('#tasteRefreshedAt').textContent === '刚刚', '重新归纳完成并更新时间');
  ok(toastText().includes('更新全局画像'), '重新归纳出现 toast');
`));

results.push(await group('G4 创作台：模式提示 / 快捷指令 / 发送消息 / 全自动连写 / 右栏 / 人物抽屉', `
  await go('#/work/1'); await waitFor(() => !!Q('.desk'), 1500);
  // 模式切换提示
  click('[data-action="switch-mode"][data-value="fanfic"]'); await sleep(120);
  ok(state.works[0].mode === 'fanfic' && Q('#modeHint').textContent.includes('沿用原书人物设定与世界观'), '切到同人续写·改写：提示文案更新');
  ok(!!Q('.ref-chip') && toastText().includes('同人续写'), '显示参照书角标 + toast 提示');
  click('[data-action="switch-mode"][data-value="original"]'); await sleep(120);
  ok(Q('#modeHint').textContent.includes('借参考书的文风与情节描写方式'), '切回原创参照：提示文案更新');
  // 快捷指令
  const before = state.works[0].chat.length;
  click('.chip[data-text="根据大纲写下一章"]'); await sleep(80);
  ok(!!Q('#typingMsg') && Q('#chatInput').disabled === true, '点 chip 后出现「书写中…」且输入框禁用');
  await waitFor(() => state.writing === null, 3000, 'chip reply');
  ok(state.works[0].chat.length === before + 2, '快捷指令追加了用户消息 + AI 回复');
  const last = state.works[0].chat[state.works[0].chat.length - 1];
  ok(last.draft && last.draft.title.includes('第 4 章 回声'), 'AI 回复带草稿卡（第 4 章 回声）');
  ok(toastText().includes('草稿已写入'), '草稿写入 toast');
  // 输入框发送
  setVal('#chatInput', '把结尾改得更克制一点'); Q('#composerForm').requestSubmit(); await sleep(80);
  ok(!!Q('#typingMsg'), '发送消息后出现「书写中…」');
  await waitFor(() => state.writing === null, 3000, 'custom reply');
  const last2 = state.works[0].chat[state.works[0].chat.length - 1];
  ok(last2.draft && last2.draft.title.includes('修订稿') && state.works[0].chat.length === before + 4, '发送消息后返回预设的克制修订稿');
  // 全自动连写
  click('[data-action="switch-rhythm"][data-value="auto"]'); await sleep(100);
  ok(state.auto && state.auto.active === true && !!Q('#autoBar'), '切到全自动连写：出现进度条与暂停按钮');
  ok(Q('#autoTitle').textContent.includes('全自动连写中') && Q('#autoBtn').textContent.includes('暂停'), '全自动连写状态文案与暂停按钮');
  const p0 = state.auto.progress; await sleep(800);
  ok(state.auto.progress > p0 && Q('#autoFill').style.width !== '0%', '进度条自动前进');
  click('#autoBtn'); await sleep(80);
  ok(state.auto.paused === true && Q('#autoTitle').textContent.includes('已暂停') && Q('#autoBtn').textContent.includes('继续连写'), '暂停：状态变为已暂停，按钮变继续连写');
  const pPaused = state.auto.progress; await sleep(650);
  ok(state.auto.progress === pPaused, '暂停期间进度不再前进');
  click('#autoBtn'); await sleep(80);
  ok(state.auto.paused === false && Q('#autoTitle').textContent.includes('全自动连写中'), '继续连写：恢复运行');
  state.auto.progress = 97;
  await waitFor(() => state.auto && state.auto.done === true, 3500, 'auto finish');
  ok(Q('#autoBar').classList.contains('done') && Q('#autoTitle').textContent.includes('已完成'), '全自动连写完成：进度条变为完成态');
  ok(state.works[0].chaptersDone === 4 && state.works[0].outline[0].chapters[3].status === 'done', '完成后章节写入大纲（第 4 章 回声）');
  const last3 = state.works[0].chat[state.works[0].chat.length - 1];
  ok(last3.draft && last3.draft.title.includes('第 4 章 回声'), '完成后追加 AI 草稿消息');
  click('#autoBtn'); await sleep(100);
  ok(state.auto.done === false && state.auto.progress === 6 && Q('#autoTitle').textContent.includes('全自动连写中'), '「再演示一次」重新开始');
  click('[data-action="switch-rhythm"][data-value="collab"]'); await sleep(100);
  ok(state.auto === null && !Q('#autoBar') && state.works[0].rhythm === 'collab', '切回人机协作：停止并移除进度条');
  // 右栏 tabs
  click('[data-action="right-tab"][data-tab="outline"]'); await sleep(100);
  ok(QA('.out-card').length === 7 && QA('.out-card.writing').length === 1, '大纲：7 张章节卡，其中 1 张写作中');
  click('[data-action="right-tab"][data-tab="bible"]'); await sleep(100);
  ok(QA('.subtabs button').length === 4, '故事圣经：人物/世界/伏笔/时间线子标签');
  click('[data-action="bible-sub"][data-sub="threads"]'); await sleep(100);
  ok(QA('.bible-item').length === 3 && Q('.bible-item').textContent.includes('半枚船票'), '故事圣经·伏笔：3 条，含半枚船票');
  click('[data-action="right-tab"][data-tab="characters"]'); await sleep(100);
  ok(QA('.char-card').length === 3, '人物图鉴：3 张人物卡');
  // 人物抽屉 + 形象图
  click('.char-card'); await waitFor(() => !!Q('.drawer'), 1500);
  ok(Q('.drawer').textContent.includes('林晚') && Q('.drawer').textContent.includes('出场情节'), '点击人物卡打开详情抽屉（小传/出场情节/形象图）');
  click('[data-action="gen-portrait"]'); await sleep(100);
  ok(Q('[data-action="gen-portrait"]').disabled === true, '生成形象图：按钮进入生成中');
  await waitFor(() => CAST_LIBRARY.linwan.generated === true, 2500, 'gen portrait');
  ok(!!Q('.portrait-box.generated') && Q('.portrait-caption').textContent.includes('AI 形象图'), '生成完成：抽屉显示形象图');
  const file = new File([pngBytes()], '测试头像.png', { type: 'image/png' });
  const dt = new DataTransfer(); dt.items.add(file);
  const up = Q('[data-change="char-upload"]'); up.files = dt.files; up.dispatchEvent(new Event('change', { bubbles: true }));
  await waitFor(() => CAST_LIBRARY.linwan.customImageName === '测试头像.png', 2500, 'upload');
  ok(!!Q('.portrait-box img') && Q('.portrait-caption').textContent.includes('测试头像.png'), '上传本地图片：本地预览显示在形象图区');
  click('.drawer [data-action="close-overlay"]'); await sleep(100);
  ok(!Q('.drawer'), '关闭人物抽屉');
  // 作品 2：默认全自动连写 → 初始暂停态
  await go('#/work/2'); await waitFor(() => state.route === '/work/2' && !!Q('.desk'), 1500);
  ok(!!Q('#autoBar') && Q('#autoBar').classList.contains('paused') && Q('#autoTitle').textContent.includes('已暂停'), '全自动连写的作品进入时显示暂停态进度条');
  ok(Q('#autoBtn').textContent.includes('继续连写') && Q('.char-list').textContent.includes('艾德里安'), '作品 2：继续连写按钮 + 对应人物卡');
  ok(Q('#modeHint').textContent.includes('同人续写·改写'), '作品 2：同人续写模式提示');
`));

results.push(await group('G5 我的作品：筛选 / 新建弹窗 / 校验 / 新作品空状态与示例生成 / 聊天', `
  await go('#/works'); await waitFor(() => !!Q('.works-page'), 1500);
  ok(QA('.work-card').length === 2, '作品列表 2 部');
  click('[data-action="set-works-filter"][data-filter="done"]'); await sleep(80);
  ok(Q('.works-page .empty h3').textContent.includes('还没有已完结的作品'), '「已完结」空状态');
  click('[data-action="set-works-filter"][data-filter="all"]'); await sleep(80);
  // 打开新建作品
  click('.page-actions [data-action="open-work-modal"]'); await waitFor(() => !!Q('#modalForm'), 1500);
  ok(!!Q('#wmTitle') && !!Q('#wmInsp') && QA('.pick-chip').length >= 4 && QA('.choice-card').length === 4, '新建作品弹窗：作品名/灵感/口味多选/模式/节奏/每章字数');
  Q('#modalForm').requestSubmit(); await sleep(100);
  ok(state.modal && state.modal.type === 'work' && toastText().includes('起个名字'), '空作品名校验：toast 提示并保持弹窗');
  setVal('#wmTitle', '替身千金'); setVal('#wmInsp', '一场身份互换的豪门旧案。');
  click('[data-action="wm-taste"][data-id="2"]'); await sleep(60);
  click('[data-action="wm-mode"][data-value="fanfic"]'); await sleep(60);
  click('[data-action="wm-rhythm"][data-value="collab"]'); await sleep(60);
  click('[data-action="wm-words"][data-value="3200"]'); await sleep(60);
  ok(Q('#wmTitle').value === '替身千金' && Q('#wmInsp').value.includes('身份互换'), '弹窗重绘后已填作品名/灵感保持');
  ok(state.modal.draft.mode === 'fanfic' && state.modal.draft.rhythm === 'collab' && state.modal.draft.wordsPerChapter === 3200, '弹窗选项状态正确（同人 / 人机协作 / 3200 字）');
  ok(state.modal.draft.tasteIds.includes('2') && state.modal.draft.tasteIds.includes('global'), '口味档案可多选（全局 + 《潮汐来信》）');
  Q('#modalForm').requestSubmit(); await waitFor(() => location.hash === '#/work/3' && !!Q('.desk'), 2000, 'create work');
  ok(state.works.length === 3 && state.works[2].title === '替身千金', '新建作品成功，跳转到创作台');
  ok(state.works[2].mode === 'fanfic' && state.works[2].rhythm === 'collab' && state.works[2].wordsPerChapter === 3200, '新作品设置已保存');
  ok(!!Q('.side-panel .rp-empty') && Q('.side-panel .rp-empty h4').textContent.includes('还没有人物设定'), '新作品：人物图鉴空状态');
  click('[data-action="seed-work"]'); await sleep(120);
  ok(QA('.char-card').length === 3 && state.works[2].outline.length === 2 && !!state.works[2].bible, '空状态按钮：生成示例人物/大纲/故事圣经');
  const c0 = state.works[2].chat.length;
  click('.chip[data-text="根据大纲写下一章"]'); await sleep(80);
  ok(!!Q('#typingMsg'), '新作品聊天：出现书写中');
  await waitFor(() => state.writing === null, 3000, 'new work reply');
  const last = state.works[2].chat[state.works[2].chat.length - 1];
  ok(state.works[2].chat.length === c0 + 2 && last.draft && last.draft.title.includes('第 1 章 开场'), '新作品按示例大纲回复第 1 章草稿');
  click('[data-action="right-tab"][data-tab="outline"]'); await sleep(100);
  ok(QA('.out-card').length === 4 && QA('.out-card.todo').length === 4, '新作品大纲：4 章待写');
`));

results.push(await group('G6 设置：模型 API / 人设 / 口吻开关 / 外观 / 关于', `
  await go('#/settings'); await waitFor(() => !!Q('.settings-page'), 1500);
  ok(QA('.api-card').length === 2 && QA('.persona-row').length === 3, '设置页：2 组模型 API + 3 个人设');
  ok(document.body.textContent.includes('娇羞女仆大肥鱼') && document.body.textContent.includes('PolyForm Noncommercial 1.0.0'), '内置人设与许可证可见');
  // 测试连接
  click('[data-action="test-api"][data-group="text"]'); await sleep(120);
  ok(Q('[data-action="test-api"][data-group="text"]').disabled === true && Q('#apiStatus-text').textContent.includes('连接中'), '测试连接：进入连接中状态');
  await waitFor(() => state.settings.api.text.status === 'ok', 2500, 'test api');
  ok(Q('#apiStatus-text').textContent.includes('已连接') && state.settings.api.text.latency > 0, '测试连接成功：状态与延迟显示');
  ok(toastText().includes('连接成功'), '测试连接 toast');
  // 拉取模型
  click('[data-action="fetch-models"][data-group="text"]'); await sleep(100);
  await waitFor(() => state.settings.api.text.models.length >= 2, 2500, 'fetch models');
  ok(QA('#apiModels-text .model-chip').length === 2, '拉取模型：显示可用模型 chips');
  const chips = QA('#apiModels-text .model-chip'); chips[1].click(); await sleep(80);
  ok(state.settings.api.text.model === 'deepseek-reasoner' && Q('#apiModel-text').value === 'deepseek-reasoner', '点击模型 chip 填入模型输入框');
  // 切换预设
  sel('#apiPreset-text', 'dashscope'); await sleep(120);
  ok(state.settings.api.text.base.includes('dashscope') && Q('#apiBase-text').value.includes('dashscope') && Q('#apiModel-text').value === 'qwen-plus', '切换提供商预设：Base URL / 模型自动更新');
  ok(state.settings.api.text.status === 'idle' && Q('#apiStatus-text').textContent.includes('未测试'), '切换预设后连接状态重置');
  // API Key 明暗切换
  const keyInp = Q('#apiKey-text');
  click('[data-action="toggle-key"][data-target="apiKey-text"]'); await sleep(50);
  ok(keyInp.type === 'text', 'API Key 密码框可切换为明文');
  click('[data-action="toggle-key"][data-target="apiKey-text"]'); await sleep(50);
  ok(keyInp.type === 'password', 'API Key 可再次隐藏');
  // 人设：新增 + 即时预览
  click('[data-action="persona-new"]'); await waitFor(() => !!Q('#modalForm'), 1500);
  setVal('#pmName', '测试人设'); setVal('#pmDesc', '轻快、爱用比喻的写作搭档。'); setVal('#pmExample', '这句可以再轻一点，像羽毛落在水面上。');
  await sleep(60);
  ok(Q('#personaPreview .mini-bubble').textContent.includes('羽毛落在水面上'), '人设弹窗：示例语气即时预览为气泡');
  Q('#modalForm').requestSubmit(); await waitFor(() => state.modal === null, 1500);
  ok(state.personas.length === 4 && document.body.textContent.includes('测试人设'), '新增人设成功并显示在列表');
  const newP = state.personas[3];
  click('[data-action="persona-edit"][data-id="' + newP.id + '"]'); await waitFor(() => !!Q('#modalForm'), 1500);
  ok(Q('#pmName').value === '测试人设', '编辑人设：回填已有内容');
  setVal('#pmName', '测试人设改'); Q('#modalForm').requestSubmit(); await waitFor(() => state.modal === null, 1500);
  ok(state.personas.find(p => p.id === newP.id).name === '测试人设改', '编辑人设保存成功');
  // 口吻开关
  click('[data-action="toggle-tone"][data-tone="chat"]'); await sleep(100);
  ok(state.settings.tones.chat.enabled === true && Q('#tone-chat select').disabled === false, '开启创作对话口吻：人设选择可用');
  sel('#tone-chat select', 'fish'); await sleep(100);
  ok(state.settings.tones.chat.personaId === 'fish' && Q('#tone-chat .mini-bubble').textContent.includes('主人'), '创作对话口吻切换为「娇羞女仆大肥鱼」并预览气泡');
  click('[data-action="toggle-tone"][data-tone="report"]'); await sleep(100);
  sel('#tone-report select', 'fish'); await sleep(100);
  ok(state.settings.tones.report.enabled === true && state.settings.tones.report.personaId === 'fish', '口味分析报告口吻独立开启并选择人设');
  click('[data-action="toggle-tone"][data-tone="report"]'); await sleep(100);
  ok(state.settings.tones.report.enabled === false && Q('#tone-report select').disabled === true && !!Q('#tone-report .mini-bubble.off'), '关闭口味分析报告口吻：选择禁用并显示默认口吻');
  // 删除新增人设
  click('[data-action="persona-delete"][data-id="' + newP.id + '"]'); await sleep(120);
  ok(state.personas.length === 3 && !state.personas.some(p => p.id === newP.id), '删除自定义人设');
  // 外观
  click('.theme-card[data-theme="dark"]'); await sleep(100);
  ok(document.documentElement.dataset.theme === 'dark' && Q('.theme-card[data-theme="dark"]').classList.contains('active'), '外观卡片切到暗色');
  click('.theme-card[data-theme="light"]'); await sleep(100);
  ok(document.documentElement.dataset.theme === 'light' && localStorage.getItem('deepfin.theme') === 'light', '外观卡片切回亮色并记住');
  // 复制路径
  click('.about-row [data-action="copy"]'); await sleep(150);
  ok(toastText().includes('已复制'), '复制本地数据路径 toast');
  // Esc 关闭弹窗
  click('[data-action="persona-new"]'); await waitFor(() => !!Q('#modalForm'), 1500);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(80);
  ok(state.modal === null && Q('#overlayRoot').innerHTML === '', 'Esc 关闭弹窗');
`));

const passed = results.filter(Boolean).length;
console.log(`\n===== ${passed} / ${results.length} groups passed =====`);
ws.close();
process.exit(passed === results.length ? 0 : 1);
