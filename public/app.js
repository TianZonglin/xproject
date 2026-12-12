/* 毕设预选平台前端 */
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

const state = {
  user: null,
  topics: [],
  prefs: [],
  categories: [],
  view: 'topics',
  editingId: null
};

// 特殊用户：在详情页「已选该题的同学」中不展示其第几志愿
const PRIORITY_HIDDEN_USERS = new Set(['田宗霖']);
function hidesPriority(u) {
  return PRIORITY_HIDDEN_USERS.has(u.username) || PRIORITY_HIDDEN_USERS.has(u.displayName);
}

// ---------- API ----------
async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
  return data;
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2200);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- 头像（服务端指派：10 款中性漫画人脸，逐个分配） ----------
let avatarPool = null;

// 灰色空白头像占位（无人选择时使用），与真人头像同尺寸同圆角
const EMPTY_AVATAR = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100" role="img" aria-label="暂无人选">
<rect width="100" height="100" rx="24" fill="#eceef2"/>
<path d="M24 100c0-14 11-21 26-21s26 7 26 21z" fill="#d3d7de"/>
<ellipse cx="50" cy="54" rx="20" ry="22" fill="#d3d7de"/>
</svg>`
);

async function loadAvatarPool() {
  try {
    avatarPool = await api('/api/avatars');
    const img = $('#avatarPreview');
    if (img && avatarPool.nextAvatar) {
      img.src = avatarPool.nextAvatar.dataUri;
      img.alt = avatarPool.nextAvatar.name;
    }
    const hint = $('#avatarHint');
    if (hint && avatarPool.nextAvatar) {
      hint.textContent = avatarPool.remaining > 0
        ? `注册后自动为你分配「${avatarPool.nextAvatar.name}」，共 ${avatarPool.total} 款，先到先得`
        : `${avatarPool.total} 款已全部占用，将为你分配一款全新配色`;
    }
    const pool = $('#avatarPool');
    if (pool && avatarPool.avatars) {
      pool.innerHTML = avatarPool.avatars.map(a => `
        <div class="pool-item ${a.taken ? 'taken' : ''}" title="${esc(a.taken ? `${a.name}（已被 ${a.takenBy} 占用）` : a.name + '（空闲）')}">
          <img src="${a.dataUri}" alt="${esc(a.name)}">
          <span>${esc(a.name)}</span>
        </div>`).join('');
    }
  } catch { /* 预览失败不影响注册 */ }
}

// ---------- 认证 ----------
function showAuth() { $('#authView').classList.remove('hidden'); $('#appView').classList.add('hidden'); }
function showApp() { $('#authView').classList.add('hidden'); $('#appView').classList.remove('hidden'); }

function setAuthMsg(text, isError) {
  const el = $('#authMsg');
  el.textContent = text || '';
  el.className = 'msg ' + (isError ? 'error' : 'ok');
}

function initAuth() {
  $$('.tab').forEach(btn => btn.addEventListener('click', () => {
    $$('.tab').forEach(b => b.classList.toggle('active', b === btn));
    $('#loginForm').classList.toggle('hidden', btn.dataset.tab !== 'login');
    $('#registerForm').classList.toggle('hidden', btn.dataset.tab !== 'register');
    setAuthMsg('');
    if (btn.dataset.tab === 'register') loadAvatarPool();
  }));

  $('#registerForm input[name="username"]').addEventListener('input', () => setAuthMsg(''));
  loadAvatarPool();

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const { user } = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: fd.get('username'), password: fd.get('password') })
      });
      state.user = user;
      setAuthMsg('');
      await enterApp();
      toast(`欢迎回来，${user.displayName}`);
    } catch (err) { setAuthMsg(err.message, true); }
  });

  $('#registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const { user } = await api('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          username: fd.get('username'),
          displayName: fd.get('displayName'),
          password: fd.get('password')
        })
      });
      state.user = user;
      setAuthMsg('');
      await enterApp();
      loadAvatarPool();
      toast(`注册成功，已为你分配头像「${user.avatarName || '专属'}」`);
    } catch (err) { setAuthMsg(err.message, true); }
  });

  $('#logoutBtn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    state.user = null;
    state.topics = [];
    state.prefs = [];
    showAuth();
  });
}

async function enterApp() {
  showApp();
  $('#meAvatar').src = state.user.avatar;
  $('#meName').textContent = state.user.displayName;
  await refresh();
}

// ---------- 数据 ----------
async function refresh() {
  const [{ topics }, { preferences }, { categories }] = await Promise.all([
    api('/api/topics'),
    api('/api/preferences'),
    api('/api/categories')
  ]);
  state.topics = topics;
  state.prefs = preferences;
  state.categories = categories.map(c => c.name);
  $$('.mine-badge').forEach(el => { el.textContent = preferences.length; });
  renderCategoryFilter();
  renderAll();
}

function renderCategoryFilter() {
  const sel = $('#categoryFilter');
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = `<option value="">全部类别</option>` +
    state.categories.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  sel.value = state.categories.includes(cur) ? cur : '';
}

// 填充编辑弹窗的类别下拉框
function fillCategorySelect(selected) {
  const sel = $('#fCategory');
  if (!sel) return;
  const names = state.categories.slice();
  if (selected && !names.includes(selected)) names.push(selected);
  sel.innerHTML = names.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  if (selected && names.includes(selected)) sel.value = selected;
}

function myPriorityOf(topicId) {
  const p = state.prefs.find(x => x.topicId === topicId);
  return p ? p.priority : null;
}

// 是否为当前用户自己创建的课题
function isOwnTopic(t) {
  return Boolean(state.user && t.source === 'user' && t.createdBy === state.user.id);
}

// 是否为管理员创建的公共课题（所有人可选）
function isAdminTopic(t) {
  return t.source === 'user' && Boolean(t.creatorIsAdmin);
}

// 他人自建的课题：不可加入志愿；管理员创建的课题对所有人都开放
function isLockedTopic(t) {
  return t.source === 'user' && !isOwnTopic(t) && !isAdminTopic(t);
}

function renderAll() {
  renderTopics();
  renderMine();
  if (state.view === 'board') renderBoard();
}

// 选题统一排序：按全局类别顺序分组，同类别内按编号升序
// 选题库与选题看板共用此排序，保证同一选题在两处的序号一致
function sortTopicsByCategory(list) {
  return list.slice().sort((a, b) => {
    const ia = state.categories.indexOf(a.category), ib = state.categories.indexOf(b.category);
    const oa = ia < 0 ? state.categories.length : ia;
    const ob = ib < 0 ? state.categories.length : ib;
    return oa - ob || a.id - b.id;
  });
}

// ---------- 选题库 ----------
function renderTopics() {
  const q = $('#searchInput').value.trim().toLowerCase();
  const category = $('#categoryFilter').value;
  const onlyMine = $('#onlyMine').checked;

  let list = state.topics.filter(t => {
    if (category && t.category !== category) return false;
    if (onlyMine && myPriorityOf(t.id) === null) return false;
    if (!q) return true;
    const hay = [
      t.title, t.summary, t.audience, t.coreWork, t.risk, (t.tags || []).join(' '),
      (t.preferUsers || []).map(u => u.displayName + ' ' + u.username).join(' ')
    ].join(' ').toLowerCase();
    return hay.includes(q);
  });

  // 选题库固定按类别排序（与选题看板共用同一排序，序号保持一致）
  list = sortTopicsByCategory(list);

  $('#topicCount').textContent = `共 ${list.length} 个选题 · 已选 ${state.prefs.length} 个志愿 · 全部选题 ${state.topics.length} 个`;

  const grid = $('#topicGrid');
  if (!list.length) {
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1">没有匹配的选题，试试清空筛选条件或新增一个选题</div>`;
    return;
  }

  grid.innerHTML = list.map((t, i) => {
    const my = myPriorityOf(t.id);
    const users = t.preferUsers || [];
    const stack = users.slice(0, 8).map(u =>
      `<img class="avatar" src="${u.avatar}" title="${esc(u.displayName)}（第 ${u.priority} 志愿）" alt="${esc(u.displayName)}">`
    ).join('');
    const more = users.length > 8 ? `<span class="prefer-more">+${users.length - 8}</span>` : '';
    const tags = (t.tags || []).slice(0, 3).map(x => `<span class="chip">${esc(x)}</span>`).join('');
    const mine = isOwnTopic(t);
    const locked = isLockedTopic(t);

    const people = users.length
      ? `<div class="prefer-avatars">${stack}${more}</div>`
      : `<span class="prefer-empty">${locked ? '仅创建者可选' : '暂无人选'}</span>`;

    return `<article class="card topic-card ${my !== null ? 'selected' : ''} ${locked ? 'locked' : ''}" data-id="${t.id}">
      <div class="topic-main">
        <div class="topic-top">
          <div class="topic-no">${i + 1}</div>
          <div class="topic-title" data-open="${t.id}">${esc(t.title)}</div>
        </div>
        <div class="topic-summary">${esc(t.summary)}</div>
        <div class="meta-row">
          ${my !== null ? `<span class="chip priority">我的第 ${my} 志愿</span>` : ''}
          <span class="chip cat-chip">${esc(t.category || '未分类')}</span>
          ${tags}
          ${t.source === 'user' && !isAdminTopic(t)
            ? (mine
                ? `<span class="chip own">我创建的课题</span>`
                : `<span class="chip others">${esc(t.creatorName || '其他同学')} 创建</span>`)
            : ''}
          ${t.isComplete ? '' : `<span class="chip incomplete">待完善</span>`}
        </div>
        <div class="topic-foot">
          <div class="prefer-info">${people}</div>
          <div class="foot-actions">
            <button class="btn xs ghost" data-open="${t.id}">详情</button>
            ${locked
              ? `<button class="btn xs" disabled title="他人自建的课题不能加入志愿">不可选</button>`
              : `<button class="btn xs ${my !== null ? 'on' : 'primary'}" data-toggle="${t.id}">
                  ${my !== null ? '已选 · 取消' : '我想做'}
                </button>`}
          </div>
        </div>
      </div>
    </article>`;
  }).join('');
}

// ---------- 详情 ----------
function openDetail(id) {
  const t = state.topics.find(x => x.id === Number(id));
  if (!t) return;
  const my = myPriorityOf(t.id);
  // 创建时间只保留年月日，按北京时间(UTC+8)换算，与对话中列出的日期一致
  const d = t.createdAt ? new Date(t.createdAt) : null;
  const created = d && !isNaN(d.getTime())
    ? (() => { const bj = new Date(d.getTime() + 8 * 3600 * 1000);
        return `${bj.getUTCFullYear()}-${String(bj.getUTCMonth() + 1).padStart(2, '0')}-${String(bj.getUTCDate()).padStart(2, '0')}`; })()
    : '';
  $('#detailTitle').innerHTML = `${t.id}. ${esc(t.title)}${created ? ` <span class="detail-date">${created}</span>` : ''}`;

  const features = (t.features || []).map((f, i) =>
    `<div class="feature-item"><div class="fname">${i + 1}. ${esc(f.name || '')}</div><div class="fdesc">${esc(f.desc || '')}</div></div>`
  ).join('');
  const diffs = (t.difficulties || []).map(d => `<li>${esc(d)}</li>`).join('');
  const metrics = (t.metrics || []).map(m => `<li>${esc(m)}</li>`).join('');
  const users = (t.preferUsers || []).map(u =>
    `<div class="user-pill"><img class="avatar xs" src="${u.avatar}" alt=""><span>${esc(u.displayName)}</span>${hidesPriority(u) ? '' : `<span class="hint">第 ${u.priority} 志愿</span>`}</div>`
  ).join('');

  $('#detailBody').innerHTML = `
    <div class="detail-summary">${esc(t.summary)}</div>
    <div class="meta-row" style="margin-bottom:16px">
      <span class="chip cat-chip">${esc(t.category || '未分类')}</span>
      ${t.coreWork ? `<span class="chip">核心工作量：${esc(t.coreWork)}</span>` : ''}
      ${t.risk ? `<span class="chip">风险：${esc(t.risk)}</span>` : ''}
      ${(t.tags || []).map(x => `<span class="chip">${esc(x)}</span>`).join('')}
      ${t.source === 'user' && !isAdminTopic(t)
        ? (isOwnTopic(t)
            ? `<span class="chip own">我创建的课题</span>`
            : `<span class="chip others">${esc(t.creatorName || '其他同学')} 创建的自建课题</span>`)
        : ''}
    </div>

    <div class="detail-block">
      <h4>目标用户</h4>
      <div>${esc(t.audience || '未填写')}</div>
    </div>

    <div class="detail-block">
      <h4>核心功能（${(t.features || []).length} 项）</h4>
      <div class="feature-list">${features || '<span class="hint">未填写</span>'}</div>
    </div>

    <div class="detail-block">
      <h4>技术路线</h4>
      <div class="pipeline-box">${esc(t.pipeline || '未填写')}</div>
    </div>

    <div class="detail-block">
      <h4>关键难点（${(t.difficulties || []).length} 项）</h4>
      <ol class="number-list">${diffs || '<li>未填写</li>'}</ol>
    </div>

    <div class="detail-block">
      <h4>评估指标（${(t.metrics || []).length} 项）</h4>
      <ol class="number-list">${metrics || '<li>未填写</li>'}</ol>
    </div>

    <div class="detail-block">
      <h4>学生应完成</h4>
      <div class="pipeline-box">${esc(t.scope || '未填写')}</div>
    </div>

    ${t.caseNote ? `<div class="detail-block"><h4>案例补充</h4><div class="case-box">${esc(t.caseNote)}</div></div>` : ''}

    <div class="detail-block">
      <h4>已选该题的同学（${(t.preferUsers || []).length} 人）</h4>
      <div class="prefer-users-row">${users || '<span class="hint">暂无人选</span>'}</div>
    </div>

    <div class="detail-block comment-block">
      <h4>评论</h4>
      <div id="commentList" class="comment-list"><span class="hint">加载中…</span></div>
      <div class="comment-compose">
        <input id="commentInput" placeholder="写下你的看法…" maxlength="1000">
        <button id="commentSendBtn" class="btn primary sm">发表</button>
      </div>
      <div id="commentMsg" class="msg"></div>
    </div>
  `;

  // 绑定评论发表并加载评论列表
  $('#commentSendBtn').onclick = () => postComment(t.id);
  $('#commentInput').onkeydown = (e) => { if (e.key === 'Enter') postComment(t.id); };
  loadComments(t.id);

  const isAdmin = Boolean(state.user && state.user.isAdmin);
  const mine = isOwnTopic(t);
  const locked = isLockedTopic(t);
  $('#detailActions').innerHTML = `
    ${isAdmin ? `<button class="btn sm ghost" data-edit="${t.id}">编辑内容</button>` : ''}
    ${isAdmin && t.source === 'user' ? `<button class="btn sm danger" data-delete="${t.id}">删除</button>` : ''}
    ${locked
      ? `<button class="btn sm" disabled title="他人自建的课题不能加入志愿">他人课题 · 不可加入志愿</button>`
      : `<button class="btn sm ${my !== null ? 'on' : 'primary'}" data-toggle="${t.id}">
          ${my !== null ? `已选（第 ${my} 志愿）· 取消` : '加入我的志愿'}
        </button>`}
  `;
  $('#detailModal').classList.remove('hidden');
}

// 加载评论：所有用户消息一律靠左，头像 + 气泡形式
async function loadComments(topicId) {
  const box = $('#commentList');
  if (!box) return;
  try {
    const { comments } = await api(`/api/comments/${topicId}`);
    box.innerHTML = comments.length
      ? comments.map(c => {
          const d = c.createdAt ? new Date(c.createdAt) : null;
          const time = d && !isNaN(d.getTime())
            ? (() => { const bj = new Date(d.getTime() + 8 * 3600 * 1000);
                return `${bj.getUTCFullYear()}-${String(bj.getUTCMonth()+1).padStart(2,'0')}-${String(bj.getUTCDate()).padStart(2,'0')} ${String(bj.getUTCHours()).padStart(2,'0')}:${String(bj.getUTCMinutes()).padStart(2,'0')}`; })()
            : '';
          return `<div class="comment-item">
            <img class="avatar" src="${esc(c.avatar)}" alt="${esc(c.displayName)}">
            <div class="comment-bubble">
              <div class="comment-meta"><span class="comment-name">${esc(c.displayName)}</span><span class="comment-time">${time}</span></div>
              <div class="comment-text">${esc(c.content)}</div>
            </div>
          </div>`;
        }).join('')
      : '<span class="hint">暂无评论，来发表第一条吧</span>';
    box.scrollTop = box.scrollHeight;
  } catch (err) {
    box.innerHTML = `<span class="hint">评论加载失败</span>`;
  }
}

async function postComment(topicId) {
  const input = $('#commentInput');
  const msg = $('#commentMsg');
  const content = input.value.trim();
  if (!content) { msg.textContent = '请先输入评论内容'; msg.className = 'msg error'; return; }
  try {
    await api('/api/comments', {
      method: 'POST',
      body: JSON.stringify({ topicId, content })
    });
    input.value = '';
    msg.textContent = '';
    await loadComments(topicId);
  } catch (err) {
    msg.textContent = err.message;
    msg.className = 'msg error';
  }
}

// ---------- 优先级调整（独立页面） ----------
function renderMine() {
  const box = $('#mineList');
  if (!state.prefs.length) {
    box.innerHTML = `<div class="empty">还没有选题。<br>去「选题库」在卡片上点击「我想做」，即可加入并在这里调整优先级。</div>`;
    return;
  }

  box.innerHTML = state.prefs.map((p, i) => {
    const rank = i + 1;
    return `<div class="pref-item" draggable="true" data-id="${p.topicId}">
      <span class="drag-handle" title="拖拽排序">⋮⋮</span>
      <div class="pref-rank">${rank}</div>
      <div class="pref-main">
        <div class="pref-title" data-open="${p.topicId}">${esc(p.title)}</div>
        <div class="pref-sub">${esc(p.summary || '')}</div>
      </div>
      <div class="pref-ops">
        <button class="btn xs ghost" data-up="${i}" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button class="btn xs ghost" data-down="${i}" ${i === state.prefs.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="btn xs danger" data-toggle="${p.topicId}">移除</button>
      </div>
    </div>`;
  }).join('');

  // 拖拽排序
  let dragId = null;
  $$('#mineList .pref-item').forEach(el => {
    el.addEventListener('dragstart', () => { dragId = Number(el.dataset.id); el.classList.add('dragging'); });
    el.addEventListener('dragend', () => { el.classList.remove('dragging'); $$('.pref-item').forEach(x => x.classList.remove('drag-over')); });
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag-over'); });
    el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
    el.addEventListener('drop', async (e) => {
      e.preventDefault();
      el.classList.remove('drag-over');
      const targetId = Number(el.dataset.id);
      if (!dragId || dragId === targetId) return;
      const ids = state.prefs.map(p => p.topicId);
      const from = ids.indexOf(dragId), to = ids.indexOf(targetId);
      ids.splice(from, 1);
      ids.splice(to, 0, dragId);
      await saveOrder(ids);
    });
  });
}

async function saveOrder(ids) {
  try {
    const { preferences } = await api('/api/preferences/order', {
      method: 'PUT',
      body: JSON.stringify({ orderedTopicIds: ids })
    });
    state.prefs = preferences;
    await refresh();
    toast('优先度已保存');
  } catch (err) { toast(err.message); }
}

// ---------- 看板 ----------
async function renderBoard() {
  let data;
  try { data = await api('/api/stats'); } catch { return; }

  const maxCount = Math.max(1, ...data.topics.map(t => t.preferCount));
  const userPills = data.users.length
    ? data.users.map(u => `<div class="user-pill"><img class="avatar xs" src="${u.avatar}" alt=""><span>${esc(u.displayName)}</span><span class="hint">${u.count} 个志愿</span></div>`).join('')
    : '<span class="hint">还没有用户数据</span>';

  // 每题的意向人员：按志愿优先度排序
  const intentOf = (topicId) => data.users
    .filter(u => data.matrix[`${u.id}_${topicId}`])
    .sort((a, b) => data.matrix[`${a.id}_${topicId}`] - data.matrix[`${b.id}_${topicId}`]);

  // 与选题库使用同一排序，序号按类别分组后从 1 开始，保证两处统一
  const heatTopics = sortTopicsByCategory(data.topics);
  const heatRows = heatTopics.map((t, i) => {
    const intent = intentOf(t.id);
    const shown = intent.slice(0, 8).map(u => {
      const p = data.matrix[`${u.id}_${t.id}`];
      return `<img class="avatar xs" src="${u.avatar}" title="${esc(u.displayName)}（第 ${p} 志愿）" alt="${esc(u.displayName)}">`;
    }).join('');
    const more = intent.length > 8 ? `<span class="hint">+${intent.length - 8}</span>` : '';
    const intentCell = intent.length
      ? `<div class="intent-cell"><div class="avatar-stack">${shown}</div>${more}</div>`
      : `<div class="intent-cell"><img class="avatar xs empty-avatar" src="${EMPTY_AVATAR}" title="暂无人选" alt="暂无人选"></div>`;

    return `
    <tr>
      <td class="rowhead" title="${esc(t.title)}">
        <div class="topic-top board-topic-top">
          <div class="topic-no">${i + 1}</div>
          <div class="topic-title board-topic-title">${esc(t.title)}</div>
        </div>
      </td>
      <td style="width:60px">${t.preferCount}</td>
      <td style="min-width:200px"><div class="heat-bar" style="width:${(t.preferCount / maxCount * 100).toFixed(1)}%"></div></td>
      <td><span class="chip cat-chip">${esc(t.category || '未分类')}</span></td>
      <td class="intent-col">${intentCell}</td>
    </tr>`;
  }).join('');

  $('#boardBody').innerHTML = `
    <div class="board-users">${userPills}</div>
    <div class="board-table-wrap">
      <table class="board">
        <thead><tr><th class="rowhead">选题总览</th><th>人数</th><th style="text-align:left">占比</th><th>类别</th><th class="intent-col">意向人员</th></tr></thead>
        <tbody>${heatRows}</tbody>
      </table>
    </div>
  `;
}

// ---------- 编辑器 ----------
function makeFeatureRow(f = { name: '', desc: '' }) {
  const div = document.createElement('div');
  div.className = 'dyn-row';
  div.innerHTML = `
    <span class="idx"></span>
    <input class="name-in" placeholder="功能名" value="${esc(f.name)}">
    <textarea rows="1" placeholder="一句说明">${esc(f.desc)}</textarea>
    <button class="rm" title="删除">✕</button>
  `;
  div.querySelector('.rm').addEventListener('click', () => { div.remove(); renumber(); });
  return div;
}

function makeTextRow(text = '') {
  const div = document.createElement('div');
  div.className = 'dyn-row';
  div.innerHTML = `
    <span class="idx"></span>
    <textarea rows="1" placeholder="填写内容">${esc(text)}</textarea>
    <button class="rm" title="删除">✕</button>
  `;
  div.querySelector('.rm').addEventListener('click', () => { div.remove(); renumber(); });
  return div;
}

function renumber() {
  const groups = [
    ['#featureList', 8, '#featCount'],
    ['#difficultyList', 3, '#diffCount'],
    ['#metricList', 4, '#metricCount']
  ];
  groups.forEach(([listSel, target, chipSel]) => {
    const rows = $$(`${listSel} .dyn-row`);
    rows.forEach((r, i) => { r.querySelector('.idx').textContent = i + 1; });
    const chip = $(chipSel);
    chip.textContent = `${rows.length}/${target}`;
    chip.className = 'count-chip ' + (rows.length === target ? 'ok' : (rows.length > target ? 'bad' : ''));
  });
}

function openEditor(topic = null, inline = false) {
  state.editingId = topic ? topic.id : null;
  $('#editTitle').textContent = inline ? '新增选题' : (topic ? `编辑选题：${topic.title}` : '新增选题');
  $('#genTitle').value = '';
  $('#genHint').value = '';
  $('#genMsg').textContent = '';
  $('#genMsg').className = 'msg';
  // 「自动生成规范化内容」仅在点击「新增选题」后的弹窗中显示，编辑已有选题时不显示
  $('#genBar').classList.toggle('hidden', !!topic);
  $('#genMsg').classList.toggle('hidden', !!topic);
  $('#editMsg').textContent = '';

  $('#fTitle').value = topic?.title || '';
  $('#fSummary').value = topic?.summary || '';
  $('#fAudience').value = topic?.audience || '';
  $('#fPipeline').value = topic?.pipeline || '';
  $('#fScope').value = topic?.scope || '';
  fillCategorySelect(topic?.category || state.categories[0] || '');
  $('#newCategoryWrap').classList.toggle('hidden', !state.user?.isAdmin);
  $('#newCategoryInput').value = '';
  $('#fTags').value = (topic?.tags || []).join(', ');
  $('#fCoreWork').value = topic?.coreWork || '';
  $('#fRisk').value = topic?.risk || '';
  $('#fCaseNote').value = topic?.caseNote || '';

  $('#featureList').innerHTML = '';
  $('#difficultyList').innerHTML = '';
  $('#metricList').innerHTML = '';

  (topic?.features || []).forEach(f => $('#featureList').appendChild(makeFeatureRow(f)));
  (topic?.difficulties || []).forEach(d => $('#difficultyList').appendChild(makeTextRow(d)));
  (topic?.metrics || []).forEach(m => $('#metricList').appendChild(makeTextRow(m)));

  if (!topic) {
    for (let i = 0; i < 8; i++) $('#featureList').appendChild(makeFeatureRow());
    for (let i = 0; i < 3; i++) $('#difficultyList').appendChild(makeTextRow());
    for (let i = 0; i < 4; i++) $('#metricList').appendChild(makeTextRow());
  }
  renumber();
  showEditor(inline);
}

// 新增选题：把表单挂到「添加新选题」独立分栏内；编辑仍挂回 body 作为弹窗
function showEditor(inline) {
  const modal = $('#editModal');
  if (inline) {
    $('#editHost').appendChild(modal);
    modal.classList.add('inline-panel');
  } else {
    document.body.appendChild(modal);
    modal.classList.remove('inline-panel');
  }
  modal.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function closeEditor() {
  const wasInline = $('#editModal').classList.contains('inline-panel');
  $('#editModal').classList.add('hidden');
  // 从「添加新选题」分栏取消时，切回选题库
  if (wasInline && state.view === 'newtopic') {
    state.view = 'topics';
    $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === 'topics'));
    $('#viewNewtopic').classList.add('hidden');
    $('#viewTopics').classList.remove('hidden');
  }
}

function collectEditor() {
  return {
    title: $('#fTitle').value.trim(),
    summary: $('#fSummary').value.trim(),
    audience: $('#fAudience').value.trim(),
    pipeline: $('#fPipeline').value.trim(),
    scope: $('#fScope').value.trim(),
    category: $('#fCategory').value,
    tags: $('#fTags').value.split(/[,，]/).map(s => s.trim()).filter(Boolean),
    coreWork: $('#fCoreWork').value.trim(),
    risk: $('#fRisk').value.trim(),
    caseNote: $('#fCaseNote').value.trim(),
    features: $$('#featureList .dyn-row').map(r => ({
      name: r.querySelector('.name-in').value.trim(),
      desc: r.querySelector('textarea').value.trim()
    })).filter(f => f.name || f.desc),
    difficulties: $$('#difficultyList .dyn-row textarea').map(t => t.value.trim()).filter(Boolean),
    metrics: $$('#metricList .dyn-row textarea').map(t => t.value.trim()).filter(Boolean)
  };
}

async function runGenerate() {
  const title = $('#genTitle').value.trim() || $('#fTitle').value.trim();
  const hint = $('#genHint').value.trim();
  const msg = $('#genMsg');
  if (!title) { msg.textContent = '请先填写选题名称'; msg.className = 'msg error'; return; }

  $('#genBtn').disabled = true;
  msg.textContent = '正在生成规范化内容…';
  msg.className = 'msg';
  try {
    const res = await api('/api/topics/generate', {
      method: 'POST',
      body: JSON.stringify({ title, hint })
    });
    const d = res.data;

    $('#fTitle').value = d.title;
    $('#fSummary').value = d.summary;
    $('#fAudience').value = d.audience;
    $('#fPipeline').value = d.pipeline;
    $('#fScope').value = d.scope;
    const genCat = d.category && state.categories.includes(d.category)
      ? d.category
      : (state.categories[0] || '综合应用');
    fillCategorySelect(genCat);
    $('#fTags').value = (d.tags || []).join(', ');
    $('#fCoreWork').value = d.coreWork || '';
    $('#fRisk').value = d.risk || '';

    $('#featureList').innerHTML = '';
    $('#difficultyList').innerHTML = '';
    $('#metricList').innerHTML = '';
    (d.features || []).forEach(f => $('#featureList').appendChild(makeFeatureRow(f)));
    (d.difficulties || []).forEach(x => $('#difficultyList').appendChild(makeTextRow(x)));
    (d.metrics || []).forEach(x => $('#metricList').appendChild(makeTextRow(x)));
    renumber();

    const via = res.method === 'llm' ? `大模型（${res.model}）` : '内置模板';
    const warn = res.note ? ` 注意：${res.note}` : '';
    msg.textContent = `已通过${via}生成规范化内容，请检查并修订后再保存。${warn}`;
    msg.className = res.method === 'llm' ? 'msg ok' : 'msg error';
  } catch (err) {
    msg.textContent = err.message;
    msg.className = 'msg error';
  } finally {
    $('#genBtn').disabled = false;
  }
}

async function saveTopic() {
  const data = collectEditor();
  const msg = $('#editMsg');
  if (!data.title) { msg.textContent = '请填写选题名称'; msg.className = 'msg error'; return; }

  try {
    if (state.editingId) {
      await api(`/api/topics/${state.editingId}`, { method: 'PUT', body: JSON.stringify(data) });
      toast('选题已更新');
    } else {
      await api('/api/topics', { method: 'POST', body: JSON.stringify({ ...data, genMethod: 'editor' }) });
      toast('选题已新增');
    }
    closeEditor();
    await refresh();
  } catch (err) {
    msg.textContent = err.message;
    msg.className = 'msg error';
  }
}

// ---------- 交互绑定 ----------
function initApp() {
  $$('.nav-btn').forEach(btn => btn.addEventListener('click', () => {
    state.view = btn.dataset.view;
    $$('.nav-btn').forEach(b => b.classList.toggle('active', b === btn));
    $('#viewTopics').classList.toggle('hidden', state.view !== 'topics');
    $('#viewNewtopic').classList.toggle('hidden', state.view !== 'newtopic');
    $('#viewMine').classList.toggle('hidden', state.view !== 'mine');
    $('#viewBoard').classList.toggle('hidden', state.view !== 'board');
    $('#viewSettings').classList.toggle('hidden', state.view !== 'settings');
    if (state.view === 'newtopic') openEditor(null, true);
    if (state.view === 'mine') renderMine();
    if (state.view === 'board') renderBoard();
    if (state.view === 'settings') { loadLlmConfig(); renderCategoryManage(); }
  }));

  ['#searchInput', '#categoryFilter', '#onlyMine'].forEach(sel => {
    $(sel).addEventListener('input', renderTopics);
    $(sel).addEventListener('change', renderTopics);
  });

  // 全局事件委托
  document.addEventListener('click', async (e) => {
    const openEl = e.target.closest('[data-open]');
    if (openEl) { openDetail(openEl.dataset.open); return; }

    const toggleEl = e.target.closest('[data-toggle]');
    if (toggleEl) {
      const id = Number(toggleEl.dataset.toggle);
      const selected = myPriorityOf(id) === null;
      try {
        await api('/api/preferences/toggle', {
          method: 'POST',
          body: JSON.stringify({ topicId: id, selected })
        });
        await refresh();
        if (!$('#detailModal').classList.contains('hidden')) openDetail(id);
        toast(selected ? '已加入志愿' : '已移出志愿');
      } catch (err) { toast(err.message); }
      return;
    }

    const upEl = e.target.closest('[data-up]');
    if (upEl) {
      const i = Number(upEl.dataset.up);
      const ids = state.prefs.map(p => p.topicId);
      [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
      await saveOrder(ids);
      return;
    }

    const downEl = e.target.closest('[data-down]');
    if (downEl) {
      const i = Number(downEl.dataset.down);
      const ids = state.prefs.map(p => p.topicId);
      [ids[i + 1], ids[i]] = [ids[i], ids[i + 1]];
      await saveOrder(ids);
      return;
    }

    const editEl = e.target.closest('[data-edit]');
    if (editEl) {
      const t = state.topics.find(x => x.id === Number(editEl.dataset.edit));
      $('#detailModal').classList.add('hidden');
      if (t) openEditor(t);
      return;
    }

    const delEl = e.target.closest('[data-delete]');
    if (delEl) {
      const id = Number(delEl.dataset.delete);
      if (!confirm('确定删除这个选题吗？相关志愿记录也会一并删除。')) return;
      try {
        await api(`/api/topics/${id}`, { method: 'DELETE' });
        $('#detailModal').classList.add('hidden');
        await refresh();
        toast('选题已删除');
      } catch (err) { toast(err.message); }
      return;
    }

    const catRenameEl = e.target.closest('[data-cat-rename]');
    if (catRenameEl) {
      const old = catRenameEl.dataset.catRename;
      const name = prompt(`将类别「${old}」重命名为：`, old);
      if (name === null) return;
      try {
        await api(`/api/categories/${encodeURIComponent(old)}`, {
          method: 'PUT', body: JSON.stringify({ name })
        });
        await refresh();
        renderCategoryManage();
        $('#categoryMsg').textContent = '类别已重命名';
        $('#categoryMsg').className = 'msg ok';
      } catch (err) {
        $('#categoryMsg').textContent = err.message;
        $('#categoryMsg').className = 'msg error';
      }
      return;
    }

    const catDelEl = e.target.closest('[data-cat-delete]');
    if (catDelEl) {
      const name = catDelEl.dataset.catDelete;
      if (!confirm(`确定删除类别「${name}」吗？`)) return;
      try {
        await api(`/api/categories/${encodeURIComponent(name)}`, { method: 'DELETE' });
        await refresh();
        renderCategoryManage();
        $('#categoryMsg').textContent = '类别已删除';
        $('#categoryMsg').className = 'msg ok';
      } catch (err) {
        $('#categoryMsg').textContent = err.message;
        $('#categoryMsg').className = 'msg error';
      }
      return;
    }

    const closeEl = e.target.closest('[data-close]');
    if (closeEl) {
      const id = closeEl.dataset.close;
      if (id === 'editModal') closeEditor();
      else $('#' + id).classList.add('hidden');
      return;
    }

    if (e.target.classList.contains('modal') && !e.target.classList.contains('inline-panel')) e.target.classList.add('hidden');
  });

  $('#addFeature').addEventListener('click', () => { $('#featureList').appendChild(makeFeatureRow()); renumber(); });
  $('#addDifficulty').addEventListener('click', () => { $('#difficultyList').appendChild(makeTextRow()); renumber(); });
  $('#addMetric').addEventListener('click', () => { $('#metricList').appendChild(makeTextRow()); renumber(); });
  $('#genBtn').addEventListener('click', runGenerate);
  $('#saveTopicBtn').addEventListener('click', saveTopic);
  $('#saveLlmBtn').addEventListener('click', saveLlmConfig);
  $('#resetLlmBtn').addEventListener('click', resetLlmConfig);

  // 编辑弹窗内联新增类别（管理员）
  $('#addCategoryInline').addEventListener('click', async () => {
    const input = $('#newCategoryInput');
    const name = input.value.trim();
    if (!name) { toast('请输入类别名称'); return; }
    try {
      const res = await api('/api/categories', { method: 'POST', body: JSON.stringify({ name }) });
      state.categories = res.categories.map(c => c.name);
      fillCategorySelect(name);
      input.value = '';
      toast('类别已新增');
    } catch (err) { toast(err.message); }
  });

  // 设置页类别管理：新增
  $('#addCategoryBtn').addEventListener('click', async () => {
    const input = $('#newCategoryName');
    const name = input.value.trim();
    if (!name) { toast('请输入类别名称'); return; }
    try {
      await api('/api/categories', { method: 'POST', body: JSON.stringify({ name }) });
      input.value = '';
      await refresh();
      renderCategoryManage();
      $('#categoryMsg').textContent = '类别已新增';
      $('#categoryMsg').className = 'msg ok';
    } catch (err) {
      $('#categoryMsg').textContent = err.message;
      $('#categoryMsg').className = 'msg error';
    }
  });
}

function renderCategoryManage() {
  const card = $('#categoryManageCard');
  if (!card) return;
  const isAdmin = Boolean(state.user && state.user.isAdmin);
  card.classList.toggle('hidden', !isAdmin);
  if (!isAdmin) return;
  const list = $('#categoryManageList');
  list.innerHTML = state.categories.length
    ? state.categories.map(c => `
        <div class="category-manage-row">
          <span class="chip cat-chip">${esc(c)}</span>
          <span class="cat-actions">
            <button class="btn ghost xs" data-cat-rename="${esc(c)}">重命名</button>
            <button class="btn ghost xs danger-text" data-cat-delete="${esc(c)}">删除</button>
          </span>
        </div>`).join('')
    : '<span class="hint">暂无类别</span>';
}

function renderLlmStatus(c) {
  const box = $('#llmStatus');
  if (!box) return;
  const srcLabel = c.source === 'user'
    ? '你的自定义配置'
    : (c.source === 'env' ? '系统环境变量配置' : '系统内置默认（DeepSeek）');
  const state = c.enabled && c.hasKey ? '已启用' : '未启用，将使用模板降级生成';
  box.innerHTML = `
    <div class="llm-status-row">
      <span class="chip ${c.source === 'user' ? 'own' : 'new'}">当前使用：${srcLabel}</span>
      <span class="hint">${esc(c.model || '')} · ${esc(c.baseUrl || '')} · ${state}</span>
    </div>
    <div class="hint">${c.hasCustom
      ? '你已保存自己的接口配置，生成时优先使用你的 Key。点击「恢复默认」可改回系统内置接口。'
      : '你尚未配置自己的接口，生成时使用系统内置的默认接口。填写下方表单并保存后，将改用你自己的 Key。'}</div>
  `;
}

async function loadLlmConfig() {
  try {
    const c = await api('/api/llm-config');
    renderLlmStatus(c);
    const custom = c.custom;
    $('#llmEnabled').checked = custom ? custom.enabled : c.enabled;
    $('#llmBaseUrl').value = (custom && custom.baseUrl) || c.baseUrl || '';
    $('#llmModel').value = (custom && custom.model) || c.model || '';
    $('#llmBaseUrl').placeholder = (c.defaults && c.defaults.baseUrl) || 'https://api.deepseek.com/v1';
    $('#llmModel').placeholder = (c.defaults && c.defaults.model) || 'deepseek-chat';
    $('#llmApiKey').value = '';
    $('#llmApiKey').placeholder = c.hasCustom ? '已保存，留空则保持不变' : '填写你自己的 API Key';
    $('#resetLlmBtn').disabled = !c.hasCustom;
  } catch { /* 未登录时忽略 */ }
}

async function saveLlmConfig() {
  const msg = $('#llmMsg');
  try {
    await api('/api/llm-config', {
      method: 'PUT',
      body: JSON.stringify({
        enabled: $('#llmEnabled').checked,
        baseUrl: $('#llmBaseUrl').value.trim(),
        model: $('#llmModel').value.trim(),
        apiKey: $('#llmApiKey').value.trim() || undefined
      })
    });
    msg.textContent = '配置已保存，你的账号将使用该接口';
    msg.className = 'msg ok';
    await loadLlmConfig();
  } catch (err) {
    msg.textContent = err.message;
    msg.className = 'msg error';
  }
}

async function resetLlmConfig() {
  const msg = $('#llmMsg');
  try {
    await api('/api/llm-config', {
      method: 'PUT',
      body: JSON.stringify({ reset: true })
    });
    msg.textContent = '已恢复默认，将使用系统内置接口';
    msg.className = 'msg ok';
    await loadLlmConfig();
  } catch (err) {
    msg.textContent = err.message;
    msg.className = 'msg error';
  }
}

// ---------- 启动 ----------
(async function boot() {
  initAuth();
  initApp();
  try {
    const { user } = await api('/api/auth/me');
    if (user) { state.user = user; await enterApp(); }
    else showAuth();
  } catch { showAuth(); }
})();
