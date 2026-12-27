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
