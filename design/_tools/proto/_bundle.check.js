/* ============================================================
   DeepFin 交互原型 · 工具与 mock 数据层
   ============================================================ */
const LIGHT = 'light', DARK = 'dark';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v = '') => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name, cls = '') => `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const clone = o => JSON.parse(JSON.stringify(o));
const clampText = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; };
function fmtWords(n) {
  n = Number(n) || 0;
  if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万字';
  return n.toLocaleString('zh-CN') + ' 字';
}

/* ---------------- 头像：内联 SVG 人物 ---------------- */
const ART = {
  linwan:     { bg: '#DCEFF5', bg2: '#F4E3DC', skin: '#F1CDB9', shade: '#E4B8A2', hair: '#2E2A30', top: '#35576B', accent: '#E59B86', style: 'long',  glasses: false, earring: true },
  zhouxubai:  { bg: '#DCE5EE', bg2: '#E9E3D8', skin: '#EECBB7', shade: '#DDB49F', hair: '#2C3038', top: '#3D4857', accent: '#B7C7D8', style: 'short', glasses: true,  earring: false },
  guchaosheng:{ bg: '#EAE5D7', bg2: '#DAE8E2', skin: '#EBC7B0', shade: '#D7AE97', hair: '#4A3A30', top: '#5A4A3F', accent: '#CDAA6E', style: 'side',  glasses: false, earring: false },
  aidelian:   { bg: '#E1E0F0', bg2: '#EFE6DA', skin: '#F0CFBB', shade: '#DDB7A2', hair: '#B7A37A', top: '#3F3B58', accent: '#8E86C9', style: 'side',  glasses: false, earring: false },
  selina:     { bg: '#F3DDE2', bg2: '#E8E4D8', skin: '#F2D0BD', shade: '#E0B7A3', hair: '#5B2B2B', top: '#6B2F3A', accent: '#D9A0A8', style: 'long',  glasses: false, earring: true },
  luoen:      { bg: '#DCEBE8', bg2: '#E7E1D6', skin: '#EBC9B4', shade: '#D7B19B', hair: '#30363D', top: '#2F4A46', accent: '#7FB3AB', style: 'side',  glasses: true,  earring: false }
};

function avatarSvg(id, size = 44) {
  const a = ART[id] || ART.linwan;
  const isLong = a.style === 'long';
  const backHair = isLong
    ? `<path d="M17.5 30c0-11.5 6-18.5 14.5-18.5S46.5 18.5 46.5 30v19c-2.6 1.8-5.3 2.8-8 3.2l-1-14H26.5l-1 14c-2.7-.4-5.4-1.4-8-3.2V30Z" fill="${a.hair}"/>`
    : '';
  const sideStrands = isLong
    ? `<path d="M20 27c-1.3 6.5-1.2 14 .8 21M44 27c1.3 6.5 1.2 14-.8 21" stroke="${a.hair}" stroke-width="3.4" stroke-linecap="round" fill="none"/>`
    : '';
  const bangs = a.style === 'side'
    ? `<path d="M20.5 28c.6-8.2 5-13.5 11.5-13.5 4 0 7.3 1.7 9.5 4.8-3.2.2-6.6 1.8-9.3 4.4-2.3 2.2-5.2 3.3-8.2 3.3-1.3 0-2.4.3-3.5 1Z" fill="${a.hair}"/>`
    : `<path d="M20.5 28.2c.5-8.4 5-13.7 11.5-13.7s11 5.3 11.5 13.7c-1.8-2.8-3.6-4.8-5.4-6.2-2.8 2.4-7 3.6-11.2 3.6-2.2 0-4.2.9-6.4 2.6Z" fill="${a.hair}"/>`;
  const glasses = a.glasses
    ? `<g fill="none" stroke="#3B4046" stroke-width="1.1" opacity=".82"><rect x="23.6" y="27.3" width="7.4" height="5.6" rx="2.6"/><rect x="33" y="27.3" width="7.4" height="5.6" rx="2.6"/><path d="M31 29.8h2M23.6 29.5l-2.4.4M40.4 29.5l2.4.4"/></g>`
    : '';
  const earring = a.earring
    ? `<circle cx="20.6" cy="34.8" r="1.05" fill="${a.accent}"/><circle cx="43.4" cy="34.8" r="1.05" fill="${a.accent}"/>`
    : '';
  return `<span class="avatar" aria-hidden="true" style="--av:${size}px"><svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
    <circle cx="32" cy="32" r="32" fill="${a.bg}"/>
    <circle cx="50" cy="12" r="17" fill="${a.bg2}" opacity=".85"/>
    <circle cx="10" cy="50" r="14" fill="${a.bg2}" opacity=".45"/>
    ${backHair}
    <path d="M7.5 64c1.6-11.4 10.6-17.6 24.5-17.6S54.9 52.6 56.5 64Z" fill="${a.top}"/>
    <path d="M26 47.2l6 6.6 6-6.6" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="27.4" y="37.6" width="9.2" height="10.4" rx="4.6" fill="${a.shade}"/>
    <ellipse cx="32" cy="28.9" rx="11" ry="12.6" fill="${a.skin}"/>
    <ellipse cx="21" cy="30.2" rx="1.6" ry="2.4" fill="${a.shade}"/>
    <ellipse cx="43" cy="30.2" rx="1.6" ry="2.4" fill="${a.shade}"/>
    ${sideStrands}
    ${bangs}
    <path d="M24.6 25.4c1.7-1 3.9-1 5.5-.2M33.9 25.2c1.6-.8 3.8-.8 5.5.2" fill="none" stroke="${a.hair}" stroke-width="1.05" stroke-linecap="round" opacity=".8"/>
    <ellipse cx="27.5" cy="29.6" rx="1.15" ry="1.4" fill="#2A2420"/>
    <ellipse cx="36.5" cy="29.6" rx="1.15" ry="1.4" fill="#2A2420"/>
    <circle cx="27.95" cy="29.1" r=".36" fill="#fff"/><circle cx="36.95" cy="29.1" r=".36" fill="#fff"/>
    <path d="M32 31.6v2.1" stroke="${a.shade}" stroke-width="1" stroke-linecap="round"/>
    <path d="M29.4 36c1.7 1 3.5 1 5.2 0" fill="none" stroke="#B26A5B" stroke-width="1.2" stroke-linecap="round"/>
    <ellipse cx="24.4" cy="33.6" rx="2.2" ry="1.1" fill="${a.accent}" opacity=".38"/>
    <ellipse cx="39.6" cy="33.6" rx="2.2" ry="1.1" fill="${a.accent}" opacity=".38"/>
    ${glasses}${earring}
  </svg></span>`;
}

/* ---------------- 人物档案（跨作品共用） ---------------- */
const CAST_LIBRARY = {
  linwan: {
    id: 'linwan', name: '林晚', role: '女主角 · 邮局夜班分拣员', tags: ['克制', '念旧', '外冷内热'],
    plot: '因一封无名信卷入旧案，是故事的视角人物。',
    desc: '二十六岁，在雾港邮局上夜班。习惯把情绪收进动作里：把信按在胸口，把灯关掉一半，把想说的话留到下一次涨潮。她不是不害怕，只是更怕欠别人一个答案。',
    scenes: ['第 1 章 渡口 · 夜班分拣时发现没有寄件人的信。', '第 2 章 旧灯塔 · 与周叙白在灯塔下重逢。', '第 3 章 无名信 · 决定独自去查寄信人。'],
    secret: '她认得信封上的字迹，却一直不肯承认。', generated: false, customImage: null, customImageName: ''
  },
  zhouxubai: {
    id: 'zhouxubai', name: '周叙白', role: '男主角 · 灯塔看守人', tags: ['寡言', '守诺', '隐忍'],
    plot: '守着灯塔与旧秘密，与林晚有未说破的旧交。',
    desc: '三十岁，三年前回到雾港，接手灯塔。每十二秒扫过一次海面的光，是他和这座小镇之间唯一的契约。话很少，但答应过的事从不失约。',
    scenes: ['第 2 章 旧灯塔 · 雨夜为林晚留灯。', '第 7 章 灯下人 · 被追问三年前的潮汐记录。', '第 14 章 雨夜归人 · 把伞偏向她那边，自己淋湿半边肩膀。'],
    secret: '那封无名信是他寄的，但他不打算解释。', generated: false, customImage: null, customImageName: ''
  },
  guchaosheng: {
    id: 'guchaosheng', name: '顾潮生', role: '关键配角 · 港口旧书商', tags: ['精明', '圆滑', '亦正亦邪'],
    plot: '掌握半枚船票的来历，在第二卷推动局势反转。',
    desc: '在码头边开着无人问津的旧书店，实际上替半个雾港的人保管秘密。说话总留半句，收钱却从不含糊。你很难判断他站在哪一边，因为他只站在“还活着”的一边。',
    scenes: ['第 4 章 回声 · 第一次提到半枚船票。', '第 8 章 灰潮 · 在旧书店里交出三年前的账本。', '第 11 章 潮生 · 承认自己与林晚的父亲是旧识。'],
    secret: '他与林晚的父亲是旧识，也认识白鸥号的船长。', generated: false, customImage: null, customImageName: ''
  },
  aidelian: {
    id: 'aidelian', name: '艾德里安', role: '男主角 · 新王', tags: ['隐忍', '强势', '强强'],
    plot: '在加冕礼上放过对手，却把更大的棋局留到第二卷。',
    desc: '先王的幼子，做了七年摄政王。全国都以为他会把王座留给自己，他却在加冕礼上把王冠戴到了对手头上——只有他自己知道，那顶王冠里藏着什么。',
    scenes: ['第 1 章 钟声 · 摄政王在空王座前独自站了一夜。', '第 4 章 灰烬 · 加冕礼上放过瑟琳娜。', '第 6 章 加冕之后 · 在书房里第一次提到北境的来信。'],
    secret: '王冠里藏着一份从未公开的加冕誓约附录。', generated: false, customImage: null, customImageName: ''
  },
  selina: {
    id: 'selina', name: '瑟琳娜', role: '女主角 · 北境公爵长女', tags: ['清醒', '暧昧', '野心'],
    plot: '在旧王室与新王之间周旋，立场摇摆是她的保护色。',
    desc: '北境公爵的长女，带着三百名骑士来参加加冕礼，也带着一份未签名的盟约。她笑起来时最真诚，也最难猜。她从不在同一场赌局里押上全部筹码。',
    scenes: ['第 2 章 旧徽章 · 在驿馆里烧掉旧王室的来信。', '第 4 章 灰烬 · 加冕礼上与新王对峙。', '第 6 章 加冕之后 · 递出徽章时犹豫了一瞬。'],
    secret: '她手里还有第二枚旧王室徽章，来自她自己的母亲。', generated: false, customImage: null, customImageName: ''
  },
  luoen: {
    id: 'luoen', name: '洛恩', role: '关键配角 · 王室书记官', tags: ['圆滑', '博闻', '亦正亦邪'],
    plot: '掌握加冕誓约的原始文本，是第二卷反转的钥匙。',
    desc: '王室的书记官，负责记录每一次加冕、每一场审判，以及每一个不该被记住的秘密。他记性极好，却常常“想不起来”某几页纸去了哪里。',
    scenes: ['第 3 章 加冕礼 · 在誓约上多写了一行小字。', '第 6 章 加冕之后 · 把誓约原本藏进书房的暗格里。', '第 8 章 王座之下 · 被两方同时追问原始文本的下落。'],
    secret: '他手里还有第三份从未公开的继承名单。', generated: false, customImage: null, customImageName: ''
  }
};

/* ---------------- 口味报告 ---------------- */
const REPORTS = {
  1: {
    portrait: '你偏爱冷峻克制的叙述、缓慢收紧的悬念，以及把情绪藏在动作和物件里的写法。',
    keywords: ['冷峻克制', '慢热悬疑', '白描', '双线叙事', '群像'],
    dims: [
      { key: 'style', title: '文风', icon: 'pen', desc: '冷色调白描，句子短，情绪藏在细节里。', tags: ['克制', '白描', '冷色调'], points: ['短句为骨，少用形容词，靠动作和物件传递情绪。', '对白少而准，解释永远比读者慢半拍。'] },
      { key: 'structure', title: '结构', icon: 'list', desc: '双线并进，章末留钩，伏笔回收得慢。', tags: ['双线', '章末留钩', '慢热'], points: ['现在线与三年前旧案交替推进，用信息差撑起悬念。', '每章结尾留一个动作或物件作为钩子。'] },
      { key: 'content', title: '内容', icon: 'sparkles', desc: '小人物在大时代里的选择，关系张力大于情节密度。', tags: ['群像', '年代', '关系张力'], points: ['比起破案，更在意人在局里的选择与代价。', '人物关系克制而有张力，不靠台词说破。'] },
      { key: 'taboo', title: '雷点', icon: 'shield', desc: '不喜欢被强行带着走，也不喜欢被喂答案。', tags: ['忌煽情', '忌降智', '忌说教'], points: ['不要直白抒情或大段内心独白。', '不要金手指、降智误会导致的冲突。'] }
    ],
    quotes: [
      { text: '他把伞往她那边偏了偏，自己半边肩膀湿透了，也没说。', src: '《长夜将明》· 第 14 章 雨夜归人' },
      { text: '灯灭以后，码头才真正醒过来。', src: '《长夜将明》· 第 3 章 夜航' }
    ]
  },
  2: {
    portrait: '你喜欢西幻背景下的情感拉扯：关系越复杂，越要看清人物在试探里露出的真心。',
    keywords: ['西幻', '修罗场', '强强拉扯', '情感张力', '多角关系'],
    dims: [
      { key: 'style', title: '文风', icon: 'pen', desc: '画面感强，靠对白和眼神推进关系。', tags: ['细腻', '画面感', '对白推进'], points: ['场景描写带一点冷色光泽，像潮水退去后的礁石。', '对白里有试探，句子之间留着潜台词。'] },
      { key: 'structure', title: '结构', icon: 'list', desc: '多线关系交织，中段必有立场反转。', tags: ['多线关系', '中段反转', '章末留钩'], points: ['每个角色都有自己的底牌，关系随事件推进而洗牌。', '章末常用一个动作或一句话改变力量对比。'] },
      { key: 'content', title: '内容', icon: 'sparkles', desc: '修罗场与身份差，是故事的主菜。', tags: ['修罗场', '身份差', '群像'], points: ['喜欢多方立场同场碰撞，而不是一对一的甜。', '人物先有欲望和立场，再谈感情。'] },
      { key: 'taboo', title: '雷点', icon: 'shield', desc: '不喜欢被按头磕糖，也不喜欢工具人配角。', tags: ['忌恋爱脑', '忌工具人', '忌强行和好'], points: ['不要为了推进感情让角色降智。', '不要用误会硬拖；配角也要有自己的目的。'] }
    ],
    quotes: [
      { text: '「你们俩都一样，谁也没打算先开口。」', src: '《潮汐来信》· 第 17 章 潮间带' },
      { text: '她笑着把酒杯推回去：「那就看谁先沉不住气。」', src: '《潮汐来信》· 第 29 章 涨潮' }
    ]
  },
  3: {
    portrait: '你享受西幻权谋里的多方博弈，以及强强对峙时谁都不肯先低头的张力。',
    keywords: ['西幻', '权谋', '修罗场', '强强拉扯', '高智商博弈', '群像'],
    dims: [
      { key: 'style', title: '文风', icon: 'pen', desc: '冷峻、克制，画面像一幅旧油画。', tags: ['冷峻', '克制', '画面感'], points: ['比喻偏暗，画面有重量感，不轻浮。', '重要场面用短句收束，留出回味。'] },
      { key: 'structure', title: '结构', icon: 'list', desc: '多线权谋，每卷一次格局洗牌。', tags: ['多线', '权谋', '卷末反转'], points: ['每个阵营都有自己的时间表，巧合很少。', '卷末用一次公开事件改变所有人的站位。'] },
      { key: 'content', title: '内容', icon: 'sparkles', desc: '王座、誓约与灰烬，人物动机永远先于立场。', tags: ['西幻', '权力博弈', '强强'], points: ['喜欢旗鼓相当的对手戏，谁也不靠降智输。', '角色可以失败，但失败要有代价和逻辑。'] },
      { key: 'taboo', title: '雷点', icon: 'shield', desc: '讨厌降智、恋爱脑与机械降神。', tags: ['忌降智', '忌恋爱脑', '忌机械降神'], points: ['不要用突然出现的新设定解决困局。', '不要为了感情线牺牲政治逻辑。'] }
    ],
    quotes: [
      { text: '「王座只有一把，但想坐上去的人，从来不止两个。」', src: '《王座与灰烬》· 第 8 章 加冕前夜' },
      { text: '他举杯致意，像在祝贺一位对手，也像在送别一位旧友。', src: '《王座与灰烬》· 第 23 章 灰烬之宴' }
    ]
  },
  4: {
    portrait: '你被克制的日常叙事和细水长流的人物关系打动，喜欢在平淡里看见命运的分量。',
    keywords: ['现实', '成长', '群像', '克制', '生活流'],
    dims: [
      { key: 'style', title: '文风', icon: 'pen', desc: '平实、细腻，句子像生活本身一样自然。', tags: ['平实', '细腻', '生活流'], points: ['少用修辞，靠具体的动作和物件落地情绪。', '对白有生活气，不喊口号。'] },
      { key: 'structure', title: '结构', icon: 'list', desc: '时间跨度长，前后呼应，不急着给答案。', tags: ['时间跨度', '前后呼应', '慢热'], points: ['用季节和地点变化标记人物成长。', '前面埋下的小物件，会在后半程回来。'] },
      { key: 'content', title: '内容', icon: 'sparkles', desc: '小城家庭与个人成长，关系胜过戏剧冲突。', tags: ['成长', '家庭', '小城'], points: ['喜欢看普通人如何做选择，而不是看爽点。', '群像各有各的难处，不脸谱化。'] },
      { key: 'taboo', title: '雷点', icon: 'shield', desc: '不喜欢悬浮和说教。', tags: ['忌狗血', '忌说教', '忌悬浮'], points: ['不要为了冲突强行制造误会。', '不要在结尾总结人生道理。'] }
    ],
    quotes: [
      { text: '雪落下来的时候，整座城都安静了。', src: '《南方有雪》· 第 1 章 南方' },
      { text: '她终于明白，有些告别是来不及说出口的。', src: '《南方有雪》· 第 26 章 车站' }
    ]
  }
};

const BOOKS = [
  {
    id: 1, title: '长夜将明', author: '沈既白', words: '42.6 万字', chapters: 84, genre: '年代 · 悬疑 · 群像',
    tags: ['年代', '悬疑', '群像'], status: 'done', lastAnalyzed: '今天 09:42', sampled: 14, cover: 1,
    summary: '你偏爱冷峻克制的叙述、缓慢收紧的悬念，以及把情绪藏在动作和物件里的写法。',
    note: '', noteUpdated: '', analysisCount: 1, report: null,
    chapterPreviews: [
      { title: '第一章 渡口', text: '雨把码头洗成一块暗青色的玉。林晚把信按在胸口，听见迟来的船笛穿过雾。' },
      { title: '第二章 旧灯塔', text: '灯塔的光每十二秒扫过一次海面。周叙白数着间隔，像是在等一个迟到了三年的人。' },
      { title: '第三章 无名信', text: '信封上没有寄件人，只有半枚被撕开的船票，齿口旧得发白。' },
      { title: '第十四章 雨夜归人', text: '他把伞往她那边偏了偏，自己半边肩膀湿透了，也没说。' }
    ]
  },
  {
    id: 2, title: '潮汐来信', author: '顾青禾', words: '38.2 万字', chapters: 76, genre: '西幻 · 情感 · 修罗场',
    tags: ['西幻', '情感', '修罗场'], status: 'done', lastAnalyzed: '昨天 21:10', sampled: 9, cover: 2,
    summary: '你喜欢西幻世界里的情感拉扯：关系越复杂，越要看清人物在试探里露出的真心。',
    note: '', noteUpdated: '', analysisCount: 1, report: null,
    chapterPreviews: [
      { title: '第一章 潮间带', text: '退潮后的礁石缝里卡着一只银色信筒，里面是一封写给“还没出现的人”的信。' },
      { title: '第九章 王庭来信', text: '王庭的来信只有一句话：北境的小姐，该选一边站了。' },
      { title: '第十七章 潮间带', text: '「你们俩都一样，谁也没打算先开口。」她把茶盏推到两人中间，像推上一枚筹码。' },
      { title: '第二十九章 涨潮', text: '她笑着把酒杯推回去：「那就看谁先沉不住气。」' }
    ]
  },
  {
    id: 3, title: '王座与灰烬', author: '柏舟', words: '51.4 万字', chapters: 96, genre: '西幻 · 权谋 · 群像',
    tags: ['西幻', '权谋', '群像'], status: 'done', lastAnalyzed: '3 天前', sampled: 11, cover: 3,
    summary: '你享受西幻权谋里的多方博弈，以及强强对峙时谁都不肯先低头的张力。',
    note: '', noteUpdated: '', analysisCount: 1, report: null,
    chapterPreviews: [
      { title: '第一章 灰烬', text: '先王下葬那天，七个公国都派了人来。没有人是单纯来送葬的。' },
      { title: '第八章 加冕前夜', text: '「王座只有一把，但想坐上去的人，从来不止两个。」' },
      { title: '第二十三章 灰烬之宴', text: '他举杯致意，像在祝贺一位对手，也像在送别一位旧友。' },
      { title: '第四十一章 北境来客', text: '北境的雪比往年早来了一个月。随雪一起到的，还有三百名不带旗帜的骑士。' }
    ]
  },
  {
    id: 4, title: '南方有雪', author: '陈屿', words: '27.9 万字', chapters: 58, genre: '现实 · 成长 · 群像',
    tags: ['现实', '成长', '群像'], status: 'pending', lastAnalyzed: null, sampled: 0, cover: 4,
    summary: '', note: '', noteUpdated: '', analysisCount: 0, report: null,
    chapterPreviews: [
      { title: '第一章 南方', text: '雪落下来的时候，整座城都安静了。她站在车站出口，等一个不会再回来的人。' },
      { title: '第二十六章 车站', text: '她终于明白，有些告别是来不及说出口的。' }
    ]
  }
];

const TASTE_PREFS = [
  { title: '修罗场', icon: 'sparkles', tags: ['修罗场', '多方对峙'], desc: '喜欢多方情感或立场正面碰撞：表面平静、话里有话，局势一触即发。', quote: '「你们俩都一样，谁也没打算先开口。」', src: '《潮汐来信》· 第 17 章 潮间带' },
  { title: '强强拉扯', icon: 'zap', tags: ['强强', '拉扯', '高智商'], desc: '双方都有能力与底牌，关系在试探和博弈里推进；不靠误会、不靠降智。', quote: '她笑着把酒杯推回去：「那就看谁先沉不住气。」', src: '《潮汐来信》· 第 29 章 涨潮' },
  { title: '克制的深情', icon: 'pen', tags: ['克制', '留白', '细节'], desc: '情绪藏在动作、物件和停顿里，越克制越有回声。', quote: '他把伞往她那边偏了偏，自己半边肩膀湿透了，也没说。', src: '《长夜将明》· 第 14 章 雨夜归人' },
  { title: '群像权谋', icon: 'globe', tags: ['西幻', '群像', '权谋'], desc: '多线人物各有目标，选择会改变局势，配角不工具化。', quote: '「王座只有一把，但想坐上去的人，从来不止两个。」', src: '《王座与灰烬》· 第 8 章 加冕前夜' }
];

/* ---------------- 作品、创作台初始数据 ---------------- */
const WORK1_OUTLINE = [
  { volume: '第一卷 潮汐', chapters: [
    { no: 1, title: '渡口', summary: '林晚在夜班分拣时发现一封没有寄件人的信。', status: 'done' },
    { no: 2, title: '旧灯塔', summary: '她循着信里的船票，在灯塔下见到周叙白。', status: 'done' },
    { no: 3, title: '无名信', summary: '雨夜，林晚没有交出信，而是先问了一个问题。', status: 'writing' },
    { no: 4, title: '回声', summary: '磁带里的第二个声音，把线索指向三年前。', status: 'todo' }
  ] },
  { volume: '第二卷 归港', chapters: [
    { no: 5, title: '灰潮', summary: '旧案重启，港口的人开始互相试探。', status: 'todo' },
    { no: 6, title: '灯下人', summary: '周叙白藏了三年的秘密浮出水面。', status: 'todo' },
    { no: 7, title: '归港', summary: '所有伏笔在涨潮之前汇合。', status: 'todo' }
  ] }
];
const WORK1_BIBLE = {
  people: [
    { name: '林晚', role: '视角人物', text: '邮局夜班分拣员。克制、念旧，习惯用动作代替解释。' },
    { name: '周叙白', role: '灯塔看守人', text: '寡言守诺，守着三年前的秘密，也守着灯塔的灯。' },
    { name: '顾潮生', role: '旧书商', text: '圆滑精明，知道半枚船票的来历，立场随局势摇摆。' }
  ],
  world: [
    { title: '雾港', text: '常年起雾的海港小镇。潮汐决定渡船班次，也决定旧案何时被翻出来。' },
    { title: '邮局夜班', text: '午夜后只分拣“无主信件”。三年前起，所有无主信都会被归档，不再投递。' },
    { title: '灯塔', text: '每十二秒扫过一次海面。塔下储藏室放着旧航海日志，钥匙只有看守人有。' }
  ],
  threads: [
    { title: '半枚船票', meta: '第 2 章埋下 · 未回收', text: '齿口旧得发白，与三年前失踪的渡船“白鸥号”有关。' },
    { title: '三年前的潮汐记录', meta: '第 2 章埋下 · 未回收', text: '记录被撕去一页，恰好是白鸥号失事那晚。' },
    { title: '周叙白的旧伤', meta: '第 3 章埋下 · 未回收', text: '每逢下雨会隐隐作痛，和灯塔那晚有关。' }
  ],
  timeline: [
    { when: '三年前 · 秋', text: '白鸥号在雾港外海失事，官方记录为意外。' },
    { when: '现在 · 第 1 章', text: '林晚在夜班分拣时发现一封没有寄件人的信。' },
    { when: '现在 · 第 2 章', text: '她在旧灯塔下见到周叙白，半枚船票第一次出现。' },
    { when: '现在 · 第 3 章', text: '雨夜，林晚没有交出信，而是问了一个问题。' },
    { when: '计划 · 第 4—7 章', text: '磁带里的第二个声音把线索指向三年前；旧案重启。' }
  ]
};
const WORK2_OUTLINE = [
  { volume: '第一卷 加冕', chapters: [
    { no: 1, title: '钟声', summary: '先王去世第七年，王城再次为加冕礼敲钟。', status: 'done' },
    { no: 2, title: '旧徽章', summary: '瑟琳娜在驿馆里烧掉旧王室的来信，却留下了徽章。', status: 'done' },
    { no: 3, title: '加冕礼', summary: '摄政王在众人面前把王冠戴到对手头上。', status: 'done' },
    { no: 4, title: '灰烬', summary: '加冕礼后，王座下多了一撮不该存在的灰。', status: 'done' }
  ] },
  { volume: '第二卷 长夜', chapters: [
    { no: 5, title: '摄政王', summary: '新王的第一道命令：恢复摄政王的旧书房。', status: 'done' },
    { no: 6, title: '加冕之后', summary: '瑟琳娜递出旧徽章，却在新王面前停了一瞬。', status: 'writing' },
    { no: 7, title: '北境来信', summary: '北境提前下雪，三百名骑士没有带旗帜。', status: 'todo' },
    { no: 8, title: '王座之下', summary: '誓约原本、第三份名单和旧徽章在王座下汇合。', status: 'todo' }
  ] }
];
const WORK2_BIBLE = {
  people: [
    { name: '艾德里安', role: '新王', text: '做了七年摄政王，却在加冕礼上把王冠让给对手。隐忍、强势，下着一盘很大的棋。' },
    { name: '瑟琳娜', role: '北境公爵长女', text: '清醒、暧昧、有野心。立场摇摆是她的保护色。' },
    { name: '洛恩', role: '王室书记官', text: '圆滑博闻，掌握誓约原本，是第二卷反转的钥匙。' }
  ],
  world: [
    { title: '灰烬王座', text: '用先王火化后的灰烬熔铸而成。传说坐上它的人，都要先烧掉一样东西。' },
    { title: '七大公国', text: '名义上效忠王城，各自却有征税与私兵之权。北境是最后一块没表态的拼图。' },
    { title: '加冕誓约', text: '每一任新王都要当众宣读。原始文本由王室书记官保管，从不外借。' }
  ],
  threads: [
    { title: '誓约的原始文本', meta: '第 3 章埋下 · 未回收', text: '与公开宣读的版本相比，多了一行被墨迹盖住的小字。' },
    { title: '失踪的旧王室徽章', meta: '第 2 章埋下 · 未回收', text: '北境旧王室的家徽，本应随末代王室一起消失。' },
    { title: '洛恩的第三份名单', meta: '第 6 章埋下 · 未回收', text: '不在继承序列里，也不在任何公开文书里，却被他藏在暗格。' }
  ],
  timeline: [
    { when: '七年前 · 冬', text: '先王去世，年幼的艾德里安成为摄政王。' },
    { when: '现在 · 第 1 章', text: '加冕礼的钟声再次响起，七大公国齐聚王城。' },
    { when: '现在 · 第 4 章', text: '加冕礼上，艾德里安把王冠戴到了瑟琳娜头上。' },
    { when: '现在 · 第 6 章', text: '加冕之后的第一个清晨，瑟琳娜递出旧徽章，却停了一瞬。' },
    { when: '计划 · 第 7—8 章', text: '北境来信抵达王城，誓约原本与第三份名单浮出水面。' }
  ]
};

const WORKS = [
  {
    id: 1, title: '雾港来信', inspiration: '一封寄不到的信，让邮局夜班员和灯塔看守人在雾港重逢。',
    mode: 'original', rhythm: 'collab', wordsPerChapter: 2800, chaptersDone: 3, chaptersTotal: 12, updated: '10 分钟前', cover: 2,
    tasteIds: [1, 2], cast: ['linwan', 'zhouxubai', 'guchaosheng'], fanbookId: null,
    chat: [
      { role: 'ai', text: '灯塔那场戏我改成了雨夜。林晚没有直接交出信，而是先问了他一句——你相信潮水会归还东西吗？', draft: { title: '新章节草稿 · 第三章 无名信', excerpt: '雨把码头洗成一块暗青色的玉。林晚把信按在胸口，听见迟来的船笛穿过雾。', words: 420 } },
      { role: 'user', text: '让周叙白更克制，别马上解释，留一点悬念。' },
      { role: 'ai', text: '好。我把解释往后挪了两章，只留下一个动作：他伸手把手电按灭，说「先看看潮水」。', draft: { title: '修订稿 · 第二章 旧灯塔', excerpt: '他把伞往她那边偏了偏，自己半边肩膀湿透了，也没说。', words: 460 } }
    ],
    outline: clone(WORK1_OUTLINE), bible: clone(WORK1_BIBLE)
  },
  {
    id: 2, title: '灰烬王座 · 同人续写', inspiration: '如果加冕礼上失败者没有死，故事会怎么改写？',
    mode: 'fanfic', rhythm: 'auto', wordsPerChapter: 3200, chaptersDone: 5, chaptersTotal: 12, updated: '昨天 22:18', cover: 3,
    tasteIds: [3], cast: ['aidelian', 'selina', 'luoen'], fanbookId: 3,
    chat: [
      { role: 'ai', text: '已按《王座与灰烬》的原著设定续写第六章：加冕礼后的第一个清晨，摄政王推开了书房的门。', draft: { title: '新章节草稿 · 第 6 章 加冕之后', excerpt: '王冠上的灰烬还没冷透，宫殿的钟已经敲过三遍。瑟琳娜把那枚旧徽章压在掌心，直到它硌出红痕。', words: 560 } },
      { role: 'user', text: '让瑟琳娜的立场再暧昧一点，别急着站队。' },
      { role: 'ai', text: '收到。她递出徽章的那一下我留白了，只写她指尖的迟疑——读者会自己猜她站哪边。', draft: { title: '修订稿 · 第 6 章 加冕之后', excerpt: '瑟琳娜把徽章递出去，又在半空停了一瞬。「殿下，」她说，「您确定要现在看吗？」', words: 610 } }
    ],
    outline: clone(WORK2_OUTLINE), bible: clone(WORK2_BIBLE)
  }
];

const CHIPS = ['根据大纲写下一章', '让周叙白更克制', '加一个雨夜反转', '扩写到 800 字', '改成第一人称'];

/* ---------------- 设置：人设、口吻、API 预设 ---------------- */
const PERSONAS = [
  { id: 'default', name: '默认编辑', desc: '克制、专业、简洁的编辑口吻，不抢戏。', example: '这一段节奏可以再收一收：删掉解释，只留下动作。', builtin: true },
  { id: 'fish', name: '娇羞女仆大肥鱼', desc: '软糯撒娇、容易害羞的贴心女仆口吻，句尾常带「主人」和害羞的停顿。', example: '主、主人……这章草稿人家已经帮您收好啦，才、才不是因为担心您熬夜呢！', builtin: false },
  { id: 'sharp', name: '毒舌书评人', desc: '嘴上不留情、但每句都说到点子上的损友口吻。', example: '这开头要是再铺垫三行，读者已经去泡面了。', builtin: false }
];

const API_PRESETS = {
  text: {
    deepseek: { name: 'DeepSeek 官方', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', models: ['deepseek-chat', 'deepseek-reasoner'] },
    dashscope: { name: '阿里云百炼 · 通义千问', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', models: ['qwen-plus', 'qwen-max', 'qwen-turbo'] },
    siliconflow: { name: '硅基流动', base: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3', models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen3-32B', 'moonshotai/Kimi-K2'] }
  },
  image: {
    siliconflow: { name: '硅基流动', base: 'https://api.siliconflow.cn/v1', model: 'Tongyi-MAI/Z-Image-Turbo', models: ['Tongyi-MAI/Z-Image-Turbo', 'Tongyi-MAI/Z-Image', 'Qwen/Qwen-Image'] },
    ark: { name: '火山方舟', base: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seedream-5-0-pro', models: ['doubao-seedream-5-0-pro', 'doubao-seedream-4-0'] },
    openai: { name: 'OpenAI 兼容', base: 'https://api.openai.com/v1', model: 'gpt-image-1', models: ['gpt-image-1', 'dall-e-3'] }
  }
};

/* ---------------- 全局状态 ---------------- */
const state = {
  theme: 'light',
  route: '/library', params: {},
  libraryFilter: 'all', worksFilter: 'all',
  books: BOOKS, works: WORKS, personas: PERSONAS,
  settings: {
    api: {
      text: { preset: 'deepseek', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', key: '', status: 'idle', latency: null, models: [] },
      image: { preset: 'siliconflow', base: 'https://api.siliconflow.cn/v1', model: 'Tongyi-MAI/Z-Image-Turbo', key: '', status: 'idle', latency: null, models: [] }
    },
    tones: {
      report: { enabled: false, personaId: 'default' },
      chat: { enabled: false, personaId: 'default' }
    }
  },
  tasteNote: '', tasteNoteDraft: '', tasteSavedAt: '', tasteRefreshedAt: '今天 10:05',
  ui: { rightTab: 'characters', bibleSub: 'people', openChapters: {}, drawerChar: null, genBusy: null },
  modal: null,
  analysis: null,
  auto: null,
  writing: null,
  _importToken: 0
};


/* ============================================================
   DeepFin 交互原型 · 渲染层
   ============================================================ */

/* ---------------- 主题 / 路由 ---------------- */
function applyTheme(t, persist) {
  if (t !== 'light' && t !== 'dark') t = 'light';
  state.theme = t;
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'dark' ? '#0F1113' : '#F6F8FB');
  if (persist) { try { localStorage.setItem('deepfin.theme', t); } catch (e) {} }
  syncThemeUI();
}
function syncThemeUI() {
  $$('.theme-opt').forEach(b => b.classList.toggle('active', b.dataset.theme === state.theme));
  $$('.theme-card').forEach(b => b.classList.toggle('active', b.dataset.theme === state.theme));
}
function setTheme(t) {
  if (t !== 'light' && t !== 'dark') return;
  if (state.theme === t) return;
  applyTheme(t, true);
}

function parseRoute() {
  const raw = (location.hash || '#/library').replace(/^#/, '');
  const parts = raw.split('/').filter(Boolean);
  if (!parts.length) return { path: '/library', params: {} };
  const head = parts[0];
  const num = Number(parts[1]);
  if (head === 'library') return { path: '/library', params: {} };
  if (head === 'taste') return { path: '/taste', params: {} };
  if (head === 'works') return { path: '/works', params: {} };
  if (head === 'settings') return { path: '/settings', params: {} };
  if (head === 'book' && parts[1]) return { path: '/book/' + num, params: { id: num } };
  if (head === 'work' && parts[1]) return { path: '/work/' + num, params: { id: num } };
  return { path: '/library', params: {} };
}
function currentBook() { return state.books.find(b => b.id === Number(state.params.id)); }
function currentWork() { return state.works.find(w => w.id === Number(state.params.id)); }
function bookTitleById(id) { const b = state.books.find(x => x.id === Number(id)); return b ? b.title : ''; }
function navigate(path) {
  const target = '#' + path;
  if (location.hash === target) { onRoute(); } else { location.hash = path; }
}
function onRoute() {
  const r = parseRoute();
  const prev = state.route;
  state.route = r.path;
  state.params = r.params || {};
  if (prev !== r.path) {
    if (state.auto && state.auto.timer) { clearInterval(state.auto.timer); state.auto.timer = null; }
    if (state.analysis && state.route !== '/book/' + state.analysis.bookId) { clearInterval(state.analysis.timer); state.analysis = null; }
    state.modal = null;
    state.ui.drawerChar = null;
    state.ui.genBusy = null;
    renderOverlay();
  }
  const main = document.getElementById('main');
  const isDesk = state.route.indexOf('/work/') === 0;
  if (main) main.classList.toggle('desk-mode', isDesk);
  renderSidebar();
  renderView();
  if (!isDesk && main) main.scrollTop = 0;
  document.title = docTitle() + ' · 知鱼 DeepFin';
}
function docTitle() {
  const r = state.route;
  if (r === '/library') return '参考书库';
  if (r.indexOf('/book/') === 0) { const b = currentBook(); return b ? b.title + ' · 口味报告' : '口味报告'; }
  if (r === '/taste') return '我的口味';
  if (r === '/works') return '我的作品';
  if (r.indexOf('/work/') === 0) { const w = currentWork(); return w ? w.title + ' · 创作台' : '创作台'; }
  if (r === '/settings') return '设置';
  return '参考书库';
}
function renderViewKeepScroll() {
  const main = document.getElementById('main');
  const y = main ? main.scrollTop : 0;
  renderView();
  if (main) main.scrollTop = y;
}

/* ---------------- 侧栏 ---------------- */
function renderSidebar() {
  const el = document.getElementById('sidebar');
  if (!el) return;
  const r = state.route;
  const section = (r === '/library' || r.indexOf('/book/') === 0) ? 'library'
    : r === '/taste' ? 'taste'
    : (r === '/works' || r.indexOf('/work/') === 0) ? 'works' : 'settings';
  const activeBookId = r.indexOf('/book/') === 0 ? Number(state.params.id) : null;
  const activeWorkId = r.indexOf('/work/') === 0 ? Number(state.params.id) : null;
  const navItems = [
    ['library', '参考书库', 'book-open', '#/library'],
    ['works', '我的作品', 'pen', '#/works'],
    ['taste', '我的口味', 'sparkles', '#/taste'],
    ['settings', '设置', 'sliders', '#/settings']
  ];
  let side = '';
  if (section === 'library') {
    const doneN = state.books.filter(b => b.status === 'done').length;
    side = `<div class="side-title"><span>我的参考书</span><span class="count">${state.books.length} 本 · ${doneN} 已分析</span></div>
      <div class="side-list">${state.books.map(b => `<a class="side-item ${b.id === activeBookId ? 'active' : ''}" href="#/book/${b.id}" title="${esc(b.title)}"><span class="mini-cover cv-${b.cover}"></span><span class="si-name">${esc(b.title)}</span><span class="side-dot ${b.status === 'done' ? 'on' : ''}"></span></a>`).join('')}</div>
      <button type="button" class="side-add" data-action="open-import">${icon('plus')} 导入书籍</button>`;
  } else if (section === 'works') {
    side = `<div class="side-title"><span>作品目录</span><span class="count">${state.works.length} 部</span></div>
      <div class="side-list">${state.works.map(w => `<a class="side-item ${w.id === activeWorkId ? 'active' : ''}" href="#/work/${w.id}" title="${esc(w.title)}">${icon('pen')}<span class="si-name">${esc(w.title)}</span></a>`).join('')}</div>
      <button type="button" class="side-add" data-action="open-work-modal">${icon('plus')} 新建作品</button>`;
  } else if (section === 'taste') {
    const doneBooks = state.books.filter(b => b.status === 'done');
    side = `<div class="side-title"><span>画像来源</span><span class="count">${doneBooks.length} 本已分析</span></div>
      <div class="side-list">${doneBooks.map(b => `<a class="side-item" href="#/book/${b.id}" title="${esc(b.title)}"><span class="mini-cover cv-${b.cover}"></span><span class="si-name">${esc(b.title)}</span><span class="side-dot on"></span></a>`).join('') || '<div class="note-empty" style="padding:6px 8px">还没有已分析的参考书。</div>'}</div>
      <a class="side-add" href="#/library">${icon('book-open')} 管理参考书</a>`;
  } else {
    side = `<div class="side-title"><span>设置分区</span><span class="count">本机</span></div>
      <div class="side-list">
        <button type="button" class="side-item" data-action="scroll-to" data-target="sec-api">${icon('sliders')}<span class="si-name">模型 API</span></button>
        <button type="button" class="side-item" data-action="scroll-to" data-target="sec-people">${icon('users')}<span class="si-name">人设与口吻</span></button>
        <button type="button" class="side-item" data-action="scroll-to" data-target="sec-look">${icon('sun')}<span class="si-name">外观与关于</span></button>
      </div>`;
  }
  el.innerHTML = `
    <a class="brand" href="#/library" aria-label="知鱼 DeepFin 首页">
      <span class="brand-mark">${icon('fish')}</span>
      <span class="brand-text"><span class="brand-name">知鱼</span><span class="brand-sub">DeepFin</span></span>
    </a>
    <nav class="nav" aria-label="主导航">
      ${navItems.map(([key, label, ic, href]) => `<a class="nav-item ${section === key ? 'active' : ''}" href="${href}" ${section === key ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`).join('')}
    </nav>
    <div class="side-section">${side}</div>
    <div class="sidebar-foot">
      <div class="theme-switch" role="group" aria-label="主题切换">
        <button type="button" class="theme-opt ${state.theme === 'light' ? 'active' : ''}" data-action="set-theme" data-theme="light" title="亮色主题 · 清透冷白">${icon('sun')} 亮色</button>
        <button type="button" class="theme-opt ${state.theme === 'dark' ? 'active' : ''}" data-action="set-theme" data-theme="dark" title="暗色主题 · 现代深色">${icon('moon')} 暗色</button>
      </div>
      <div class="local-badge"><span class="live-dot"></span><span>本地运行 · 数据仅存本机</span></div>
    </div>`;
}

/* ---------------- 公共片段 ---------------- */
function coverHTML(title, author, cover, cls = '') {
  return `<span class="cover ${cls} cv-${cover || 1}"><span class="cover-title">${esc(title)}</span><span class="cover-author">${esc(author)}</span></span>`;
}
function chaptersLabel(b) { return b.chapters ? `${b.chapters} 章` : '章节待解析'; }
function emptyStateHTML(iconName, title, text, actionHTML = '') {
  return `<div class="empty"><div class="empty-ic">${icon(iconName)}</div><h3>${title}</h3><p>${text}</p>${actionHTML}</div>`;
}
function notFoundHTML(what) {
  return `<div class="page"><div class="card" style="margin-top:40px">${emptyStateHTML('info', `没有找到这个${what || '页面'}`, '它可能已经被移除，或者链接写错了。', `<a class="btn primary" href="#/library">${icon('arrow-left')} 回到参考书库</a>`)}</div></div>`;
}

/* ---------------- 参考书库 ---------------- */
function libraryHTML() {
  const books = state.books;
  const doneN = books.filter(b => b.status === 'done').length;
  const pendingN = books.length - doneN;
  const sampled = books.filter(b => b.status === 'done').reduce((s, b) => s + (b.sampled || 0), 0);
  const filter = state.libraryFilter || 'all';
  const list = books.filter(b => filter === 'all' ? true : filter === 'done' ? b.status === 'done' : b.status !== 'done');
  const filters = [['all', '全部', books.length], ['done', '已分析', doneN], ['pending', '待分析', pendingN]];
  let content;
  if (list.length) {
    content = `<div class="book-grid">${list.map(bookCardHTML).join('')}</div>`;
  } else {
    let title = '这个分类下还没有参考书', text = '导入一本喜欢的小说，开始积累你的口味档案。', action = `<button type="button" class="btn primary" data-action="open-import">${icon('plus')} 导入书籍</button>`;
    if (filter === 'pending' && books.length) {
      title = '待分析的参考书已经清空';
      text = '所有参考书都完成了口味分析。可以去「我的口味」看看全局画像，或继续导入新书。';
      action = `<div class="row wrap" style="justify-content:center"><a class="btn soft" href="#/taste">${icon('sparkles')} 查看我的口味</a><button type="button" class="btn secondary" data-action="open-import">${icon('plus')} 导入新书</button></div>`;
    } else if (filter === 'done' && books.length) {
      title = '还没有完成分析的参考书';
      text = '进入任意一本参考书，点击「开始分析」，约 20 秒即可生成口味报告。';
      action = `<button type="button" class="btn primary" data-action="set-library-filter" data-filter="all">${icon('book-open')} 查看全部参考书</button>`;
    }
    content = `<div class="card">${emptyStateHTML(filter === 'pending' ? 'check' : 'book-open', title, text, action)}</div>`;
  }
  return `<div class="page library-page">
    <header class="page-head">
      <div><h1 class="page-title">参考书库</h1><p class="page-sub">导入你喜欢的小说，让 DeepFin 读懂你的口味。参考书只用于学习文风与偏好，与作品分开收录。</p></div>
      <div class="page-actions"><button type="button" class="btn primary lg" data-action="open-import">${icon('plus')} 导入书籍</button></div>
    </header>
    <div class="stat-row">
      <div class="stat-card"><span class="stat-ic">${icon('book-open')}</span><div><div class="stat-num">${books.length} 本</div><div class="stat-label">参考书藏书</div></div></div>
      <div class="stat-card"><span class="stat-ic">${icon('sparkles')}</span><div><div class="stat-num">${doneN} 本</div><div class="stat-label">已完成口味分析</div></div></div>
      <div class="stat-card"><span class="stat-ic">${icon('list')}</span><div><div class="stat-num">${sampled} 章</div><div class="stat-label">累计抽样阅读</div></div></div>
    </div>
    <div class="lib-toolbar">
      <div class="seg" role="tablist" aria-label="筛选参考书">
        ${filters.map(([k, label, n]) => `<button type="button" role="tab" aria-selected="${filter === k}" class="${filter === k ? 'active' : ''}" data-action="set-library-filter" data-filter="${k}">${label} <span class="muted" style="font-weight:500">${n}</span></button>`).join('')}
      </div>
      <div class="lib-hint">${icon('info')} 点击任意一本书，查看它的口味报告</div>
    </div>
    ${content}
  </div>`;
}

function bookCardHTML(b) {
  const done = b.status === 'done';
  const tagText = (b.tags || []).join(' · ');
  const summary = done ? (b.summary ? `“${b.summary}”` : '口味报告已生成。') : '还没有口味报告。进入这本书，点击「开始分析」即可生成。';
  return `<a class="book-card" href="#/book/${b.id}">
    ${coverHTML(b.title, b.author, b.cover)}
    <div class="book-info">
      <div class="book-top"><span class="tag ${done ? 'ok' : 'warn'}">${icon(done ? 'check' : 'clock')} ${done ? '已分析' : '待分析'}</span><span class="muted tiny">${esc(tagText)}</span></div>
      <h2 class="book-name">${esc(b.title)}</h2>
      <div class="book-author">${esc(b.author)}</div>
      <div class="book-meta"><span>${esc(b.words || '待统计')}</span><span class="sep">·</span><span>${chaptersLabel(b)}</span><span class="sep">·</span><span>${esc(b.genre || '')}</span></div>
      <p class="book-summary">${esc(summary)}</p>
      <div class="book-foot">
        <span class="time">${icon('clock')} ${done ? '上次分析：' + esc(b.lastAnalyzed || '刚刚') : '尚未分析'}</span>
        <span class="book-link">${done ? '查看报告' : '去分析'} ${icon('arrow-right')}</span>
      </div>
    </div>
  </a>`;
}

/* ---------------- 单书口味报告 ---------------- */
const AN_STAGES = [
  { limit: 24, stage: '拆解章节与场景', sub: '抽样章节 · 切分场景、人物与对白', step: 0 },
  { limit: 50, stage: '提取文风与叙事特征', sub: '句式、意象、对白密度与叙述视角', step: 1 },
  { limit: 74, stage: '归因情节偏好与雷点', sub: '对照全局口味，识别偏好与雷点', step: 2 },
  { limit: 96, stage: '生成口味报告', sub: '整理总体画像、四维卡片与原文例句', step: 3 },
  { limit: 101, stage: '整理原文例句', sub: '摘录最能代表口味特征的句子', step: 3 }
];
function analysisStage(p) { return AN_STAGES.find(s => p < s.limit) || AN_STAGES[AN_STAGES.length - 1]; }

function reportHTML(book) {
  const done = book.status === 'done' && !!book.report;
  const analyzing = state.analysis && state.analysis.bookId === book.id;
  return `<div class="page report-page">
    <a class="back-link" href="#/library">${icon('arrow-left')} 返回参考书库</a>
    <section class="card book-head">
      ${coverHTML(book.title, book.author, book.cover)}
      <div class="bh-main">
        <div class="bh-tags">${(book.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}<span class="tag ${done ? 'ok' : 'warn'}">${icon(done ? 'check' : 'clock')} ${done ? '已分析' : '待分析'}</span></div>
        <h1 class="bh-title">${esc(book.title)}</h1>
        <div class="bh-meta"><span>${esc(book.author)}</span><span class="sep">·</span><span>${esc(book.words || '待统计')}</span><span class="sep">·</span><span>${chaptersLabel(book)}</span><span class="sep">·</span><span>${esc(book.genre || '')}</span></div>
        <div class="bh-time">${icon('clock')} ${done ? `上次分析：${esc(book.lastAnalyzed || '刚刚')} · 抽样 ${book.sampled || 14} 章` : '还没有分析过 · 点击右侧按钮，约 20 秒生成口味报告'}</div>
      </div>
      <div class="bh-actions">
        <button type="button" class="btn primary lg" data-action="analyze" data-id="${book.id}" ${analyzing ? 'disabled' : ''}>${icon('sparkles')} ${analyzing ? '分析中…' : (done ? '重新分析' : '开始分析')}</button>
        <button type="button" class="btn secondary lg" data-action="edit-note" data-id="${book.id}">${icon('edit')} 补充说明</button>
      </div>
    </section>
    ${analyzing ? analysisHTML(book) : ''}
    <div class="report-grid">
      <div class="report-main">${done ? reportMainHTML(book) : reportEmptyHTML(book)}</div>
      <aside class="report-side">${noteCardHTML(book)}${book.report ? keywordsCardHTML(book) : ''}${chaptersCardHTML(book)}</aside>
    </div>
  </div>`;
}

function analysisHTML(book) {
  const a = state.analysis;
  const p = Math.round(a ? a.progress : 0);
  const st = analysisStage(p);
  const steps = ['拆解章节', '提取文风', '归因口味', '生成报告'];
  return `<section class="analysis-card" aria-live="polite">
    <div class="analysis-top"><span class="spinner" aria-hidden="true"></span><div><div class="analysis-stage" id="anStage">${st.stage}</div><div class="analysis-sub" id="anSub">${st.sub}</div></div><span class="analysis-pct" id="anPct">${p}%</span></div>
    <div class="progress"><i id="anFill" style="width:${p}%"></i></div>
    <div class="an-steps">${steps.map((s, i) => `<span class="an-step ${i < st.step ? 'done' : ''} ${i === st.step && p < 100 ? 'active' : ''}" data-step="${i}">${s}</span>`).join('')}</div>
  </section>`;
}

function reportMainHTML(book) {
  const r = book.report;
  return `<section class="portrait-card">
      <div class="row between wrap"><span class="tag accent lg">${icon('sparkles')} 总体画像</span><span class="tiny muted">基于抽样 ${book.sampled || 14} 章 · DeepFin 归纳</span></div>
      <blockquote class="portrait-quote">“${esc(r.portrait)}”</blockquote>
      <div class="kw-row"><span class="kw-label">关键词</span>${r.keywords.map(k => `<span class="tag">${esc(k)}</span>`).join('')}</div>
    </section>
    <div class="dims-grid">${r.dims.map(dimCardHTML).join('')}</div>
    <section>
      <div class="section-head"><h2 class="section-title">原文例句</h2><span class="section-sub">最能代表这本书口味特征的句子</span></div>
      <div class="quote-grid">${r.quotes.map(quoteCardHTML).join('')}</div>
    </section>
    <section class="cta-band">
      <div><div class="cta-title">用这份口味档案，开一本新书</div><div class="cta-sub">会带上这本书的口味偏好；创建后进入创作台，随时可以调整。</div></div>
      <button type="button" class="btn primary lg" data-action="write-from-book" data-id="${book.id}">按这个口味开始写 →</button>
    </section>`;
}
function dimCardHTML(d) {
  const danger = d.key === 'taboo';
  return `<article class="dim-card ${danger ? 'danger' : ''}">
    <div class="dim-head"><span class="dim-ic">${icon(d.icon)}</span><div><div class="dim-title">${esc(d.title)}</div><div class="dim-desc">${esc(d.desc)}</div></div></div>
    <div class="dim-tags">${d.tags.map(t => `<span class="tag ${danger ? 'danger' : 'accent'}">${esc(t)}</span>`).join('')}</div>
    <ul class="dim-points">${d.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul>
  </article>`;
}
function quoteCardHTML(q) {
  return `<article class="quote-card">
    <span class="qmark">${icon('quote')}</span>
    <p class="quote-text">${esc(q.text)}</p>
    <div class="quote-src"><span>${esc(q.src)}</span><button type="button" class="icon-btn sm" data-action="copy" data-text="${esc(q.text + ' —— ' + q.src)}" title="复制例句" aria-label="复制例句">${icon('copy')}</button></div>
  </article>`;
}
function reportEmptyHTML(book) {
  return `<section class="card">${emptyStateHTML('sparkles', '这本书还没有口味报告', '点击「开始分析」，DeepFin 会抽样阅读全书，归纳文风、结构、内容与雷点，并摘录原文例句。', `<button type="button" class="btn primary" data-action="analyze" data-id="${book.id}">${icon('sparkles')} 开始分析</button>`)}
    <div class="row wrap" style="justify-content:center;gap:8px;padding:0 10px 6px">
      <span class="tag">${icon('pen')} 文风</span><span class="tag">${icon('list')} 结构</span><span class="tag">${icon('sparkles')} 内容</span><span class="tag danger">${icon('shield')} 雷点</span><span class="tag">${icon('quote')} 原文例句</span>
    </div>
  </section>`;
}
function noteCardHTML(book) {
  const note = (book.note || '').trim();
  return `<section class="card side-card">
    <div class="side-head"><h3 class="side-title">${icon('edit')} 我的补充说明</h3><button type="button" class="btn ghost sm" data-action="edit-note" data-id="${book.id}">${icon('edit')} 编辑</button></div>
    ${note ? `<div class="note-body">${esc(note)}</div><div class="note-meta">${book.noteUpdated ? '更新于 ' + esc(book.noteUpdated) + ' · ' : ''}下次分析会优先参考</div>` : `<div class="note-empty">还没有补充说明。告诉 AI 分析这本书时需要额外注意什么，例如“多关注对白里的潜台词”。</div>`}
  </section>`;
}
function keywordsCardHTML(book) {
  const r = book.report;
  return `<section class="card side-card">
    <div class="side-head"><h3 class="side-title">${icon('sparkles')} 口味关键词</h3><span class="tiny muted">来自这本书</span></div>
    <div class="kw-row">${r.keywords.map(k => `<span class="tag accent">${esc(k)}</span>`).join('')}</div>
    <div class="note-meta">基于抽样 ${book.sampled || 14} 章 · 已分析 ${book.analysisCount || 1} 次</div>
  </section>`;
}
function chaptersCardHTML(book) {
  return `<section class="card side-card">
    <div class="side-head"><h3 class="side-title">${icon('book-open')} 原书章节预览</h3><span class="tiny muted">点击展开试读</span></div>
    <div class="chapter-list">${(book.chapterPreviews || []).map((ch, i) => {
      const key = `${book.id}-${i}`;
      const open = !!state.ui.openChapters[key];
      return `<div class="chapter-item">
        <button type="button" class="chapter-toggle" data-action="toggle-chapter" data-key="${key}" aria-expanded="${open}">${icon('chevron-right')}<span class="ch-title">${esc(ch.title)}</span><span class="ch-tag" data-ch-tag="${key}">${open ? '收起' : '试读'}</span></button>
        <div class="chapter-text" data-ch-text="${key}" ${open ? '' : 'hidden'}>${esc(ch.text)}</div>
      </div>`;
    }).join('')}</div>
  </section>`;
}

/* ---------------- 我的口味 ---------------- */
function tasteHTML() {
  const doneBooks = state.books.filter(b => b.status === 'done');
  const sampled = doneBooks.reduce((s, b) => s + (b.sampled || 0), 0);
  const saved = state.tasteNote || '';
  const draft = state.tasteNoteDraft != null ? state.tasteNoteDraft : saved;
  const sourceText = doneBooks.length ? doneBooks.map(b => `《${b.title}》`).join('') : '还没有已分析的参考书';
  const stateText = saved ? (state.tasteSavedAt ? '已保存 · ' + state.tasteSavedAt : '已生效') : '暂无补充';
  return `<div class="page taste-page">
    <header class="page-head">
      <div><h1 class="page-title">我的口味</h1><p class="page-sub">DeepFin 从你导入的参考书里，持续归纳出的全局阅读口味。它不会被固定死，每分析一本新书都会重新校准。</p></div>
      <div class="page-actions"><button type="button" class="btn secondary" id="tasteRefreshBtn" data-action="taste-refresh">${icon('refresh')} 重新归纳</button></div>
    </header>
    <section class="taste-hero">
      <div>
        <span class="tag accent lg">${icon('sparkles')} 全局口味画像</span>
        <div class="taste-quote">“你是一个喜欢西幻、修罗场、强强拉扯剧情的读者，偏爱冷峻克制的文风，也享受人物之间没说出口的张力。”</div>
        <div class="kw-row"><span class="kw-label">偏好关键词</span>${['西幻', '修罗场', '强强拉扯', '冷峻克制', '群像权谋', '克制留白'].map(k => `<span class="tag">${esc(k)}</span>`).join('')}</div>
        <div class="taste-sources"><span class="taste-src-label">来源书籍</span>${doneBooks.map(b => `<a class="source-chip" href="#/book/${b.id}">${coverHTML(b.title, b.author, b.cover, 'xs')}${esc(b.title)}</a>`).join('') || '<span class="note-empty">导入并分析一本参考书后，这里会出现来源。</span>'}</div>
      </div>
      <div class="taste-side">
        <div class="taste-metric"><div class="num">${doneBooks.length} 本</div><div class="lbl">已分析来源书</div></div>
        <div class="taste-metric"><div class="num">${sampled} 章</div><div class="lbl">累计抽样阅读</div></div>
        <div class="taste-metric"><div class="num">${TASTE_PREFS.length} 个</div><div class="lbl">稳定偏好情节</div></div>
        <div class="tiny muted">最近归纳：<span id="tasteRefreshedAt">${esc(state.tasteRefreshedAt)}</span></div>
      </div>
    </section>
    <div class="taste-grid">
      <div class="taste-main">
        <div class="callout"><span>${icon('info')}</span><div><b>之后分析新书时，会自动优先看这些偏好，除非你写了补充。</b><div class="sub">优先级：单书补充说明 ＞ 全局「我的口味」＞ 新书原文；如果一本新书和现有口味冲突，报告里会单独标注。</div></div></div>
        <section class="section">
          <div class="section-head"><h2 class="section-title">偏好情节</h2><span class="section-sub">从已分析的书里反复出现的喜好，点开书籍可回看原书报告</span></div>
          <div class="pref-grid">${TASTE_PREFS.map(p => `<article class="pref-card">
            <div class="pref-head"><h3 class="pref-title">${esc(p.title)}</h3><span class="row gap-6" style="flex-wrap:wrap;justify-content:flex-end">${p.tags.map(t => `<span class="tag accent">${esc(t)}</span>`).join('')}</span></div>
            <p class="pref-desc">${esc(p.desc)}</p>
            <blockquote class="pref-quote">${esc(p.quote)}<span class="src">${esc(p.src)}</span></blockquote>
          </article>`).join('')}</div>
        </section>
      </div>
      <aside class="taste-aside">
        <section class="card side-card">
          <div class="side-head"><h3 class="side-title">${icon('edit')} 我的补充</h3><span class="tiny muted">可随时修改</span></div>
          <div class="note-current">${saved ? esc(saved) : '<span class="note-empty">还没有全局补充。写下你想让 AI 长期记住的偏好。</span>'}</div>
          <label class="f-label" for="tasteNoteInput">编辑全局补充</label>
          <textarea id="tasteNoteInput" class="input note-editor" data-bind="tasteNoteDraft" placeholder="例如：最近更想看群像戏份多一点的小说，少一点感情线拉扯；遇到修罗场请重点分析人物立场。">${esc(draft)}</textarea>
          <div class="note-actions">
            <button type="button" class="btn primary sm" data-action="taste-save">${icon('check')} 保存补充</button>
            <button type="button" class="btn ghost sm" data-action="taste-clear">清空</button>
            <span class="note-state" id="tasteNoteState">${stateText}</span>
          </div>
        </section>
        <section class="card side-card">
          <div class="side-head"><h3 class="side-title">${icon('book-open')} 来源书籍</h3><span class="tiny muted">${doneBooks.length} 本</span></div>
          <div class="source-list">${doneBooks.map(b => `<a class="source-row" href="#/book/${b.id}">${coverHTML(b.title, b.author, b.cover, 'xs')}<span class="grow"><div class="sr-name">《${esc(b.title)}》</div><div class="sr-meta">${esc(b.author)} · 抽样 ${b.sampled || 14} 章 · ${esc(b.lastAnalyzed || '刚刚')}</div></span>${icon('chevron-right')}</a>`).join('') || '<div class="note-empty">还没有来源书籍。</div>'}</div>
          <div class="note-meta">全局画像会随来源书籍的变化而更新；单本书的报告与补充仍各自独立保存。</div>
        </section>
      </aside>
    </div>
  </div>`;
}

/* ---------------- 我的作品 ---------------- */
function worksHTML() {
  const f = state.worksFilter || 'all';
  const works = state.works;
  const count = { all: works.length, original: works.filter(w => w.mode === 'original').length, fanfic: works.filter(w => w.mode === 'fanfic').length, done: works.filter(w => w.chaptersDone >= w.chaptersTotal).length };
  const filters = [['all', '全部'], ['original', '原创参照'], ['fanfic', '同人续写·改写'], ['done', '已完结']];
  const list = works.filter(w => f === 'all' ? true : f === 'done' ? w.chaptersDone >= w.chaptersTotal : w.mode === f);
  let content;
  if (list.length) {
    content = `<div class="works-grid">${list.map(workCardHTML).join('')}</div>`;
  } else if (!works.length) {
    content = `<div class="card">${emptyStateHTML('pen', '还没有作品', '参考书是“读”的，作品是“写”的。新建一部作品，把喜欢的口味变成自己的故事。', `<button type="button" class="btn primary" data-action="open-work-modal">${icon('plus')} 新建作品</button>`)}</div>`;
  } else {
    const labels = { done: ['还没有已完结的作品', '现在的作品都还在连载中。等它们写完，会自动出现在这里。'], original: ['还没有「原创参照」的作品', '原创参照适合借文风与描写方式，写一个全新的故事。'], fanfic: ['还没有「同人续写·改写」的作品', '同人续写·改写会沿用原书人物设定与世界观，续写或改写故事。'] };
    const [t, s] = labels[f] || ['这个分类下还没有作品', '换一个筛选条件，或新建一部作品。'];
    content = `<div class="card">${emptyStateHTML('folder', t, s, `<div class="row wrap" style="justify-content:center"><button type="button" class="btn soft" data-action="set-works-filter" data-filter="all">${icon('list')} 查看全部作品</button><button type="button" class="btn primary" data-action="open-work-modal">${icon('plus')} 新建作品</button></div>`)}</div>`;
  }
  return `<div class="page works-page">
    <header class="page-head">
      <div><h1 class="page-title">我的作品</h1><p class="page-sub">这里收录你正在写的故事，与参考书库分开管理。每部作品可以选多个口味档案，写作模式与创作节奏都能随时切换。</p></div>
      <div class="page-actions"><button type="button" class="btn primary lg" data-action="open-work-modal">${icon('plus')} 新建作品</button></div>
    </header>
    <div class="lib-toolbar">
      <div class="seg" role="tablist" aria-label="筛选作品">${filters.map(([k, label]) => `<button type="button" role="tab" aria-selected="${f === k}" class="${f === k ? 'active' : ''}" data-action="set-works-filter" data-filter="${k}">${label} <span class="muted" style="font-weight:500">${count[k]}</span></button>`).join('')}</div>
      <div class="lib-hint">${icon('info')} 作品只保存在本机，不会上传</div>
    </div>
    ${content}
  </div>`;
}
function workCardHTML(w) {
  const pct = Math.min(100, Math.round((w.chaptersDone / (w.chaptersTotal || 1)) * 100));
  const modeLabel = w.mode === 'original' ? '原创参照' : '同人续写·改写';
  const rhythmLabel = w.rhythm === 'auto' ? '全自动连写' : '人机协作';
  const finished = w.chaptersDone >= w.chaptersTotal;
  const tasteNames = (w.tasteIds || []).map(id => id === 'global' ? '全局画像' : bookTitleById(id) ? `《${bookTitleById(id)}》` : '').filter(Boolean);
  return `<a class="work-card" href="#/work/${w.id}">
    <div class="work-top">
      ${coverHTML(w.title, '我的作品', w.cover)}
      <div class="grow">
        <div class="row between" style="align-items:flex-start"><h2 class="work-title">${esc(w.title)}</h2><span class="tag ${finished ? 'ok' : (w.rhythm === 'auto' ? 'accent' : '')}">${icon(finished ? 'check' : (w.rhythm === 'auto' ? 'zap' : 'pen'))} ${finished ? '已完结' : '写作中'}</span></div>
        <p class="work-insp">${esc(w.inspiration || '还没有写一句话灵感，进入创作台直接开写吧。')}</p>
      </div>
    </div>
    <div class="work-tags">
      <span class="tag">${icon(w.mode === 'fanfic' ? 'book-open' : 'pen')} ${modeLabel}</span>
      <span class="tag ${w.rhythm === 'auto' ? 'accent' : ''}">${icon('zap')} ${rhythmLabel}</span>
      <span class="tag">每章约 ${w.wordsPerChapter} 字</span>
      ${tasteNames.length ? `<span class="tag outline">${icon('sparkles')} ${esc(clampText(tasteNames.join(' '), 18))}</span>` : ''}
    </div>
    <div class="work-progress">
      <div class="work-prog-row"><span>已写 ${w.chaptersDone} / ${w.chaptersTotal} 章</span><span>约 ${fmtWords(w.chaptersDone * w.wordsPerChapter)}</span></div>
      <div class="progress"><i style="width:${pct}%"></i></div>
    </div>
    <div class="work-foot"><span>最近编辑：${esc(w.updated || '刚刚')}</span><span class="book-link">继续创作 ${icon('arrow-right')}</span></div>
  </a>`;
}

/* ---------------- 对话式创作台 ---------------- */
function modeHintHTML(work) {
  const mode = work.mode === 'fanfic'
    ? `<span class="mh-item">${icon('book-open')}<span><b>同人续写·改写</b>：沿用原书人物设定与世界观，续写或改写故事。</span></span>`
    : `<span class="mh-item">${icon('pen')}<span><b>原创参照</b>：借参考书的文风与情节描写方式，写一个全新的故事。</span></span>`;
  const rhythm = work.rhythm === 'auto'
    ? `<span class="mh-item">${icon('zap')}<span><b>全自动连写</b>：按大纲连续写作，可随时暂停。</span></span>`
    : `<span class="mh-item">${icon('circle')}<span><b>人机协作</b>：每一步先给方案，等你确认再写。</span></span>`;
  return mode + rhythm;
}
function draftHTML(d) {
  return `<div class="draft">
    <div class="draft-head"><span class="draft-title">${esc(d.title)}</span><span class="draft-status">已写入草稿 · 约 ${Number(d.words) || 0} 字</span></div>
    <p class="draft-excerpt">${esc(d.excerpt)}</p>
    <div class="draft-foot"><span>已同步到「作品目录」</span><span>·</span><span>可在右侧大纲查看进度</span></div>
  </div>`;
}
function messagesHTML(work) {
  let html = work.chat.map(m => {
    if (m.role === 'user') return `<div class="msg user"><div class="msg-body"><div class="bubble user">${esc(m.text)}</div></div></div>`;
    return `<div class="msg ai"><div class="msg-avatar" aria-hidden="true">笔</div><div class="msg-body"><div class="bubble ai">${esc(m.text)}</div>${m.draft ? draftHTML(m.draft) : ''}</div></div>`;
  }).join('');
  if (state.writing && state.writing.workId === work.id) {
    html += `<div class="msg ai" id="typingMsg"><div class="msg-avatar" aria-hidden="true">笔</div><div class="msg-body"><div class="bubble ai"><span class="typing-text">书写中…<span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span></span></div></div></div>`;
  }
  return html;
}
function autoBarHTML(work) {
  if (work.rhythm !== 'auto' || !state.auto || state.auto.workId !== work.id) return '';
  const a = state.auto;
  const target = a.target || autoTarget(work);
  const pct = Math.round(a.progress || 0);
  const done = !!a.done;
  const paused = !!a.paused && !done;
  const title = done ? `全自动连写已完成 · 第 ${target.no} 章 ${target.title} 已写入草稿` : paused ? `已暂停 · 第 ${target.no} 章 ${target.title}` : `全自动连写中 · 第 ${target.no} 章 ${target.title}`;
  const sub = done ? '进度 100% · 可点「再演示一次」重新观看，或切回人机协作继续打磨' : paused ? `进度 ${pct}% · 点击「继续连写」接着写` : `进度 ${pct}% · 完成后自动写入草稿`;
  const ic = done ? 'check' : paused ? 'play' : 'pause';
  const btn = done ? `${icon('refresh')} 再演示一次` : paused ? `${icon('play')} 继续连写` : `${icon('pause')} 暂停`;
  return `<div class="auto-bar ${paused ? 'paused' : ''} ${done ? 'done' : ''}" id="autoBar" aria-live="polite">
    <div class="auto-top"><span class="auto-ic" id="autoIc">${icon(ic)}</span><div class="grow"><div class="auto-title" id="autoTitle">${title}</div><div class="auto-sub" id="autoSub">${sub}</div></div><span class="auto-pct" id="autoPct">${pct}%</span><button type="button" class="btn secondary sm" id="autoBtn" data-action="auto-main">${btn}</button></div>
    <div class="progress"><i id="autoFill" style="width:${pct}%"></i></div>
  </div>`;
}
function deskHTML(work) {
  const writing = state.writing && state.writing.workId === work.id;
  return `<div class="desk">
    <section class="panel chat-panel" aria-label="对话式创作台">
      <header class="chat-head">
        <div class="chat-title-row">
          <div><div class="desk-eyebrow">对话式创作台</div><h1 class="chat-title">${esc(work.title)}</h1></div>
          <span class="saved-pill">${icon('check')} 已自动保存</span>
        </div>
        <div class="control-row">
          <div class="ctrl-group">
            <div class="ctrl-label"><span>写作模式</span><span class="hint-ic" title="原创参照：借参考书的文风与情节描写方式，写一个全新的故事。&#10;同人续写·改写：沿用原书人物设定与世界观，续写或改写故事。">${icon('info')}</span></div>
            <div class="seg accent" role="group" aria-label="写作模式">
              <button type="button" class="${work.mode === 'original' ? 'active' : ''}" data-action="switch-mode" data-value="original" aria-pressed="${work.mode === 'original'}">原创参照</button>
              <button type="button" class="${work.mode === 'fanfic' ? 'active' : ''}" data-action="switch-mode" data-value="fanfic" aria-pressed="${work.mode === 'fanfic'}">同人续写·改写</button>
            </div>
          </div>
          <div class="ctrl-group">
            <div class="ctrl-label"><span>创作节奏</span><span class="hint-ic" title="人机协作：每一步先给方案，等你确认再写。&#10;全自动连写：按大纲连续写作，可随时暂停。">${icon('info')}</span></div>
            <div class="seg accent" role="group" aria-label="创作节奏">
              <button type="button" class="${work.rhythm === 'collab' ? 'active' : ''}" data-action="switch-rhythm" data-value="collab" aria-pressed="${work.rhythm === 'collab'}">人机协作</button>
              <button type="button" class="${work.rhythm === 'auto' ? 'active' : ''}" data-action="switch-rhythm" data-value="auto" aria-pressed="${work.rhythm === 'auto'}">全自动连写</button>
            </div>
          </div>
          ${work.mode === 'fanfic' ? `<span class="ref-chip">${icon('book-open')} 参照《${esc(bookTitleById(work.fanbookId) || '长夜将明')}》</span>` : ''}
        </div>
        <div class="mode-hint" id="modeHint">${modeHintHTML(work)}</div>
      </header>
      <div class="chat-scroll" id="chatScroll" tabindex="0" aria-label="对话记录">${messagesHTML(work)}</div>
      <footer class="chat-foot">
        ${autoBarHTML(work)}
        <div class="chips" aria-label="快捷指令">${CHIPS.map(c => `<button type="button" class="chip" data-action="chip" data-text="${esc(c)}" ${writing ? 'disabled' : ''}>${esc(c)}</button>`).join('')}</div>
        <form class="composer" id="composerForm" autocomplete="off">
          <input class="input" id="chatInput" placeholder="${work.mode === 'fanfic' ? '告诉 AI 想续写或改写哪一段…' : '告诉 AI 你想怎么写…'}" aria-label="输入创作指令" ${writing ? 'disabled' : ''} maxlength="300">
          <button class="send-btn" type="submit" aria-label="发送" ${writing ? 'disabled' : ''}>${icon('arrow-up')}</button>
        </form>
      </footer>
    </section>
    <aside class="panel side-panel" aria-label="作品侧栏">${rightPanelHTML(work)}</aside>
  </div>`;
}
function rightPanelHTML(work) {
  const tab = ['characters', 'outline', 'bible'].includes(state.ui.rightTab) ? state.ui.rightTab : 'characters';
  const tabs = [['characters', '人物图鉴', 'users'], ['outline', '大纲', 'list'], ['bible', '故事圣经', 'book-open']];
  const body = tab === 'characters' ? charactersTabHTML(work) : tab === 'outline' ? outlineTabHTML(work) : bibleTabHTML(work);
  return `<div class="side-tabs"><div class="seg plain full" role="tablist" aria-label="作品侧栏">
      ${tabs.map(([k, label, ic]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'active' : ''}" data-action="right-tab" data-tab="${k}">${icon(ic)} ${label}</button>`).join('')}
    </div></div>
    <div class="side-scroll" id="sideScroll">${body}</div>`;
}
function seedEmptyHTML(iconName, title, text) {
  return `<div class="rp-empty"><div class="empty-ic">${icon(iconName)}</div><h4>${title}</h4><p>${text}</p><button type="button" class="btn soft sm" data-action="seed-work">${icon('sparkles')} 生成示例人物与大纲</button></div>`;
}
function charactersTabHTML(work) {
  if (!work.cast || !work.cast.length) return `<div class="rp-head"><div><h3 class="rp-title">人物图鉴</h3><p class="rp-sub">点击人物卡片查看小传、出场情节与形象图</p></div></div>` + seedEmptyHTML('users', '还没有人物设定', '可以先让我生成一组示例人物、大纲与故事圣经，也可以直接在对话里描述你想到的角色。');
  const list = work.cast.map(id => CAST_LIBRARY[id]).filter(Boolean);
  return `<div class="rp-head"><div><h3 class="rp-title">人物图鉴</h3><p class="rp-sub">点击人物卡片查看小传、出场情节与形象图</p></div><span class="tag">${list.length} 位</span></div>
    <div class="char-list">${list.map(c => `<button type="button" class="char-card" data-action="open-char" data-id="${esc(c.id)}">
      ${avatarSvg(c.id, 46)}
      <span class="char-body">
        <span class="char-name-row"><span class="char-name">${esc(c.name)}</span><span class="char-role">${esc(c.role)}</span></span>
        <span class="char-tags">${c.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</span>
        <span class="char-plot">${esc(c.plot)}</span>
      </span>
      <span class="char-arrow">${icon('chevron-right')}</span>
    </button>`).join('')}</div>`;
}
function outlineTabHTML(work) {
  if (!work.outline || !work.outline.length) return `<div class="rp-head"><div><h3 class="rp-title">大纲</h3><p class="rp-sub">按卷与章节推进故事，写作中的章节会高亮</p></div></div>` + seedEmptyHTML('list', '还没有大纲', '生成一份示例卷纲后，全自动连写会按它往下写；每一章都会标出已写、写作中或待写。');
  const statusMap = { done: { label: '已写', cls: 'ok', ic: 'check' }, writing: { label: '写作中', cls: 'accent', ic: 'pen' }, todo: { label: '待写', cls: 'outline', ic: 'circle' } };
  let total = 0, done = 0;
  work.outline.forEach(v => v.chapters.forEach(c => { total++; if (c.status === 'done') done++; }));
  return `<div class="rp-head"><div><h3 class="rp-title">大纲</h3><p class="rp-sub">按卷列出章节进度 · 已写 ${done} / ${total} 章</p></div><span class="tag accent">${icon('list')} ${work.outline.length} 卷</span></div>
    ${work.outline.map(vol => `<div class="vol-block"><div class="vol-title"><span>${esc(vol.volume)}</span><span>${vol.chapters.length} 章</span></div>${vol.chapters.map(c => {
      const st = statusMap[c.status] || statusMap.todo;
      return `<button type="button" class="out-card ${esc(c.status)}" data-action="outline-click" data-msg="第 ${c.no} 章 ${esc(c.title)} · ${st.label}${c.summary ? ' · ' + esc(c.summary) : ''}">
        <span class="out-top"><span class="out-no">第 ${c.no} 章</span><span class="out-title">${esc(c.title)}</span><span class="tag ${st.cls}">${icon(st.ic)} ${st.label}</span></span>
        <span class="out-sum">${esc(c.summary || '')}</span>
      </button>`;
    }).join('')}</div>`).join('')}`;
}
function bibleTabHTML(work) {
  if (!work.bible) return `<div class="rp-head"><div><h3 class="rp-title">故事圣经</h3><p class="rp-sub">人物、世界、伏笔与时间线，随写随更新</p></div></div>` + seedEmptyHTML('book-open', '故事圣经还是空的', '生成示例设定后，这里会整理人物关系、世界规则、未回收伏笔与故事时间线。');
  const sub = ['people', 'world', 'threads', 'timeline'].includes(state.ui.bibleSub) ? state.ui.bibleSub : 'people';
  const tabs = [['people', '人物'], ['world', '世界'], ['threads', '伏笔'], ['timeline', '时间线']];
  let body = '';
  if (sub === 'people') body = `<div class="bible-list">${work.bible.people.map(p => `<div class="bible-item"><h4>${esc(p.name)}<span class="tag">${esc(p.role)}</span></h4><p>${esc(p.text)}</p></div>`).join('')}</div>`;
  else if (sub === 'world') body = `<div class="bible-list">${work.bible.world.map(w => `<div class="bible-item"><h4>${icon('globe')} ${esc(w.title)}</h4><p>${esc(w.text)}</p></div>`).join('')}</div>`;
  else if (sub === 'threads') body = `<div class="bible-list">${work.bible.threads.map(t => `<div class="bible-item"><h4>${icon('flag')} ${esc(t.title)}</h4><p>${esc(t.text)}</p><span class="meta">${esc(t.meta)}</span></div>`).join('')}</div>`;
  else body = `<div class="bible-list">${work.bible.timeline.map(t => `<div class="tl-item"><span class="tl-dot"></span><div><div class="tl-when">${esc(t.when)}</div><div class="tl-text">${esc(t.text)}</div></div></div>`).join('')}</div>`;
  return `<div class="rp-head"><div><h3 class="rp-title">故事圣经</h3><p class="rp-sub">人物、世界、伏笔与时间线，随写随更新</p></div></div>
    <div class="subtabs" role="tablist" aria-label="故事圣经子标签">${tabs.map(([k, label]) => `<button type="button" role="tab" aria-selected="${sub === k}" class="${sub === k ? 'active' : ''}" data-action="bible-sub" data-sub="${k}">${label}</button>`).join('')}</div>
    ${body}`;
}

/* ---------------- 设置页 ---------------- */
function apiStatusHTML(a) {
  if (a.status === 'ok') return `<span class="status-dot ok"></span>已连接 · ${a.latency} ms`;
  if (a.status === 'busy') return `<span class="status-dot busy"></span>连接中…`;
  return `<span class="status-dot"></span>未测试`;
}
function apiModelsHTML(group) {
  const a = state.settings.api[group];
  if (!a.models || !a.models.length) return '';
  return `<span class="f-label" style="font-size:11px">可用模型</span>${a.models.map(m => `<button type="button" class="model-chip" data-action="pick-model" data-group="${group}" data-model="${esc(m)}">${esc(m)}</button>`).join('')}`;
}
function apiCardHTML(group) {
  const a = state.settings.api[group];
  const presets = API_PRESETS[group];
  const isText = group === 'text';
  const opts = Object.keys(presets).map(k => `<option value="${k}" ${a.preset === k ? 'selected' : ''}>${esc(presets[k].name)}</option>`).join('') + `<option value="custom" ${a.preset === 'custom' ? 'selected' : ''}>自定义</option>`;
  return `<div class="card api-card" id="apiCard-${group}">
    <div class="api-head">
      <span class="api-ic">${icon(isText ? 'pen' : 'image')}</span>
      <div><div class="api-title">${isText ? '文本模型' : '画图模型'}</div><div class="api-desc">${isText ? '用于口味分析、创作对话与正文写作' : '用于人物图鉴里的形象图生成'}</div></div>
      <span class="api-status" id="apiStatus-${group}">${apiStatusHTML(a)}</span>
    </div>
    <div class="api-fields">
      <div class="api-row">
        <div class="field"><label class="f-label" for="apiPreset-${group}">提供商预设</label><select class="input" id="apiPreset-${group}" data-change="api-provider" data-group="${group}">${opts}</select></div>
        <div class="field"><label class="f-label" for="apiModel-${group}">模型</label><input class="input" id="apiModel-${group}" data-bind="settings.api.${group}.model" value="${esc(a.model)}" placeholder="模型名称" spellcheck="false" autocomplete="off"></div>
      </div>
      <div class="field"><label class="f-label" for="apiBase-${group}">Base URL <span class="opt">OpenAI 兼容接口</span></label><input class="input" id="apiBase-${group}" data-bind="settings.api.${group}.base" value="${esc(a.base)}" placeholder="https://…/v1" spellcheck="false" autocomplete="off"></div>
      <div class="field"><label class="f-label" for="apiKey-${group}">API Key <span class="opt">仅保存在本机</span></label><div class="input-wrap"><input class="input" id="apiKey-${group}" type="password" data-bind="settings.api.${group}.key" value="${esc(a.key)}" placeholder="输入 API Key（本地演示，不会联网）" spellcheck="false" autocomplete="off"><button type="button" class="icon-btn sm" data-action="toggle-key" data-target="apiKey-${group}" aria-label="显示或隐藏 API Key" title="显示 / 隐藏">${icon('eye')}</button></div></div>
    </div>
    <div class="api-actions">
      <button type="button" class="btn secondary sm" data-action="test-api" data-group="${group}">${icon('zap')} 测试连接</button>
      <button type="button" class="btn ghost sm" data-action="fetch-models" data-group="${group}">${icon('refresh')} 拉取模型</button>
    </div>
    <div class="api-models" id="apiModels-${group}">${apiModelsHTML(group)}</div>
  </div>`;
}
function personaRowHTML(p) {
  return `<div class="persona-row">
    <span class="persona-av">${esc((p.name || '人').slice(0, 1))}</span>
    <div class="persona-info"><div class="persona-name">${esc(p.name)}${p.builtin ? '<span class="tag" style="height:18px;padding:0 6px;font-size:10px">内置</span>' : ''}</div><div class="persona-desc">${esc(p.desc || '还没有口吻描述')}</div></div>
    ${p.builtin ? '' : `<button type="button" class="icon-btn sm" data-action="persona-edit" data-id="${esc(p.id)}" aria-label="编辑 ${esc(p.name)}" title="编辑人设">${icon('edit')}</button><button type="button" class="icon-btn sm" data-action="persona-delete" data-id="${esc(p.id)}" aria-label="删除 ${esc(p.name)}" title="删除人设">${icon('trash')}</button>`}
  </div>`;
}
function tonePreviewHTML(key) {
  const t = state.settings.tones[key];
  const p = state.personas.find(x => x.id === t.personaId) || state.personas[0] || { name: '编辑', example: '' };
  const av = esc((p.name || '编').slice(0, 1));
  if (!t.enabled) return `<span class="tone-av" style="background:var(--surface-3);color:var(--ink-3)">${av}</span><div class="mini-bubble off">已关闭 · 使用默认编辑口吻</div>`;
  return `<span class="tone-av">${av}</span><div class="mini-bubble">${esc(p.example)}</div>`;
}
function toneRowHTML(key) {
  const t = state.settings.tones[key];
  const label = key === 'report' ? '口味分析报告口吻' : '创作对话口吻';
  const desc = key === 'report' ? '开启后，口味报告的总体画像会模仿所选人设的语气。' : '开启后，创作台里 AI 的回复会使用所选人设的语气。';
  return `<div class="tone-row" id="tone-${key}" data-tone="${key}">
    <div class="tone-top">
      <span class="tone-label" title="${desc}">${label}</span>
      <button type="button" class="switch ${t.enabled ? 'on' : ''}" role="switch" aria-checked="${t.enabled}" aria-label="${label}" data-action="toggle-tone" data-tone="${key}"></button>
      <select class="input" data-change="tone-persona" data-tone="${key}" aria-label="${label}的人设" ${t.enabled ? '' : 'disabled'}>${state.personas.map(p => `<option value="${esc(p.id)}" ${p.id === t.personaId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    </div>
    <div class="tone-preview">${tonePreviewHTML(key)}</div>
  </div>`;
}
function settingsHTML() {
  const settings = state.settings;
  return `<div class="page settings-page" style="padding-top:22px;padding-bottom:24px">
    <header class="page-head" style="margin-bottom:14px">
      <div><h1 class="page-title">设置</h1><p class="page-sub">模型、人设与外观都保存在这台电脑上；本页仅为前端演示，不会发出真实请求，也不保存真实密钥。</p></div>
      <div class="page-actions"><span class="tag ok lg">${icon('shield')} 本地运行</span></div>
    </header>
    <div class="settings-stack">
      <section id="sec-api" style="scroll-margin-top:16px">
        <div class="section-head" style="margin-bottom:9px"><h2 class="section-title">模型 API</h2><span class="section-sub">两组独立配置 · 测试连接与拉取模型均为本地模拟</span></div>
        <div class="api-grid">${apiCardHTML('text')}${apiCardHTML('image')}</div>
      </section>
      <div class="settings-row2" id="sec-people" style="scroll-margin-top:16px">
        <section class="card set-card" id="sec-persona">
          <div class="set-head"><div><h3 class="set-title">${icon('users')} 人设</h3><p class="set-sub">自定义 AI 的说话方式，可被下方两个口吻开关选用。</p></div><button type="button" class="btn soft sm" data-action="persona-new">${icon('plus')} 新增人设</button></div>
          <div class="persona-list">${state.personas.map(personaRowHTML).join('')}</div>
        </section>
        <section class="card set-card" id="sec-tone">
          <div class="set-head"><div><h3 class="set-title">${icon('sparkles')} 口吻开关</h3><p class="set-sub">两个开关彼此独立，关闭时回到默认编辑口吻。</p></div></div>
          <div class="tone-list">${toneRowHTML('report')}${toneRowHTML('chat')}</div>
          <div class="set-hint">示例语气会即时预览成气泡；切换到「娇羞女仆大肥鱼」看看效果。</div>
        </section>
      </div>
      <div class="settings-row3" id="sec-look" style="scroll-margin-top:16px">
        <section class="card set-card" id="sec-appearance">
          <div class="set-head"><div><h3 class="set-title">${icon('sun')} 外观</h3><p class="set-sub">同一份界面，一键切换亮色与暗色。</p></div></div>
          <div class="appearance-grid">
            <button type="button" class="theme-card ${state.theme === 'light' ? 'active' : ''}" data-action="set-theme" data-theme="light" aria-pressed="${state.theme === 'light'}"><span class="theme-swatch"><i></i><b></b><i></i></span><span><span class="theme-name">亮色 · 清透冷白</span><span class="theme-sub">E 方案 · 青蓝点睛</span></span></button>
            <button type="button" class="theme-card ${state.theme === 'dark' ? 'active' : ''}" data-action="set-theme" data-theme="dark" aria-pressed="${state.theme === 'dark'}"><span class="theme-swatch dark"><i></i><b></b><i></i></span><span><span class="theme-name">暗色 · 现代深色</span><span class="theme-sub">F 方案 · 亮绿点睛</span></span></button>
          </div>
          <div class="set-hint">主题会立即应用到整个界面，并记在这台电脑上；也可以随时用左下角的开关切换。</div>
        </section>
        <section class="card set-card" id="sec-about">
          <div class="set-head"><div><h3 class="set-title">${icon('info')} 关于</h3><p class="set-sub">知鱼 DeepFin · 本地优先的开源 AI 小说创作工作台</p></div><span class="tag">v0.1.0</span></div>
          <div class="about-list">
            <div class="about-row">${icon('folder')}<span class="k">本地数据</span><span class="v"><code>~/DeepFin/data</code></span><button type="button" class="icon-btn sm" data-action="copy" data-text="~/DeepFin/data" title="复制路径" aria-label="复制本地数据路径">${icon('copy')}</button></div>
            <div class="about-row">${icon('link')}<span class="k">GitHub</span><span class="v"><a href="https://github.com/DeepFin/DeepFin" target="_blank" rel="noopener noreferrer">DeepFin ${icon('link')}</a></span></div>
            <div class="about-row">${icon('shield')}<span class="k">许可证</span><span class="v">PolyForm Noncommercial 1.0.0</span></div>
          </div>
        </section>
      </div>
    </div>
  </div>`;
}

/* ---------------- 弹窗 / 抽屉 ---------------- */
function overlayRootEl() { return document.getElementById('overlayRoot'); }
function modalHTML(m) {
  if (m.type === 'import') return importModalHTML(m);
  if (m.type === 'work') return workModalHTML(m);
  if (m.type === 'persona') return personaModalHTML(m);
  if (m.type === 'supplement') return supplementModalHTML(m);
  return '';
}
function renderOverlay(animate = true) {
  const root = overlayRootEl();
  if (!root) return;
  let html = '';
  if (state.modal) html = modalHTML(state.modal);
  else if (state.ui.drawerChar) html = drawerHTML(state.ui.drawerChar);
  if (html && !animate) html = html.replace('class="overlay', 'class="overlay no-anim');
  root.innerHTML = html;
  if (state.modal && state.modal.type === 'import') wireDropzone();
}
function closeModal() { state.modal = null; renderOverlay(); }
function closeOverlay() {
  state.modal = null; state.ui.drawerChar = null; state.ui.genBusy = null; renderOverlay();
}

function importModalHTML(m) {
  return `<div class="overlay" data-action="overlay-click">
    <div class="modal" role="dialog" aria-modal="true" aria-label="导入参考书">
      <div class="modal-head"><div><h2 class="modal-title">导入参考书</h2><p class="modal-sub">导入你喜欢的小说，DeepFin 会读懂它的文风与情节偏好。</p></div><button type="button" class="icon-btn" data-action="close-overlay" aria-label="关闭">${icon('x')}</button></div>
      <div class="modal-body">
        <label class="dropzone" id="dropzone" for="importFile">
          <span class="drop-ic">${icon('upload')}</span>
          <span class="drop-title">把文件拖到这里，或点击选择文件</span>
          <span class="drop-sub">支持 TXT / EPUB / DOCX / PDF；选择后会自动解析并导入（演示）</span>
          <span class="format-row"><span class="tag">TXT</span><span class="tag">EPUB</span><span class="tag">DOCX</span><span class="tag">PDF</span></span>
          <input type="file" id="importFile" accept=".txt,.epub,.docx,.pdf,text/plain,application/pdf" hidden data-change="import-file">
        </label>
        ${m.file ? `<div class="file-picked">${icon('file')}<span class="grow">${esc(m.file)}</span><span class="tiny muted">${m.parsing ? '正在解析并生成章节预览…' : '已选择'}</span></div>${m.parsing ? `<div class="progress"><i style="width:100%;transition:width .9s linear;animation:pulseDot 1s infinite"></i></div>` : ''}` : ''}
        <div class="modal-note" style="text-align:center">文件只在本机解析，不会上传到任何服务器；导入后先显示为“待分析”，分析完成才会生成口味报告。</div>
      </div>
      <div class="modal-foot" style="justify-content:space-between"><button type="button" class="btn ghost" data-action="close-overlay">取消</button><button type="button" class="btn secondary" data-action="import-demo">${icon('sparkles')} 用示例文件演示</button></div>
    </div>
  </div>`;
}

function workModalHTML(m) {
  const d = m.draft;
  const doneBooks = state.books.filter(b => b.status === 'done');
  const tasteOpts = [{ id: 'global', label: '全局画像 · 我的口味' }].concat(doneBooks.map(b => ({ id: String(b.id), label: `《${b.title}》的口味` })));
  const words = [2000, 2500, 2800, 3200, 4000];
  return `<form id="modalForm" data-form="work" class="modal wide" role="dialog" aria-modal="true" aria-label="新建作品" autocomplete="off">
    <div class="modal-head"><div><h2 class="modal-title">新建作品</h2><p class="modal-sub">先定下名字、口味与写法，进入创作台后都可以随时调整。参考书和作品分开收录。</p></div><button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="field"><label class="f-label" for="wmTitle">作品名 <span class="opt">必填</span></label><input id="wmTitle" class="input" data-bind="modal.draft.title" value="${esc(d.title)}" placeholder="例如：雾港来信" maxlength="30"></div>
        <div class="field"><label class="f-label">每章字数</label><div class="seg accent" role="group" aria-label="每章字数" style="height:38px;padding:3px;display:flex">${words.map(n => `<button type="button" class="${Number(d.wordsPerChapter) === n ? 'active' : ''}" data-action="wm-words" data-value="${n}" style="flex:1;padding:0 4px">${n}</button>`).join('')}</div></div>
      </div>
      <div class="field"><label class="f-label" for="wmInsp">一句话灵感 <span class="opt">选填，之后可改</span></label><textarea id="wmInsp" class="input" rows="2" data-bind="modal.draft.inspiration" placeholder="例如：一封寄不到的信，让两个多年未见的人在雾港重逢。">${esc(d.inspiration)}</textarea></div>
      <div class="field">
        <label class="f-label">口味档案 <span class="opt">可多选 · 已选 ${d.tasteIds.length} 项</span></label>
        <div class="taste-pick">${tasteOpts.map(o => { const sel = d.tasteIds.includes(o.id) || d.tasteIds.includes(Number(o.id)); return `<button type="button" class="pick-chip ${sel ? 'selected' : ''}" data-action="wm-taste" data-id="${o.id}">${sel ? icon('check') : icon('plus')} ${esc(o.label)}</button>`; }).join('')}</div>
        <div class="modal-note">AI 写的时候会同时参考选中的口味档案；选「全局画像」会带上你在「我的口味」里的整体偏好。之后也可以修改。</div>
      </div>
      <div class="field"><label class="f-label">写作模式 <span class="opt">二选一，之后可在创作台切换</span></label>
        <div class="choice-grid">
          <button type="button" class="choice-card ${d.mode === 'original' ? 'selected' : ''}" data-action="wm-mode" data-value="original" aria-pressed="${d.mode === 'original'}"><span class="choice-title">原创参照</span><span class="choice-desc">借参考书的文风与情节描写方式，写一个全新的故事。</span></button>
          <button type="button" class="choice-card ${d.mode === 'fanfic' ? 'selected' : ''}" data-action="wm-mode" data-value="fanfic" aria-pressed="${d.mode === 'fanfic'}"><span class="choice-title">同人续写 · 改写</span><span class="choice-desc">沿用原书人物设定与世界观，续写或改写故事。</span></button>
        </div>
      </div>
      <div class="field"><label class="f-label">创作节奏 <span class="opt">二选一，之后可在创作台切换</span></label>
        <div class="choice-grid">
          <button type="button" class="choice-card ${d.rhythm === 'collab' ? 'selected' : ''}" data-action="wm-rhythm" data-value="collab" aria-pressed="${d.rhythm === 'collab'}"><span class="choice-title">人机协作</span><span class="choice-desc">AI 每一步先给方案，等你确认再往下写。</span></button>
          <button type="button" class="choice-card ${d.rhythm === 'auto' ? 'selected' : ''}" data-action="wm-rhythm" data-value="auto" aria-pressed="${d.rhythm === 'auto'}"><span class="choice-title">全自动连写</span><span class="choice-desc">按大纲连续写作，你只在关键处把关，可随时暂停。</span></button>
        </div>
      </div>
    </div>
    <div class="modal-foot"><button type="button" class="btn ghost" data-action="close-modal">取消</button><button type="submit" class="btn primary">${icon('arrow-right')} 开始创作</button></div>
  </form>`;
}

function personaPreviewInner(d) {
  const nm = String(d.name || '').trim() || '鱼';
  const ex = String(d.example || '').trim();
  return `<span class="tone-av">${esc(nm.slice(0, 1))}</span><div class="mini-bubble">${esc(ex || '（在这里输入示例语气，会即时预览成气泡）')}</div>`;
}
function personaModalHTML(m) {
  const d = m.draft; const editing = !!d.id;
  return `<form id="modalForm" data-form="persona" class="modal" role="dialog" aria-modal="true" aria-label="${editing ? '编辑人设' : '新增人设'}" autocomplete="off">
    <div class="modal-head"><div><h2 class="modal-title">${editing ? '编辑人设' : '新增人设'}</h2><p class="modal-sub">人设只影响 AI 的说话口吻，不会改变分析结果和写作内容。</p></div><button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="field"><label class="f-label" for="pmName">人设名 <span class="opt">必填</span></label><input id="pmName" class="input" data-bind="modal.draft.name" value="${esc(d.name)}" placeholder="例如：娇羞女仆大肥鱼" maxlength="20"></div>
      <div class="field"><label class="f-label" for="pmDesc">口吻描述</label><textarea id="pmDesc" class="input" rows="2" data-bind="modal.draft.desc" placeholder="用一两句话描述说话方式、称呼和习惯。">${esc(d.desc)}</textarea></div>
      <div class="field"><label class="f-label" for="pmExample">示例语气</label><textarea id="pmExample" class="input" rows="3" data-bind="modal.draft.example" data-preview="persona" placeholder="写一句最能代表这个口吻的话，会即时预览成气泡。">${esc(d.example)}</textarea></div>
      <div class="field"><label class="f-label">示例语气预览</label><div class="persona-preview" id="personaPreview">${personaPreviewInner(d)}</div></div>
    </div>
    <div class="modal-foot"><button type="button" class="btn ghost" data-action="close-modal">取消</button><button type="submit" class="btn primary">${icon('check')} 保存人设</button></div>
  </form>`;
}

function supplementModalHTML(m) {
  const book = state.books.find(b => b.id === m.bookId) || { title: '' };
  return `<form id="modalForm" data-form="supplement" class="modal" role="dialog" aria-modal="true" aria-label="补充说明" autocomplete="off">
    <div class="modal-head"><div><h2 class="modal-title">补充说明</h2><p class="modal-sub">《${esc(book.title)}》· 告诉 AI 分析这本书时要额外注意什么。</p></div><button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="field"><label class="f-label" for="noteInput">我的补充说明 <span class="opt">可留空</span></label><textarea id="noteInput" class="input" rows="5" data-bind="modal.draft" placeholder="例如：分析时请特别留意对白里的潜台词，不需要参考感情线。">${esc(m.draft || '')}</textarea></div>
      <div class="modal-note">补充说明的优先级高于「我的口味」全局画像；保存后，下次分析这本书时会优先参考它。</div>
    </div>
    <div class="modal-foot"><button type="button" class="btn ghost" data-action="close-modal">取消</button><button type="submit" class="btn primary">${icon('check')} 保存补充</button></div>
  </form>`;
}

function drawerHTML(charId) {
  const c = CAST_LIBRARY[charId];
  if (!c) return '';
  const busy = state.ui.genBusy === charId;
  const portrait = c.customImage
    ? `<img src="${c.customImage}" alt="${esc(c.name)} 的本地形象图">`
    : c.generated
      ? avatarSvg(charId, 138)
      : `<div class="portrait-empty">${icon('image')}<span>还没有形象图<br>可以生成一张，或上传本地图片</span></div>`;
  const caption = c.customImage ? `本地图片 · ${esc(c.customImageName || '')}` : c.generated ? 'AI 形象图 · 演示' : '形象图待生成';
  return `<div class="overlay drawer-overlay" data-action="overlay-click">
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="${esc(c.name)} 人物详情">
      <div class="drawer-head">
        <div class="row top gap-12">
          ${avatarSvg(charId, 56)}
          <div class="col">
            <div class="row wrap gap-6"><h3 style="font-size:18px;font-weight:700;line-height:1.3">${esc(c.name)}</h3><span class="tag accent">${esc(c.role)}</span></div>
            <div class="row wrap gap-6" style="margin-top:6px">${c.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
          </div>
        </div>
        <button type="button" class="icon-btn" data-action="close-overlay" aria-label="关闭人物详情">${icon('x')}</button>
      </div>
      <div class="drawer-body">
        <section class="drawer-section"><h4>人物小传</h4><p>${esc(c.desc)}</p></section>
        <section class="drawer-section"><h4>出场情节</h4><ul class="scene-list">${c.scenes.map(s => `<li>${esc(s)}</li>`).join('')}</ul></section>
        <section class="drawer-section">
          <h4>形象图</h4>
          <div class="portrait-box ${c.customImage ? '' : (c.generated ? 'generated' : '')}">
            ${portrait}
            <span class="portrait-caption">${caption}</span>
          </div>
          <div class="portrait-actions">
            <button type="button" class="btn soft sm" data-action="gen-portrait" data-id="${esc(charId)}" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner" style="width:14px;height:14px;border-width:2px"></span> 正在生成…' : `${icon('sparkles')} ${c.generated ? '重新生成形象图' : '生成形象图'}`}</button>
            <label class="btn secondary sm" style="cursor:pointer">${icon('upload')} 上传本地图片<input type="file" accept="image/*" hidden data-change="char-upload" data-id="${esc(charId)}"></label>
          </div>
          <div class="set-hint" style="margin-top:7px;padding-top:0">演示：生成与上传都只在本机模拟，不会发起网络请求；上传的图片只会显示在当前浏览器里。</div>
        </section>
        <section class="drawer-section"><div class="drawer-meta"><div class="row top"><span class="tag accent" style="flex:none">隐藏设定</span><span class="small muted" style="line-height:1.65">${esc(c.secret)}</span></div></div></section>
      </div>
    </aside>
  </div>`;
}


/* ============================================================
   DeepFin 交互原型 · 行为层（全部为本地 mock）
   ============================================================ */

/* ---------------- 轻提示 ---------------- */
function toast(msg, kind = 'info') {
  const root = document.getElementById('toastRoot');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast';
  const ic = kind === 'ok' ? 'check' : kind === 'warn' ? 'info' : 'sparkles';
  el.innerHTML = `${icon(ic)}<span>${esc(msg)}</span>`;
  root.appendChild(el);
  while (root.children.length > 3) root.firstElementChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, 2600);
}

/* ---------------- 视图渲染 ---------------- */
function scrollChat() {
  const el = document.getElementById('chatScroll');
  if (el) el.scrollTop = el.scrollHeight;
}
function renderView() {
  const view = document.getElementById('view');
  const main = document.getElementById('main');
  if (!view) return;
  const isDesk = state.route.indexOf('/work/') === 0;
  if (main) main.classList.toggle('desk-mode', isDesk);
  if (isDesk) {
    const work = currentWork();
    if (!work) { view.innerHTML = notFoundHTML('作品'); return; }
    ensureAuto(work);
    view.innerHTML = deskHTML(work);
    scrollChat();
    if (state.auto && state.auto.workId === work.id && state.auto.active && !state.auto.paused && !state.auto.done && !state.auto.timer) startAutoTimer();
    return;
  }
  if (state.route === '/library') view.innerHTML = libraryHTML();
  else if (state.route.indexOf('/book/') === 0) {
    const book = currentBook();
    view.innerHTML = book ? reportHTML(book) : notFoundHTML('参考书');
  } else if (state.route === '/taste') view.innerHTML = tasteHTML();
  else if (state.route === '/works') view.innerHTML = worksHTML();
  else if (state.route === '/settings') view.innerHTML = settingsHTML();
  else view.innerHTML = libraryHTML();
}
function renderAllKeepScroll() {
  renderSidebar();
  renderViewKeepScroll();
}

/* ---------------- 口味分析（本地模拟） ---------------- */
function makeImportReport(book) {
  const title = book.title;
  return {
    portrait: `你被《${title}》里克制的叙事和细水长流的人物关系打动，喜欢在平常日子里看见命运的分量。`,
    keywords: ['克制', '生活流', '人物关系', '成长'],
    dims: [
      { key: 'style', title: '文风', icon: 'pen', desc: '平实细腻，句子像生活本身一样自然。', tags: ['平实', '细腻', '生活流'], points: ['少用修辞，靠具体的动作和物件落地情绪。', '对白有生活气，不喊口号。'] },
      { key: 'structure', title: '结构', icon: 'list', desc: '时间跨度长，前后呼应，不急着给答案。', tags: ['时间跨度', '前后呼应', '慢热'], points: ['用季节和地点变化标记人物成长。', '前面埋下的小物件，会在后半程回来。'] },
      { key: 'content', title: '内容', icon: 'sparkles', desc: '普通人的选择与关系，胜过戏剧化的冲突。', tags: ['成长', '关系', '群像'], points: ['喜欢看普通人如何做选择，而不是看爽点。', '配角各有各的难处，不脸谱化。'] },
      { key: 'taboo', title: '雷点', icon: 'shield', desc: '不喜欢悬浮和说教。', tags: ['忌狗血', '忌说教', '忌悬浮'], points: ['不要为了冲突强行制造误会。', '不要在结尾总结人生道理。'] }
    ],
    quotes: [
      { text: '「故事真正开始的地方，往往只是一个寻常的清晨。」', src: `《${title}》· 第 1 章` },
      { text: '「有些答案要等到很久以后，才听得懂当时的问题。」', src: `《${title}》· 第 2 章` }
    ]
  };
}
function attachReport(book) {
  if (book.report) { book.summary = book.report.portrait; return; }
  if (book.id === 4 && REPORTS[4]) book.report = clone(REPORTS[4]);
  else book.report = makeImportReport(book);
  book.summary = book.report.portrait;
  if (!book.sampled) book.sampled = book.id === 4 ? 12 : 6;
}
function analysisProgressStep(p) { return analysisStage(p).step; }
function updateAnalysisDom() {
  const a = state.analysis;
  if (!a) return;
  const p = Math.round(a.progress);
  const st = analysisStage(p);
  const fill = document.getElementById('anFill'); if (fill) fill.style.width = p + '%';
  const pct = document.getElementById('anPct'); if (pct) pct.textContent = p + '%';
  const stage = document.getElementById('anStage'); if (stage) stage.textContent = st.stage;
  const sub = document.getElementById('anSub'); if (sub) sub.textContent = st.sub;
  $$('.an-step').forEach(el => {
    const i = Number(el.dataset.step);
    el.classList.toggle('done', i < st.step || p >= 100);
    el.classList.toggle('active', i === st.step && p < 100);
  });
}
function startAnalysis(bookId) {
  const book = state.books.find(b => b.id === Number(bookId));
  if (!book) return;
  if (state.analysis) { toast('正在分析中，请稍等片刻'); return; }
  state.analysis = { bookId: book.id, progress: 0, timer: null };
  renderView();
  const main = document.getElementById('main');
  if (main && !main.classList.contains('desk-mode')) main.scrollTop = 0;
  updateAnalysisDom();
  state.analysis.timer = setInterval(() => {
    const a = state.analysis;
    if (!a) return;
    a.progress = Math.min(100, a.progress + 1.7 + Math.random() * 2.2);
    updateAnalysisDom();
    if (a.progress >= 100) finishAnalysis();
  }, 120);
  toast(`开始分析《${book.title}》…`, 'info');
}
function finishAnalysis() {
  const a = state.analysis;
  if (!a) return;
  clearInterval(a.timer);
  const bookId = a.bookId;
  state.analysis = null;
  const book = state.books.find(b => b.id === bookId);
  if (!book) return;
  attachReport(book);
  book.status = 'done';
  book.lastAnalyzed = '刚刚';
  book.analysisCount = (book.analysisCount || 0) + 1;
  if (!book.sampled) book.sampled = book.id === 4 ? 12 : 6;
  if (state.route === '/book/' + book.id) {
    renderSidebar();
    renderView();
    toast(`《${book.title}》分析完成，口味报告已更新`, 'ok');
  }
}

/* ---------------- 口味报告：补充说明 / 章节展开 / 复制 ---------------- */
function openNoteModal(bookId) {
  const book = state.books.find(b => b.id === Number(bookId));
  if (!book) return;
  state.modal = { type: 'supplement', bookId: book.id, draft: book.note || '' };
  renderOverlay();
  setTimeout(() => { const el = document.getElementById('noteInput'); if (el) el.focus(); }, 60);
}
function saveNote() {
  if (!state.modal || state.modal.type !== 'supplement') return;
  const book = state.books.find(b => b.id === state.modal.bookId);
  if (!book) return;
  const val = String(state.modal.draft || '').trim();
  book.note = val;
  book.noteUpdated = val ? '刚刚' : '';
  state.modal = null;
  renderOverlay();
  renderViewKeepScroll();
  toast(val ? '补充说明已保存，下次分析会优先参考' : '补充说明已清空', 'ok');
}
function toggleChapter(key) {
  const open = !state.ui.openChapters[key];
  state.ui.openChapters[key] = open;
  const btn = document.querySelector(`[data-action="toggle-chapter"][data-key="${key}"]`);
  if (btn) btn.setAttribute('aria-expanded', String(open));
  const txt = document.querySelector(`[data-ch-text="${key}"]`);
  if (txt) txt.hidden = !open;
  const tag = document.querySelector(`[data-ch-tag="${key}"]`);
  if (tag) tag.textContent = open ? '收起' : '试读';
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.focus(); ta.select();
  try { document.execCommand('copy'); } catch (e) {}
  ta.remove();
}
function copyText(text) {
  const done = () => toast('已复制到剪贴板', 'ok');
  try {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done).catch(() => { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  } catch (e) { fallbackCopy(text); done(); }
}

/* ---------------- 我的口味 ---------------- */
function saveTasteNote() {
  const val = String(state.tasteNoteDraft != null ? state.tasteNoteDraft : '').trim();
  state.tasteNote = val;
  state.tasteNoteDraft = val;
  state.tasteSavedAt = val ? '刚刚' : '';
  renderViewKeepScroll();
  toast(val ? '已保存你的补充，之后分析新书会优先参考' : '已清空补充说明', 'ok');
}
function clearTasteNote() {
  state.tasteNote = ''; state.tasteNoteDraft = ''; state.tasteSavedAt = '';
  renderViewKeepScroll();
  toast('已清空补充说明');
}
function refreshTaste(btn) {
  if (state.ui.tasteBusy) return;
  state.ui.tasteBusy = true;
  if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spinner" style="width:14px;height:14px;border-width:2px"></span> 归纳中…`; }
  setTimeout(() => {
    state.ui.tasteBusy = false;
    state.tasteRefreshedAt = '刚刚';
    if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = `${icon('refresh')} 重新归纳`; }
    const el = document.getElementById('tasteRefreshedAt'); if (el) el.textContent = '刚刚';
    const n = state.books.filter(b => b.status === 'done').length;
    toast(`已根据 ${n} 本已分析的参考书更新全局画像（演示）`, 'ok');
  }, 1000);
}

/* ---------------- 参考书导入（本地模拟） ---------------- */
function openImportModal() {
  state.modal = { type: 'import', file: null, parsing: false };
  renderOverlay();
}
function wireDropzone() {
  const dz = document.getElementById('dropzone');
  if (!dz) return;
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'dragend'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', e => {
    e.preventDefault(); dz.classList.remove('drag');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) startImport(f.name); else toast('没有识别到文件，请再试一次', 'warn');
  });
}
function titleFromFile(name) {
  let s = String(name || '').replace(/^.*[\\\/]/, '').replace(/\.[^.]+$/, '').trim();
  if (!s) s = '未命名参考书';
  return s.slice(0, 24);
}
function makeImportedBook(title) {
  const id = state.books.reduce((m, b) => Math.max(m, b.id), 0) + 1;
  const covers = [2, 5, 6, 7, 4, 1];
  const cover = covers[state.books.length % covers.length];
  return {
    id, title, author: '待识别', words: '待统计', chapters: 0, genre: '导入文件', tags: ['待分析'],
    status: 'pending', lastAnalyzed: null, sampled: 0, cover, summary: '', note: '', noteUpdated: '', analysisCount: 0, report: null,
    chapterPreviews: [
      { title: '第一章', text: `《${title}》的开篇从一个寻常的清晨写起，人物尚不知道，命运已经悄悄改了方向。` },
      { title: '第二章', text: '第二章里，一个看似无关的细节再次出现，把故事推向下一段选择。' }
    ]
  };
}
function startImport(name) {
  if (!state.modal || state.modal.type !== 'import') return;
  state.modal.file = name;
  state.modal.parsing = true;
  state._importToken = (state._importToken || 0) + 1;
  const token = state._importToken;
  renderOverlay(false);
  setTimeout(() => {
    if (!state.modal || state.modal.type !== 'import' || state._importToken !== token || !state.modal.parsing) return;
    finishImport(name);
  }, 900);
}
function finishImport(name) {
  const title = titleFromFile(name);
  const nb = makeImportedBook(title);
  state.books.push(nb);
  state.modal = null;
  state._importToken = (state._importToken || 0) + 1;
  renderOverlay();
  state.libraryFilter = 'all';
  if (state.route === '/library') { renderAllKeepScroll(); const main = document.getElementById('main'); if (main) main.scrollTop = 0; }
  else { navigate('/library'); }
  toast(`已导入《${title}》，共 2 章示例内容，可点击「开始分析」`, 'ok');
}

/* ---------------- 新建作品 / 口味档案 / 进入创作 ---------------- */
function openWorkModal(opts = {}) {
  const pre = opts.prefill || {};
  state.modal = {
    type: 'work',
    draft: {
      title: pre.title || '', inspiration: pre.inspiration || '',
      tasteIds: pre.tasteIds && pre.tasteIds.length ? pre.tasteIds.slice() : ['global'],
      mode: pre.mode || 'original', rhythm: pre.rhythm || 'collab', wordsPerChapter: pre.wordsPerChapter || 2800
    }
  };
  renderOverlay();
  setTimeout(() => { const el = document.getElementById('wmTitle'); if (el) el.focus(); }, 60);
}
function toggleWorkTaste(id) {
  if (!state.modal || state.modal.type !== 'work') return;
  const d = state.modal.draft;
  const key = String(id);
  const at = d.tasteIds.findIndex(x => String(x) === key);
  if (at >= 0) d.tasteIds.splice(at, 1); else d.tasteIds.push(key);
  renderOverlay(false);
}
function setWorkDraft(field, value) {
  if (!state.modal || state.modal.type !== 'work') return;
  state.modal.draft[field] = value;
  renderOverlay(false);
}
function saveNewWork() {
  if (!state.modal || state.modal.type !== 'work') return;
  const d = state.modal.draft;
  const title = String(d.title || '').trim();
  if (!title) {
    toast('先给作品起个名字吧', 'warn');
    const el = document.getElementById('wmTitle'); if (el) el.focus();
    return;
  }
  const id = state.works.reduce((m, w) => Math.max(m, w.id), 0) + 1;
  const covers = [5, 6, 7, 2, 3, 4];
  const tasteIds = d.tasteIds.map(x => String(x) === 'global' ? 'global' : Number(x));
  const work = {
    id, title,
    inspiration: String(d.inspiration || '').trim(),
    mode: d.mode === 'fanfic' ? 'fanfic' : 'original',
    rhythm: d.rhythm === 'auto' ? 'auto' : 'collab',
    wordsPerChapter: Number(d.wordsPerChapter) || 2800,
    chaptersDone: 0, chaptersTotal: 8, updated: '刚刚',
    cover: covers[state.works.length % covers.length],
    tasteIds, cast: [], outline: [], bible: null, fanbookId: null,
    chat: [{ role: 'ai', text: `《${title}》已经建好啦。先告诉我你想写一个怎样的开场？也可以点下面的快捷指令，让我先写一版草稿。` }]
  };
  if (work.mode === 'fanfic') { const fb = tasteIds.find(x => typeof x === 'number'); work.fanbookId = fb || null; }
  state.works.push(work);
  state.modal = null;
  renderOverlay();
  navigate('/work/' + id);
  toast(`已创建《${title}》，开始创作吧`, 'ok');
}
function seedWork(work) {
  if (!work) return;
  work.cast = ['linwan', 'zhouxubai', 'guchaosheng'].slice();
  work.outline = [
    { volume: '第一卷 启程', chapters: [
      { no: 1, title: '开场', summary: '用一个具体的场景介绍主角与处境。', status: 'todo' },
      { no: 2, title: '相遇', summary: '第二个关键人物登场，抛出一个问题。', status: 'todo' }
    ] },
    { volume: '第二卷 回声', chapters: [
      { no: 3, title: '转折', summary: '原有信息被推翻，主角不得不做出选择。', status: 'todo' },
      { no: 4, title: '回声', summary: '前面的伏笔回响，给这一卷一个收束。', status: 'todo' }
    ] }
  ];
  work.bible = clone(WORK1_BIBLE);
  renderView();
  scrollChat();
  toast('已生成示例人物、大纲与故事圣经（演示）', 'ok');
}

/* ---------------- 聊天 / 快捷指令 / 模式切换 ---------------- */
function switchWorkMode(value) {
  const work = currentWork();
  if (!work || work.mode === value) return;
  work.mode = value === 'fanfic' ? 'fanfic' : 'original';
  if (work.mode === 'fanfic' && !work.fanbookId) {
    const fromTaste = (work.tasteIds || []).find(x => typeof x === 'number');
    const fb = state.books.find(b => b.id === fromTaste) || state.books.find(b => b.status === 'done') || state.books[0];
    work.fanbookId = fb ? fb.id : null;
  }
  renderView();
  scrollChat();
  toast(work.mode === 'fanfic' ? '已切到同人续写·改写：沿用原书人物设定与世界观，续写或改写故事' : '已切到原创参照：借参考书的文风与情节描写方式，写一个全新的故事', 'info');
}
function nextTodo(work) {
  if (!work.outline) return null;
  for (const vol of work.outline) {
    for (const c of vol.chapters) {
      if (c.status === 'todo') return { no: c.no, title: c.title, chapter: c };
    }
  }
  return null;
}
function nextChapterNo(work) {
  let max = 0;
  (work.outline || []).forEach(v => v.chapters.forEach(c => { if (c.no > max) max = c.no; }));
  return max + 1;
}
function autoTarget(work) {
  const t = nextTodo(work);
  return t || { no: nextChapterNo(work), title: '新的一章', chapter: null };
}
function ensureAuto(work) {
  if (work.rhythm !== 'auto') { if (state.auto && state.auto.workId === work.id) state.auto = null; return; }
  if (!state.auto || state.auto.workId !== work.id) {
    state.auto = { workId: work.id, active: false, paused: true, done: false, progress: 34, target: autoTarget(work), timer: null };
  } else if (!state.auto.target) {
    state.auto.target = autoTarget(work);
  }
}
function startAutoTimer() {
  const a = state.auto;
  if (!a || a.done || a.paused || a.timer) return;
  a.active = true;
  a.timer = setInterval(() => {
    const cur = state.auto;
    if (!cur || !cur.active || cur.paused || cur.done) return;
    cur.progress = Math.min(100, cur.progress + 1.8);
    updateAutoDom();
    if (cur.progress >= 100) finishAuto();
  }, 300);
}
function updateAutoDom() {
  const a = state.auto;
  if (!a) return;
  const bar = document.getElementById('autoBar');
  if (!bar) return;
  const target = a.target || { no: 1, title: '新的一章' };
  const pct = Math.round(a.progress || 0);
  const done = !!a.done;
  const paused = !!a.paused && !done;
  bar.classList.toggle('paused', paused);
  bar.classList.toggle('done', done);
  const ic = document.getElementById('autoIc'); if (ic) ic.innerHTML = icon(done ? 'check' : paused ? 'play' : 'pause');
  const title = document.getElementById('autoTitle');
  if (title) title.textContent = done ? `全自动连写已完成 · 第 ${target.no} 章 ${target.title} 已写入草稿` : paused ? `已暂停 · 第 ${target.no} 章 ${target.title}` : `全自动连写中 · 第 ${target.no} 章 ${target.title}`;
  const sub = document.getElementById('autoSub');
  if (sub) sub.textContent = done ? '进度 100% · 可点「再演示一次」重新观看，或切回人机协作继续打磨' : paused ? `进度 ${pct}% · 点击「继续连写」接着写` : `进度 ${pct}% · 完成后自动写入草稿`;
  const pctEl = document.getElementById('autoPct'); if (pctEl) pctEl.textContent = pct + '%';
  const fill = document.getElementById('autoFill'); if (fill) fill.style.width = pct + '%';
  const btn = document.getElementById('autoBtn');
  if (btn) btn.innerHTML = done ? `${icon('refresh')} 再演示一次` : paused ? `${icon('play')} 继续连写` : `${icon('pause')} 暂停`;
}
function finishAuto() {
  const a = state.auto;
  if (!a) return;
  if (a.timer) { clearInterval(a.timer); a.timer = null; }
  a.active = false; a.paused = false; a.progress = 100; a.done = true;
  const work = state.works.find(w => w.id === a.workId);
  let displayTitle = '新的一章';
  if (work) {
    const target = a.target || autoTarget(work);
    displayTitle = `第 ${target.no} 章 ${target.title}`;
    const isFantasy = work.id === 2 || (work.cast || []).includes('aidelian');
    const excerpt = isFantasy
      ? '北境的雪落在王城的钟楼上。瑟琳娜拆开信，只看了一眼落款，就把火漆按灭在烛台里。'
      : '潮水退去以后，那枚磁带还留在石阶上。林晚把它捡起来，听见里面传来第二个人敲击桌面的声音。';
    work.chat.push({
      role: 'ai',
      text: `全自动连写完成：我按大纲写完并校对了这一章，已经把草稿写入「${displayTitle}」。你可以点开右侧大纲查看进度，或切回人机协作继续打磨。`,
      draft: { title: `新章节草稿 · ${displayTitle}`, excerpt, words: Math.max(1200, (work.wordsPerChapter || 2800) - 140) }
    });
    if (target.chapter) target.chapter.status = 'done';
    work.chaptersDone = Math.min(work.chaptersTotal || 12, (work.chaptersDone || 0) + 1);
    work.updated = '刚刚';
  }
  if (state.route === '/work/' + a.workId) {
    renderView(); scrollChat();
    toast(`全自动连写完成：${displayTitle} 已写入草稿`, 'ok');
  } else {
    toast('全自动连写完成（演示）', 'ok');
  }
}
function autoMain() {
  const a = state.auto;
  const work = currentWork();
  if (!a || !work) return;
  if (a.done) {
    a.done = false; a.paused = false; a.active = true; a.progress = 6; a.target = autoTarget(work);
    renderView(); scrollChat();
    toast('开始新一轮全自动连写演示');
    return;
  }
  if (a.paused) {
    a.paused = false; a.active = true;
    updateAutoDom(); startAutoTimer();
    toast('继续全自动连写');
  } else {
    a.paused = true;
    updateAutoDom();
    toast('已暂停全自动连写，可以随时继续');
  }
}
function switchRhythm(value) {
  const work = currentWork();
  if (!work) return;
  const next = value === 'auto' ? 'auto' : 'collab';
  if (work.rhythm === next) {
    if (next === 'auto' && state.auto && state.auto.done) toast('全自动连写已完成，可点「再演示一次」');
    return;
  }
  if (state.auto && state.auto.timer) { clearInterval(state.auto.timer); state.auto.timer = null; }
  work.rhythm = next;
  if (next === 'auto') {
    state.auto = { workId: work.id, active: true, paused: false, done: false, progress: 6, target: autoTarget(work), timer: null };
    renderView(); scrollChat();
    toast('已切到全自动连写：按大纲连续写作，可随时暂停（已开始演示）');
  } else {
    state.auto = null;
    renderView(); scrollChat();
    toast('已切回人机协作：每一步先给方案，等你确认再写');
  }
}

function buildReply(work, text) {
  const isFantasy = work.id === 2 || (work.cast || []).includes('aidelian');
  const target = nextTodo(work);
  const no = target ? target.no : nextChapterNo(work);
  const title = target ? target.title : '新的一章';
  if (/大纲|下一章|继续写|接着写/.test(text)) {
    const draft = isFantasy
      ? { title: `新章节草稿 · 第 ${no} 章 ${title}`, excerpt: '北境的信使在黎明前抵达。信封上没有任何纹章，只有一枚被火燎过的指印。', words: 560 }
      : { title: `新章节草稿 · 第 ${no} 章 ${title}`, excerpt: '雨停以后，码头空得像一张没写完的信纸。林晚在灯塔下的石阶上，捡到一枚还在发烫的磁带。', words: 520 };
    return { text: `我按大纲把第 ${no} 章《${title}》拆成了三拍：先给一个安静的场面，再放一个不对劲的细节，最后把钩子留在章末。先写第一拍，你看看节奏。`, draft };
  }
  if (/克制|含蓄|别解释|留白/.test(text)) {
    const draft = isFantasy
      ? { title: '修订稿 · 第 6 章 加冕之后', excerpt: '瑟琳娜把徽章递出去，又在半空停了一瞬。「殿下，」她说，「您确定要现在看吗？」', words: 610 }
      : { title: '修订稿 · 第二章 旧灯塔', excerpt: '他把伞往她那边偏了偏，自己半边肩膀湿透了，也没说。', words: 180 };
    return { text: '收到。我把解释删掉了，换成一个动作：他把伞往她那边偏了偏，自己半边肩膀湿透，也没有开口。情绪留在动作里，不点破。', draft };
  }
  if (/反转|意外|转折/.test(text)) {
    const draft = isFantasy
      ? { title: '新章节草稿 · 第 7 章 北境来信', excerpt: '信末的落款不是北境公爵，而是三年前本该死在加冕礼上的那个人。', words: 480 }
      : { title: '新章节草稿 · 第四章 回声', excerpt: '磁带转到最后，多出了一个不属于任何人的声音——它在念林晚的名字。', words: 480 };
    return { text: '好，我在章末放一个小反转：最可信的人其实早就知道真相。把它写成一个动作，不解释，让读者自己回头翻前文。', draft };
  }
  if (/第一人称|视角/.test(text)) {
    const draft = isFantasy
      ? { title: '改写稿 · 第 6 章 加冕之后', excerpt: '我站在书房门外，听见新王把王冠轻轻放在桌上。那一刻我忽然明白，他从未想要那把椅子。', words: 420 }
      : { title: '改写稿 · 第三章 无名信', excerpt: '我站在邮局后门的雨里，把信按在胸口。信很薄，却像压着一整座雾港。', words: 420 };
    return { text: '已把这一段改成第一人称：保留原来的冷色叙述，只把视角收进「我」的感知里。你看这个距离感合不合适？', draft };
  }
  if (/扩写|长一点|800|细节/.test(text)) {
    const draft = isFantasy
      ? { title: '扩写稿 · 第 6 章 加冕之后', excerpt: '宫殿的钟敲过三遍，走廊尽头的窗还亮着。瑟琳娜数着自己的脚步，把每一步都踩得听不见回声。', words: 840 }
      : { title: '扩写稿 · 第三章 无名信', excerpt: '雨把码头洗成一块暗青色的玉。远处的灯塔每十二秒扫过一次，把雨丝照成一根一根落下。', words: 840 };
    return { text: '我把这一段的动作和场景细节展开到约 840 字：保留原句的骨架，只补了两处感官细节和环境声。', draft };
  }
  const clean = String(text).replace(/\s+/g, ' ').slice(0, 28);
  const excerpt = isFantasy
    ? '王冠上的灰烬还没冷透，宫殿的钟已经敲过三遍。瑟琳娜把那枚旧徽章压在掌心，直到它硌出红痕。'
    : '雨把码头洗成一块暗青色的玉。林晚把信按在胸口，听见迟来的船笛穿过雾。';
  return { text: `明白了，我把你的要求记进了这一章：「${clean}」。先给出一版约 480 字的草稿，你可以在右侧大纲里查看进度。`, draft: { title: `新章节草稿 · 第 ${no} 章`, excerpt, words: 480 } };
}
function sendMessage(raw, opts = {}) {
  const work = currentWork();
  if (!work) return;
  const text = String(raw || '').trim();
  if (!text) return;
  if (state.writing) { toast('AI 正在书写中，稍等一下'); return; }
  work.chat.push({ role: 'user', text });
  work.updated = '刚刚';
  state.writing = { workId: work.id, timer: null };
  renderView();
  scrollChat();
  if (opts.fromComposer) { const inp = document.getElementById('chatInput'); if (inp) inp.focus({ preventScroll: true }); }
  state.writing.timer = setTimeout(() => {
    const target = state.works.find(w => w.id === work.id);
    state.writing = null;
    if (!target) return;
    const reply = buildReply(target, text);
    target.chat.push({ role: 'ai', text: reply.text, draft: reply.draft });
    target.updated = '刚刚';
    if (state.route === '/work/' + target.id) {
      renderView(); scrollChat();
      if (opts.fromComposer) { const inp = document.getElementById('chatInput'); if (inp && !inp.disabled) inp.focus({ preventScroll: true }); }
      if (reply.draft) toast('草稿已写入：' + reply.draft.title, 'ok');
    }
  }, 950);
}

/* ---------------- 人物图鉴：抽屉 / 形象图 ---------------- */
function genPortrait(charId) {
  const c = CAST_LIBRARY[charId];
  if (!c) return;
  if (state.ui.genBusy) { toast('正在生成中，请稍等…'); return; }
  state.ui.genBusy = charId;
  if (state.ui.drawerChar === charId) renderOverlay(false);
  setTimeout(() => {
    state.ui.genBusy = null;
    c.generated = true;
    if (state.ui.drawerChar === charId) renderOverlay(false);
    toast(`已为「${c.name}」生成形象图（演示）`, 'ok');
  }, 1000);
}
function handleCharUpload(charId, file) {
  const c = CAST_LIBRARY[charId];
  if (!c || !file) return;
  if (file.type && file.type.indexOf('image/') === 0) {
    const reader = new FileReader();
    reader.onload = () => {
      c.customImage = reader.result;
      c.customImageName = file.name;
      c.generated = false;
      if (state.ui.drawerChar === charId) renderOverlay(false);
      toast(`已载入本地图片「${file.name}」（仅保存在本机，演示）`, 'ok');
    };
    reader.onerror = () => toast('图片读取失败，请换一张试试', 'warn');
    reader.readAsDataURL(file);
  } else {
    c.customImage = null;
    c.customImageName = file.name;
    if (state.ui.drawerChar === charId) renderOverlay(false);
    toast(`已选择文件「${file.name}」（演示：仅记录文件名）`);
  }
}

/* ---------------- 人设 / 口吻 / 模型 API（本地模拟） ---------------- */
function openPersonaModal(id) {
  const p = id ? state.personas.find(x => x.id === id) : null;
  if (p && p.builtin) { toast('内置人设不可编辑，可以新增一个自己的人设', 'warn'); return; }
  state.modal = { type: 'persona', draft: p ? { id: p.id, name: p.name, desc: p.desc, example: p.example } : { id: null, name: '', desc: '', example: '' } };
  renderOverlay();
  setTimeout(() => { const el = document.getElementById('pmName'); if (el) el.focus(); }, 60);
}
function updatePersonaPreview() {
  if (!state.modal || state.modal.type !== 'persona') return;
  const box = document.getElementById('personaPreview');
  if (box) box.innerHTML = personaPreviewInner(state.modal.draft);
}
function savePersona() {
  if (!state.modal || state.modal.type !== 'persona') return;
  const d = state.modal.draft;
  const name = String(d.name || '').trim();
  if (!name) { toast('先给人设起个名字吧', 'warn'); const el = document.getElementById('pmName'); if (el) el.focus(); return; }
  const desc = String(d.desc || '').trim();
  const example = String(d.example || '').trim();
  if (d.id) {
    const p = state.personas.find(x => x.id === d.id);
    if (p) { p.name = name; p.desc = desc; p.example = example; }
    toast(`已更新人设「${name}」`, 'ok');
  } else {
    state.personas.push({ id: 'p' + Date.now(), name, desc, example, builtin: false });
    toast(`已新增人设「${name}」`, 'ok');
  }
  state.modal = null;
  renderOverlay();
  renderViewKeepScroll();
}
function deletePersona(id) {
  const p = state.personas.find(x => x.id === id);
  if (!p) return;
  if (p.builtin) { toast('内置人设不可删除', 'warn'); return; }
  state.personas = state.personas.filter(x => x.id !== id);
  ['report', 'chat'].forEach(k => { if (state.settings.tones[k].personaId === id) state.settings.tones[k].personaId = 'default'; });
  renderViewKeepScroll();
  toast(`已删除人设「${p.name}」，相关口吻已回到默认编辑`, 'ok');
}
function syncToneUI(key) {
  const row = document.getElementById('tone-' + key);
  if (!row) return;
  const t = state.settings.tones[key];
  const sw = row.querySelector('.switch');
  if (sw) { sw.classList.toggle('on', t.enabled); sw.setAttribute('aria-checked', String(t.enabled)); }
  const sel = row.querySelector('select');
  if (sel) { sel.disabled = !t.enabled; sel.value = t.personaId; if (!sel.value) sel.selectedIndex = 0; }
  const prev = row.querySelector('.tone-preview');
  if (prev) prev.innerHTML = tonePreviewHTML(key);
}
function toggleTone(key) {
  const t = state.settings.tones[key];
  if (!t) return;
  t.enabled = !t.enabled;
  if (t.enabled && !state.personas.some(p => p.id === t.personaId)) t.personaId = (state.personas[0] && state.personas[0].id) || 'default';
  syncToneUI(key);
  const p = state.personas.find(x => x.id === t.personaId);
  const label = key === 'report' ? '口味分析报告口吻' : '创作对话口吻';
  toast(t.enabled ? `${label}已开启${p ? ' · ' + p.name : ''}` : `${label}已关闭，使用默认编辑口吻`, t.enabled ? 'ok' : 'info');
}
function onTonePersonaChange(key, value) {
  const t = state.settings.tones[key];
  if (!t) return;
  t.personaId = value;
  if (!state.personas.some(p => p.id === value)) t.personaId = (state.personas[0] && state.personas[0].id) || 'default';
  syncToneUI(key);
  const p = state.personas.find(x => x.id === t.personaId);
  toast(`${key === 'report' ? '口味分析报告' : '创作对话'}口吻已切换为「${p ? p.name : '默认编辑'}」`);
}
function updateApiStatusUI(group) {
  const el = document.getElementById('apiStatus-' + group);
  if (el) el.innerHTML = apiStatusHTML(state.settings.api[group]);
}
function onApiProvider(group, value) {
  const a = state.settings.api[group];
  if (!a) return;
  a.preset = value;
  a.status = 'idle'; a.latency = null; a.models = [];
  if (value !== 'custom') {
    const p = API_PRESETS[group][value];
    if (p) { a.base = p.base; a.model = p.model; }
  } else { a.base = ''; a.model = ''; }
  const b = document.getElementById('apiBase-' + group); if (b) b.value = a.base;
  const m = document.getElementById('apiModel-' + group); if (m) m.value = a.model;
  updateApiStatusUI(group);
  const ml = document.getElementById('apiModels-' + group); if (ml) ml.innerHTML = '';
  toast(value === 'custom' ? '已切换为自定义接口，请填写 Base URL 与模型' : `已应用预设：${API_PRESETS[group][value].name}`);
}
function testApi(group) {
  const a = state.settings.api[group];
  if (!a || a.status === 'busy') return;
  a.status = 'busy';
  updateApiStatusUI(group);
  const btn = document.querySelector(`[data-action="test-api"][data-group="${group}"]`);
  if (btn) { btn.disabled = true; btn.innerHTML = `${icon('refresh')} 测试中…`; }
  setTimeout(() => {
    const cur = state.settings.api[group];
    cur.status = 'ok';
    cur.latency = 150 + Math.floor(Math.random() * 120);
    updateApiStatusUI(group);
    if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = `${icon('zap')} 测试连接`; }
    toast(`${group === 'text' ? '文本' : '画图'}模型连接成功（演示）· 延迟 ${cur.latency} ms`, 'ok');
  }, 850);
}
function fetchModels(group) {
  const a = state.settings.api[group];
  if (!a) return;
  const btn = document.querySelector(`[data-action="fetch-models"][data-group="${group}"]`);
  if (btn && btn.disabled) return;
  const old = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spinner" style="width:13px;height:13px;border-width:2px"></span> 拉取中…`; }
  setTimeout(() => {
    const cur = state.settings.api[group];
    const preset = API_PRESETS[group][cur.preset];
    cur.models = preset ? preset.models.slice() : (cur.model ? [cur.model, 'custom-alternate-1', 'custom-alternate-2'] : ['model-a', 'model-b', 'model-c']);
    if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = old; }
    const box = document.getElementById('apiModels-' + group);
    if (box) box.innerHTML = apiModelsHTML(group);
    toast(`已拉取 ${cur.models.length} 个可用模型（演示）`, 'ok');
  }, 650);
}
function pickModel(group, model) {
  const a = state.settings.api[group];
  if (!a) return;
  a.model = model;
  const el = document.getElementById('apiModel-' + group);
  if (el) el.value = model;
  toast(`已选择模型：${model}`);
}

/* ---------------- 全局事件委托 ---------------- */
function onOverlayClick(e, t) {
  if (e.target !== t) return;
  closeOverlay();
}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-action]');
  if (!t) return;
  const a = t.dataset.action;
  switch (a) {
    case 'overlay-click': onOverlayClick(e, t); break;
    case 'close-overlay': closeOverlay(); break;
    case 'close-modal': closeModal(); break;
    case 'set-theme': {
      const target = t.dataset.theme;
      if (state.theme !== target) { setTheme(target); toast(`已切换为${target === 'dark' ? '暗色 · 现代深色' : '亮色 · 清透冷白'}主题`, 'ok'); }
      break;
    }
    case 'open-import': openImportModal(); break;
    case 'import-demo': startImport('雾中列岛.txt'); break;
    case 'set-library-filter': state.libraryFilter = t.dataset.filter || 'all'; renderViewKeepScroll(); break;
    case 'analyze': startAnalysis(Number(t.dataset.id)); break;
    case 'edit-note': openNoteModal(Number(t.dataset.id)); break;
    case 'toggle-chapter': toggleChapter(t.dataset.key); break;
    case 'copy': copyText(t.dataset.text || ''); break;
    case 'write-from-book': {
      const id = String(t.dataset.id);
      openWorkModal({ prefill: { tasteIds: ['global', id] } });
      toast('已带入这本书的口味档案，给新作品起个名字吧');
      break;
    }
    case 'taste-save': saveTasteNote(); break;
    case 'taste-clear': clearTasteNote(); break;
    case 'taste-refresh': refreshTaste(t); break;
    case 'open-work-modal': openWorkModal(); break;
    case 'wm-taste': toggleWorkTaste(t.dataset.id); break;
    case 'wm-mode': setWorkDraft('mode', t.dataset.value === 'fanfic' ? 'fanfic' : 'original'); break;
    case 'wm-rhythm': setWorkDraft('rhythm', t.dataset.value === 'auto' ? 'auto' : 'collab'); break;
    case 'wm-words': setWorkDraft('wordsPerChapter', Number(t.dataset.value) || 2800); break;
    case 'set-works-filter': state.worksFilter = t.dataset.filter || 'all'; renderViewKeepScroll(); break;
    case 'switch-mode': switchWorkMode(t.dataset.value); break;
    case 'switch-rhythm': switchRhythm(t.dataset.value); break;
    case 'chip': sendMessage(t.dataset.text || '', { chip: true }); break;
    case 'auto-main': autoMain(); break;
    case 'right-tab': state.ui.rightTab = t.dataset.tab || 'characters'; renderView(); scrollChat(); break;
    case 'bible-sub': state.ui.bibleSub = t.dataset.sub || 'people'; renderView(); scrollChat(); break;
    case 'open-char': state.ui.drawerChar = t.dataset.id || null; renderOverlay(); break;
    case 'gen-portrait': genPortrait(t.dataset.id); break;
    case 'seed-work': seedWork(currentWork()); break;
    case 'outline-click': toast(t.dataset.msg || '章节详情（演示）'); break;
    case 'toggle-key': {
      const inp = document.getElementById(t.dataset.target || '');
      if (inp) {
        inp.type = inp.type === 'password' ? 'text' : 'password';
        t.innerHTML = icon(inp.type === 'password' ? 'eye' : 'eye-off');
        t.setAttribute('aria-label', inp.type === 'password' ? '显示 API Key' : '隐藏 API Key');
      }
      break;
    }
    case 'test-api': testApi(t.dataset.group); break;
    case 'fetch-models': fetchModels(t.dataset.group); break;
    case 'pick-model': pickModel(t.dataset.group, t.dataset.model || ''); break;
    case 'toggle-tone': toggleTone(t.dataset.tone); break;
    case 'persona-new': openPersonaModal(null); break;
    case 'persona-edit': openPersonaModal(t.dataset.id); break;
    case 'persona-delete': deletePersona(t.dataset.id); break;
    case 'scroll-to': {
      const el = document.getElementById(t.dataset.target || '');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      break;
    }
    default: break;
  }
});
document.addEventListener('input', e => {
  const el = e.target.closest ? e.target.closest('[data-bind]') : null;
  if (!el) return;
  const path = el.dataset.bind.split('.');
  let o = state;
  for (let i = 0; i < path.length - 1; i++) {
    if (o[path[i]] == null || typeof o[path[i]] !== 'object') o[path[i]] = {};
    o = o[path[i]];
  }
  o[path[path.length - 1]] = el.value;
  if (el.dataset.preview === 'persona') updatePersonaPreview();
});
document.addEventListener('change', e => {
  const el = e.target.closest ? e.target.closest('[data-change]') : null;
  if (!el) return;
  const type = el.dataset.change;
  if (type === 'api-provider') onApiProvider(el.dataset.group, el.value);
  else if (type === 'tone-persona') onTonePersonaChange(el.dataset.tone, el.value);
  else if (type === 'import-file') { const f = el.files && el.files[0]; if (f) startImport(f.name); }
  else if (type === 'char-upload') { const f = el.files && el.files[0]; if (f) handleCharUpload(el.dataset.id, f); }
});
document.addEventListener('submit', e => {
  if (e.target && e.target.id === 'composerForm') {
    e.preventDefault();
    const input = document.getElementById('chatInput');
    const text = input ? input.value.trim() : '';
    if (!text) { toast('先写点什么，再发给 AI 吧'); if (input) input.focus(); return; }
    sendMessage(text, { fromComposer: true });
    return;
  }
  if (e.target && e.target.id === 'modalForm') {
    e.preventDefault();
    const kind = e.target.dataset.form;
    if (kind === 'work') saveNewWork();
    else if (kind === 'persona') savePersona();
    else if (kind === 'supplement') saveNote();
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (state.modal) { closeModal(); return; }
    if (state.ui.drawerChar) { closeOverlay(); return; }
  }
});

/* ---------------- 启动 ---------------- */
function init() {
  let stored = null, q = null;
  try { stored = localStorage.getItem('deepfin.theme'); } catch (e) {}
  try { q = new URLSearchParams(location.search).get('theme'); } catch (e) {}
  const t = (q === 'dark' || q === 'light') ? q : (stored === 'dark' ? 'dark' : 'light');
  applyTheme(t, q === 'dark' || q === 'light');
  state.theme = document.documentElement.dataset.theme;
  // 为已分析的书附上预置报告
  state.books.forEach(b => {
    if (b.status === 'done' && !b.report && REPORTS[b.id]) {
      b.report = clone(REPORTS[b.id]);
      b.summary = b.report.portrait;
    }
  });
  if (!location.hash) {
    try { history.replaceState(null, '', location.pathname + location.search + '#/library'); } catch (e) { location.hash = '#/library'; }
  }
  window.addEventListener('hashchange', onRoute);
  onRoute();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
