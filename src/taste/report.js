/**
 * 把单书口味档案渲染为可读 Markdown 报告（report.md）。
 * 纯函数，无副作用；不包含任何密钥或本机绝对路径。
 */

function quoteLines(quotes) {
  const list = Array.isArray(quotes) ? quotes : [];
  if (list.length === 0) return ['  > （无通过校验的引文）'];
  const lines = [];
  for (const q of list) lines.push(`  > “${q.text}”${q.source ? ` —— ${q.source}` : ''}`);
  return lines;
}

function freqBadge(entry) {
  return entry.frequency ? `（出现 ${entry.frequency} 次）` : '';
}

/**
 * @param {object} profile 单书档案（profile.json）
 * @param {object} [meta] 书籍元数据（title/author/charCount/chapterCount 等）
 * @returns {string} Markdown 文本
 */
export function buildReportMarkdown(profile, meta = {}) {
  const p = profile || {};
  const title = p.bookTitle || p.book || meta.title || '未命名';
  const lines = [];
  lines.push(`# 《${title}》口味报告`);
  lines.push('');
  const info = [];
  if (p.author || meta.author) info.push(`作者：${p.author || meta.author}`);
  if (meta.charCount) info.push(`约 ${meta.charCount} 字`);
  if (meta.chapterCount) info.push(`${meta.chapterCount} 章`);
  if (p.analyzedAt) info.push(`分析时间：${p.analyzedAt}`);
  if (p.model) info.push(`模型：${p.model}`);
  if (info.length) lines.push(info.join(' · '));
  if (p.sample) lines.push('', '> ⚠️ 示例数据：由演示接口生成，未调用真实模型，仅用于界面走查。');
  lines.push('');
  const rating = Number.isInteger(meta.userRating) ? meta.userRating : null;
  const noteText = String(meta.userNote || '').replace(/\s+/g, ' ').trim();
  if (rating || noteText) {
    lines.push('## 我的评分与说明');
    lines.push('');
    if (rating) lines.push(`- 我的评分：${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}（${rating}/5）`);
    if (noteText) lines.push(`- 我的说明：${noteText}`);
    lines.push('');
  }
  lines.push('## 总体画像');
  lines.push('');
  lines.push(`> ${p.overall || '（暂无）'}`);
  lines.push('');

  // S1 文笔指纹（纯本地硬指标；仅当分析时开启并写入 profile.styleMetrics 时输出）
  const sm = p.styleMetrics;
  if (sm && typeof sm === 'object') {
    const pct = (x) => `${Math.round((Number(x) || 0) * 100)}%`;
    lines.push('## 文笔指纹（本地硬指标）');
    lines.push('');
    lines.push(`- 句长：均值 ${sm.sentenceLength?.mean ?? 0} 字 · 中位 ${sm.sentenceLength?.median ?? 0} · 标准差 ${sm.sentenceLength?.std ?? 0}；短句(≤10字) ${pct(sm.sentenceLength?.shortRatio)}，长句(≥30字) ${pct(sm.sentenceLength?.longRatio)}`);
    lines.push(`- 对话占比：${pct(sm.dialogueRatio)}；段落均长约 ${sm.paragraphLength?.mean ?? 0} 字；比喻词 ${sm.simile?.perK ?? 0} 次/千字；成语/文言比例 ${((sm.idiom?.ratio || 0) * 100).toFixed(2)}%`);
    lines.push(`- 标点密度：${sm.punctuation?.densityPerK ?? 0} 次/千字（？${sm.punctuation?.counts?.['？'] ?? 0} · ！${sm.punctuation?.counts?.['！'] ?? 0} · ……${sm.punctuation?.counts?.['…'] ?? 0} · ——${sm.punctuation?.counts?.['—'] ?? 0}）`);
    lines.push(`- 人称频率：${sm.pronouns?.perK ?? 0} 次/千字；章末钩子：${sm.hook?.label || '陈述'}`);
    lines.push(`- 高频意象：${(sm.imagery || []).slice(0, 8).map((i) => `${i.word}(${i.count})`).join('、') || '（无）'}`);
    lines.push('');
  }

  // S2 文风打分卡
  if (Array.isArray(p.styleScores) && p.styleScores.length > 0) {
    lines.push('## 文风打分');
    lines.push('');
    for (const s of p.styleScores) {
      lines.push(`- **${s.dimension}**：${s.score}/10${s.weight && s.weight !== 1 ? `（权重 ×${s.weight}）` : ''}${s.evidence ? ` —— ${s.evidence}` : ''}`);
      for (const q of s.quotes || []) lines.push(`  > “${q.text}”${q.source ? ` —— ${q.source}` : ''}`);
    }
    lines.push('');
  }

  // S6 视角 / 角色口吻
  if (Array.isArray(p.povStyles) && p.povStyles.length > 0) {
    lines.push('## 视角 / 角色口吻');
    lines.push('');
    for (const v of p.povStyles) {
      lines.push(`### ${v.name}（${v.type === 'pov' ? '叙述视角' : '角色口吻'}）`);
      lines.push('');
      lines.push(v.description || '');
      lines.push('');
      for (const q of v.examples || []) lines.push(`> “${q.text}”${q.source ? ` —— ${q.source}` : ''}`, '');
    }
    lines.push('');
  }

  const section = (heading, entries, { labelKey, textKey = 'conclusion', avoid = false } = {}) => {
    lines.push(`## ${heading}`);
    lines.push('');
    if (!entries || entries.length === 0) {
      lines.push('（暂无通过校验的条目）');
      lines.push('');
      return;
    }
    for (const e of entries) {
      const label = e[labelKey] || (avoid ? '雷点' : '');
      const strength = avoid && e.strength ? `【${e.strength}】` : '';
      lines.push(`- **${label}**${strength}：${e[textKey] || e.observation || ''}${freqBadge(e)}`);
      for (const ql of quoteLines(e.quotes)) lines.push(ql);
      if (avoid && e.evidence) lines.push(`  - 依据：${e.evidence}`);
    }
    lines.push('');
  };

  section('文风', p.style, { labelKey: 'dimension' });
  section('结构', p.structure, { labelKey: 'aspect' });
  section('内容', p.content, { labelKey: 'aspect' });
  section('雷点 / 回避', p.avoids, { labelKey: 'type', avoid: true });

  lines.push('## 偏好情节类型');
  lines.push('');
  if (!p.plot_type_profiles || p.plot_type_profiles.length === 0) {
    lines.push('（暂未识别出带原文证据的情节类型）');
  } else {
    for (const pt of p.plot_type_profiles) {
      lines.push(`### ${pt.type}`);
      lines.push('');
      lines.push(pt.how_it_is_written || '');
      lines.push('');
      for (const q of pt.quotes || []) lines.push(`> “${q.text}”${q.source ? ` —— ${q.source}` : ''}`, '');
    }
  }
  lines.push('');

  if (String(p.userSupplement || '').trim()) {
    lines.push('## 我的补充说明（最高优先级）');
    lines.push('');
    lines.push(p.userSupplement.trim());
    lines.push('');
  }

  lines.push('## 分析说明');
  lines.push('');
  const st = p.stats || {};
  if (p.mode === 'chapter' || st.mode === 'chapter') {
    lines.push(`- 分析方式：逐章分析（总评基于 ${st.basedOnChapters ?? '—'} / ${st.totalChapters ?? '—'} 章${st.basedOnChapters < st.totalChapters ? '，仅基于已完成章节' : ''}）`);
  }
  if (st.blocks) lines.push(`- 分块：${st.blocks} 块（成功 ${st.blocksOk ?? '-'}，失败/降级 ${st.blocksFailed ?? 0}）`);
  if (st.quotesKept !== undefined) lines.push(`- 引文校验：保留 ${st.quotesKept} 条，丢弃 ${st.quotesDropped ?? 0} 条；条目保留 ${st.entriesKept ?? '-'}，丢弃 ${st.entriesDropped ?? 0}`);
  if (p.degraded && (p.degraded.map || p.degraded.reduce || p.degraded.blocksFailed > 0)) lines.push('- 本报告存在降级：部分引文或条目未通过原文校验已被丢弃。');
  for (const w of p.warnings || []) lines.push(`- 提示：${w}`);
  lines.push('- 口味档案是默认偏好，不是硬性限制；用户当前要求永远优先。');
  lines.push('');
  return lines.join('\n');
}
