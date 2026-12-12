// 中性漫画人脸头像：预置 10 款基础人脸，按注册顺序逐个指派给用户，保证各不相同。
// 风格：中性（不刻意区分性别）、漫画线条、统一描边。输出纯色 SVG，不用渐变，避免同页 id 冲突。

const INK = '#2b2733';

// ---------- 颜色工具（用于超出 10 人后的变体配色） ----------
function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s * 100, l * 100];
}

function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;
  const k = n => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = v => Math.round(v * 255).toString(16).padStart(2, '0');
  return '#' + to(f(0)) + to(f(8)) + to(f(4));
}

function shiftHue(hex, deg, sDelta = 0, lDelta = 0) {
  const [h, s, l] = hexToHsl(hex);
  return hslToHex(h + deg, s + sDelta, l + lDelta);
}

function shade(hex, amount) {
  const [h, s, l] = hexToHsl(hex);
  return hslToHex(h, s, l - amount);
}

// ---------- 10 款基础人脸 ----------
// hairStyle: short | bob | middle | bun | curly | buzz | side | pony | long | cap
// glasses: null | 'round' | 'square'   headset: bool   mouth: 'smile' | 'grin' | 'calm'
const BASE_FACES = [
  { name: '短碎发', bg: '#dbeafe', skin: '#f5d0b5', hair: '#3b2b25', top: '#4f7cff', hairStyle: 'short', glasses: null, headset: false, blush: true, mouth: 'smile' },
  { name: '齐肩波波', bg: '#fce7f3', skin: '#f7d9c4', hair: '#7a4a2b', top: '#ec4899', hairStyle: 'bob', glasses: 'round', headset: false, blush: false, mouth: 'calm' },
  { name: '中分', bg: '#dcfce7', skin: '#eec3a0', hair: '#1f2937', top: '#10b981', hairStyle: 'middle', glasses: null, headset: true, blush: false, mouth: 'smile' },
  { name: '丸子头', bg: '#fef3c7', skin: '#f8dcc8', hair: '#b45309', top: '#f59e0b', hairStyle: 'bun', glasses: null, headset: false, blush: true, mouth: 'grin' },
  { name: '蓬松卷发', bg: '#e0e7ff', skin: '#c68e68', hair: '#1e1b18', top: '#6366f1', hairStyle: 'curly', glasses: 'square', headset: false, blush: false, mouth: 'smile' },
  { name: '寸头', bg: '#cffafe', skin: '#e8b994', hair: '#2b2623', top: '#06b6d4', hairStyle: 'buzz', glasses: null, headset: false, blush: false, mouth: 'calm' },
  { name: '侧分', bg: '#ffe4e6', skin: '#f3cbae', hair: '#5b3a29', top: '#f43f5e', hairStyle: 'side', glasses: 'round', headset: false, blush: true, mouth: 'smile' },
  { name: '马尾', bg: '#f3e8ff', skin: '#d9a37c', hair: '#3f2a20', top: '#a855f7', hairStyle: 'pony', glasses: null, headset: true, blush: false, mouth: 'grin' },
  { name: '披肩长发', bg: '#ccfbf1', skin: '#f6d7c3', hair: '#8b3a3a', top: '#14b8a6', hairStyle: 'long', glasses: null, headset: false, blush: true, mouth: 'smile' },
  { name: '毛线帽', bg: '#ffedd5', skin: '#e9bf9c', hair: '#29221e', top: '#ea580c', hairStyle: 'cap', cap: '#dc2626', glasses: null, headset: false, blush: false, mouth: 'calm' }
];

export const AVATAR_COUNT = BASE_FACES.length;

// ---------- 发型绘制 ----------
const HAIR = {
  short: (c) => `<path d="M28 56C23 36 34 20 50 20s27 16 22 36c-1-7-3-12-6-14-5 3-11 4-16 4s-11-1-16-4c-3 2-5 7-6 14z" fill="${c}"/>`,
  bob: (c) => `<path d="M26 54C23 33 35 22 50 22s27 11 24 32v14c0 4-4 5-7 3 2-9 2-19-1-27-6-6-26-6-32 0-3 8-3 18-1 27-3 2-7 1-7-3z" fill="${c}"/>`,
  middle: (c) => `<path d="M27 52C24 33 35 22 50 22s26 11 23 30c-1-7-5-12-11-14-4-2-8-4-12-7-4 3-8 5-12 7-6 2-10 7-11 14z" fill="${c}"/>
    <path d="M27 46c-1 8-1 14 0 20 3 2 5 0 6-4zM73 46c1 8 1 14 0 20-3 2-5 0-6-4z" fill="${c}"/>`,
  bun: (c) => `<circle cx="50" cy="17" r="8.5" fill="${c}"/>
    <path d="M28 56C23 36 34 21 50 21s27 15 22 35c-1-7-3-12-6-14-5 3-11 4-16 4s-11-1-16-4c-3 2-5 7-6 14z" fill="${c}"/>`,
  curly: (c) => `<g fill="${c}"><circle cx="33" cy="35" r="9"/><circle cx="50" cy="25" r="10"/><circle cx="67" cy="35" r="9"/><circle cx="40" cy="28" r="8"/><circle cx="60" cy="28" r="8"/><circle cx="26" cy="47" r="6.5"/><circle cx="74" cy="47" r="6.5"/></g>`,
  buzz: (c) => `<path d="M28 52C25 34 37 22 50 22s25 12 22 30c-1-6-4-10-8-12-4-2-9-3-14-3s-10 1-14 3c-4 2-7 6-8 12z" fill="${c}"/>`,
  side: (c) => `<path d="M27 56C22 35 34 20 50 20s28 15 23 36c-1-7-4-12-8-14-4 5-14 8-26 8-5 0-9 2-12 6z" fill="${c}"/>`,
  pony: (c) => `<path d="M64 27c12-2 20 8 19 22-1 6-4 9-7 8 1-8-2-15-8-19z" fill="${c}"/>
    <path d="M28 56C23 36 34 20 50 20s27 16 22 36c-1-7-3-12-6-14-5 3-11 4-16 4s-11-1-16-4c-3 2-5 7-6 14z" fill="${c}"/>`,
  long: (c) => `<path d="M26 54C23 33 35 22 50 22s27 11 24 32l2 30c0 4-4 5-7 3 2-19 0-35-3-43-6-6-26-6-32 0-3 8-5 24-3 43-3 2-7 1-7-3z" fill="${c}"/>`,
  cap: (c, cap) => `<path d="M29 50c-1 4-1 8 0 11 2-1 3-5 3-10zM71 50c1 4 1 8 0 11-2-1-3-5-3-10z" fill="${c}"/>
    <path d="M28 46C27 30 37 21 50 21s23 9 22 25z" fill="${cap}"/>
    <rect x="25" y="42" width="50" height="9" rx="4.5" fill="${shade(cap, 12)}"/>
    <circle cx="50" cy="17" r="5.5" fill="${shade(cap, 6)}"/>`
};

// ---------- 五官与配饰 ----------
function drawGlasses(type) {
  if (type === 'round') {
    return `<g fill="rgba(255,255,255,.28)" stroke="${INK}" stroke-width="1.8">
      <circle cx="42" cy="54" r="6.2"/><circle cx="58" cy="54" r="6.2"/></g>
      <path d="M48.2 54h3.6" stroke="${INK}" stroke-width="1.8" fill="none"/>`;
  }
  if (type === 'square') {
    return `<g fill="rgba(255,255,255,.28)" stroke="${INK}" stroke-width="1.8">
      <rect x="35.5" y="48.5" width="13" height="11" rx="2.5"/><rect x="51.5" y="48.5" width="13" height="11" rx="2.5"/></g>
      <path d="M48.5 54h3" stroke="${INK}" stroke-width="1.8" fill="none"/>`;
  }
  return '';
}

function drawHeadset(color) {
  return `<path d="M28 50C26 26 74 26 72 50" fill="none" stroke="${color}" stroke-width="3.6" stroke-linecap="round"/>
    <rect x="23.5" y="48" width="8.5" height="15" rx="4.2" fill="${color}"/>
    <rect x="68" y="48" width="8.5" height="15" rx="4.2" fill="${color}"/>`;
}

function drawMouth(type) {
  if (type === 'grin') {
    return `<path d="M43 63q7 9 14 0z" fill="#ffffff" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>`;
  }
  if (type === 'calm') {
    return `<path d="M45 65q5 2 10 0" fill="none" stroke="${INK}" stroke-width="1.9" stroke-linecap="round"/>`;
  }
  return `<path d="M44 64q6 5 12 0" fill="none" stroke="${INK}" stroke-width="1.9" stroke-linecap="round"/>`;
}

// ---------- 组装 ----------
function buildSvg(face) {
  const { bg, skin, hair, top } = face;
  const hairLayer = HAIR[face.hairStyle](hair, face.cap || hair);
  const hairStroke = hairLayer.replace(/fill="[^"]*"/g, 'fill="none"').replace(/<circle /g, '<circle stroke-width="0" ');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100" role="img" aria-label="${face.name}">
<rect width="100" height="100" rx="24" fill="${bg}"/>
<path d="M24 100c0-14 11-21 26-21s26 7 26 21z" fill="${top}" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
<path d="M42 82q8 8 16 0" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>
<rect x="43" y="68" width="14" height="15" rx="4" fill="${shade(skin, 7)}" stroke="${INK}" stroke-width="2.2"/>
<g stroke="${INK}" stroke-width="2.2" stroke-linejoin="round">
<ellipse cx="30" cy="56" rx="3.6" ry="5.2" fill="${shade(skin, 4)}"/>
<ellipse cx="70" cy="56" rx="3.6" ry="5.2" fill="${shade(skin, 4)}"/>
<ellipse cx="50" cy="54" rx="20" ry="22" fill="${skin}"/>
</g>
<g stroke="${INK}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">${hairStroke}</g>
${hairLayer}
${face.blush ? `<g fill="#f472b6" opacity=".42"><ellipse cx="37" cy="62" rx="3.6" ry="2.3"/><ellipse cx="63" cy="62" rx="3.6" ry="2.3"/></g>` : ''}
<g fill="${INK}"><ellipse cx="42" cy="54" rx="2.4" ry="3"/><ellipse cx="58" cy="54" rx="2.4" ry="3"/></g>
<g fill="#ffffff"><circle cx="42.9" cy="52.9" r=".9"/><circle cx="58.9" cy="52.9" r=".9"/></g>
<g fill="none" stroke="${hair}" stroke-width="2.1" stroke-linecap="round">
<path d="M37 46.5q5-2.4 10 0"/><path d="M53 46.5q5-2.4 10 0"/></g>
${drawMouth(face.mouth)}
${drawGlasses(face.glasses)}
${face.headset ? drawHeadset(shade(top, 18)) : ''}
</svg>`;
}

// key 编码：key = variant * 10 + baseId（baseId 1..10），前 10 个 key 为基础款
function decodeKey(key) {
  const k = Math.max(1, Number(key) || 1);
  const baseId = ((k - 1) % AVATAR_COUNT) + 1;
  const variant = Math.floor((k - 1) / AVATAR_COUNT);
  return { baseId, variant };
}

function faceForKey(key) {
  const { baseId, variant } = decodeKey(key);
  const base = BASE_FACES[baseId - 1];
  if (variant === 0) return { ...base, baseId, variant, key: Number(key) };

  // 10 款用完后的变体：换配色与配饰组合，仍保证各不相同
  const glassesCycle = [null, 'round', 'square'];
  const mouthCycle = ['smile', 'grin', 'calm'];
  return {
    ...base,
    baseId,
    variant,
    key: Number(key),
    name: `${base.name}·配色 ${variant}`,
    bg: shiftHue(base.bg, variant * 53, 0, 0),
    top: shiftHue(base.top, variant * 97, 0, 0),
    hair: shiftHue(base.hair, variant * 31, 0, variant % 2 ? 6 : -4),
    cap: base.cap ? shiftHue(base.cap, variant * 53, 0, 0) : undefined,
    glasses: glassesCycle[(baseId + variant) % 3],
    mouth: mouthCycle[(baseId + variant) % 3],
    blush: (baseId + variant) % 2 === 0
  };
}

export function avatarSvg(key) {
  return buildSvg(faceForKey(key));
}

export function avatarDataUri(key) {
  return 'data:image/svg+xml;base64,' + Buffer.from(avatarSvg(key), 'utf8').toString('base64');
}

export function avatarName(key) {
  return faceForKey(key).name;
}

export function baseAvatarList() {
  return BASE_FACES.map((f, i) => ({
    baseId: i + 1,
    name: f.name,
    dataUri: avatarDataUri(i + 1)
  }));
}
