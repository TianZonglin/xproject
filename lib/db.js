// 数据库层：node:sqlite（Node 22 内置，无第三方依赖）
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PRESET_TOPICS } from './seed.js';
import { avatarDataUri, avatarName, baseAvatarList, AVATAR_COUNT } from './avatar.js';

const DATA_DIR = path.join(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'thesis.sqlite');

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  avatar TEXT NOT NULL,
  avatar_key INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'student',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  audience TEXT NOT NULL DEFAULT '',
  features TEXT NOT NULL DEFAULT '[]',
  pipeline TEXT NOT NULL DEFAULT '',
  difficulties TEXT NOT NULL DEFAULT '[]',
  metrics TEXT NOT NULL DEFAULT '[]',
  scope TEXT NOT NULL DEFAULT '',
  difficulty TEXT NOT NULL DEFAULT '中',
  category TEXT NOT NULL DEFAULT '',
  core_work TEXT NOT NULL DEFAULT '',
  risk TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  case_note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'preset',
  gen_method TEXT NOT NULL DEFAULT '',
  is_complete INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS preferences (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  priority INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, topic_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pref_user ON preferences(user_id, priority);
CREATE INDEX IF NOT EXISTS idx_pref_topic ON preferences(topic_id);
CREATE INDEX IF NOT EXISTS idx_session_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS categories (
  name TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS llm_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,
  base_url TEXT NOT NULL DEFAULT '',
  api_key TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comment_topic ON comments(topic_id, created_at);
`);

// 旧库迁移：补 avatar_key 列
try {
  db.exec('ALTER TABLE users ADD COLUMN avatar_key INTEGER NOT NULL DEFAULT 0');
} catch { /* 列已存在 */ }

// 旧库迁移：补 category 列
try {
  db.exec("ALTER TABLE topics ADD COLUMN category TEXT NOT NULL DEFAULT ''");
} catch { /* 列已存在 */ }

// 类别：按标题关键词归类，作为全局共享类别选项
const CATEGORY_RULES = [
  { name: '增强现实', keys: ['增强现实', 'AR'] },
  { name: '知识图谱', keys: ['知识图谱', '谱系图谱', '人物志'] },
  { name: '可视化', keys: ['可视化', '舆图', '时空', '行迹'] },
  { name: '音视频制作', keys: ['视频', '歌曲', 'BGM', '点读', '视频化'] },
  { name: 'Agent 智能体', keys: ['Agent', '智能体', 'Harness'] },
  { name: '文档解析', keys: ['文档解析', '排版', '封面', '考试', 'OCR'] },
  { name: '出版监测', keys: ['监测', '热点', '匹配', '仿真'] }
];
export function guessCategory(title = '') {
  for (const rule of CATEGORY_RULES) {
    if (rule.keys.some(k => title.includes(k))) return rule.name;
  }
  return '综合应用';
}

// 初始化全局类别选项：仅在首次初始化（categories 表为空且无初始化标记）时写入默认类别
// 之后管理员删除的类别不会因为服务重启/重新发布而重新出现
{
  const seeded = db.prepare("SELECT value FROM meta WHERE key = 'categories_seeded'").get();
  if (!seeded) {
    const count = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c;
    if (count === 0) {
      const defaults = [...new Set(CATEGORY_RULES.map(r => r.name).concat('综合应用'))];
      const ins = db.prepare('INSERT OR IGNORE INTO categories (name, created_at) VALUES (?, ?)');
      const now = new Date().toISOString();
      defaults.forEach(name => ins.run(name, now));
    }
    db.prepare("INSERT INTO meta (key, value) VALUES ('categories_seeded', '1')").run();
  }
}

// 存量选题按标题补齐类别
{
  const rows = db.prepare("SELECT id, title FROM topics WHERE category = '' OR category IS NULL").all();
  const upd = db.prepare('UPDATE topics SET category = ? WHERE id = ?');
  rows.forEach(r => upd.run(guessCategory(r.title), r.id));
}

// 存量用户（未分配 key 的旧头像）按注册顺序重新指派漫画人脸
{
  const legacy = db.prepare('SELECT id FROM users WHERE avatar_key = 0 ORDER BY id ASC').all();
  if (legacy.length) {
    const used = new Set(
      db.prepare('SELECT avatar_key FROM users WHERE avatar_key > 0').all().map(r => Number(r.avatar_key))
    );
    const upd = db.prepare('UPDATE users SET avatar_key = ?, avatar = ? WHERE id = ?');
    let key = 1;
    for (const u of legacy) {
      while (used.has(key)) key++;
      used.add(key);
      upd.run(key, avatarDataUri(key), u.id);
    }
  }
}

// ---------- 密码 ----------
export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password, hash, salt) {
  const candidate = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(hash, 'hex'));
}

// ---------- 用户 ----------
// 管理员判定：用户名或显示名为「管理员」
export const ADMIN_NAME = '管理员';

export function isAdminUser(u) {
  if (!u) return false;
  return u.username === ADMIN_NAME || u.display_name === ADMIN_NAME;
}

// 排除管理员的 SQL 片段（管理员不参与选题数据呈现）
const NOT_ADMIN = `NOT IN (SELECT id FROM users WHERE username = '${ADMIN_NAME}' OR display_name = '${ADMIN_NAME}')`;

// 头像指派：前 10 位注册用户各得一款基础人脸（互不相同）；
// 超过 10 人后进入配色变体，仍保证任意两人头像不同。
function nextAvatarKey() {
  const used = new Set(
    db.prepare('SELECT avatar_key FROM users WHERE avatar_key > 0').all().map(r => Number(r.avatar_key))
  );
  for (let key = 1; key <= AVATAR_COUNT; key++) {
    if (!used.has(key)) return key;
  }
  let key = AVATAR_COUNT + 1;
  while (used.has(key)) key++;
  return key;
}

export function createUser({ username, password, displayName, role = 'student' }) {
  const { hash, salt } = hashPassword(password);
  const avatarKey = nextAvatarKey();
  const avatar = avatarDataUri(avatarKey);
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO users (username, display_name, password_hash, salt, avatar, avatar_key, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const info = stmt.run(username, displayName || username, hash, salt, avatar, avatarKey, role, now);
  return getUserById(Number(info.lastInsertRowid));
}

// 头像池状态：10 款基础人脸 + 各款占用情况
export function getAvatarPool() {
  const usedRows = db.prepare('SELECT avatar_key, display_name FROM users WHERE avatar_key > 0').all();
  const takenBy = new Map(usedRows.map(r => [Number(r.avatar_key), r.display_name]));
  const list = baseAvatarList().map(a => ({
    baseId: a.baseId,
    name: a.name,
    dataUri: a.dataUri,
    taken: takenBy.has(a.baseId),
    takenBy: takenBy.get(a.baseId) || null
  }));
  return {
    avatars: list,
    total: AVATAR_COUNT,
    used: usedRows.length,
    remaining: list.filter(a => !a.taken).length,
    nextKey: nextAvatarKey()
  };
}

export function getUserByUsername(username) {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username);
}

export function getUserById(id) {
  return db.prepare('SELECT id, username, display_name, avatar, avatar_key, role, created_at FROM users WHERE id = ?').get(id);
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    avatar: u.avatar,
    avatarKey: Number(u.avatar_key || 0),
    avatarName: u.avatar_key ? avatarName(u.avatar_key) : '',
    role: u.role,
    isAdmin: isAdminUser(u),
    createdAt: u.created_at
  };
}

// ---------- 会话 ----------
const SESSION_TTL = 1000 * 60 * 60 * 24 * 14; // 14 天

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + SESSION_TTL;
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
  return { token, expires };
}

export function getSessionUser(token) {
  if (!token) return null;
  const row = db.prepare('SELECT token, user_id, expires_at FROM sessions WHERE token = ?').get(token);
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return getUserById(row.user_id);
}

export function deleteSession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

// ---------- 用户自定义大模型配置（按用户保存，未配置时使用系统默认） ----------
export function getUserLlmSetting(userId) {
  if (!userId) return null;
  const row = db.prepare('SELECT enabled, base_url, api_key, model FROM llm_settings WHERE user_id = ?').get(userId);
  if (!row) return null;
  return {
    enabled: Boolean(row.enabled),
    baseUrl: row.base_url || '',
    apiKey: row.api_key || '',
    model: row.model || ''
  };
}

export function saveUserLlmSetting(userId, { enabled, baseUrl, apiKey, model }) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO llm_settings (user_id, enabled, base_url, api_key, model, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       enabled = excluded.enabled,
       base_url = excluded.base_url,
       api_key = excluded.api_key,
       model = excluded.model,
       updated_at = excluded.updated_at`
  ).run(userId, enabled ? 1 : 0, baseUrl || '', apiKey || '', model || '', now);
  return getUserLlmSetting(userId);
}

export function clearUserLlmSetting(userId) {
  if (!userId) return;
  db.prepare('DELETE FROM llm_settings WHERE user_id = ?').run(userId);
}

// ---------- 选题 ----------
function parseJson(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}

export function rowToTopic(row) {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    audience: row.audience,
    features: parseJson(row.features, []),
    pipeline: row.pipeline,
    difficulties: parseJson(row.difficulties, []),
    metrics: parseJson(row.metrics, []),
    scope: row.scope,
    difficulty: row.difficulty,
    category: row.category || guessCategory(row.title),
    coreWork: row.core_work,
    risk: row.risk,
    tags: parseJson(row.tags, []),
    caseNote: row.case_note,
    source: row.source,
    genMethod: row.gen_method,
    isComplete: Boolean(row.is_complete),
    createdBy: row.created_by,
    creatorName: row.creator_name || null,
    creatorIsAdmin: Boolean(
      row.creator_username === ADMIN_NAME || row.creator_name === ADMIN_NAME
    ),
    createdAt: row.created_at,
    preferCount: Number(row.prefer_count || 0),
    preferUsers: row.prefer_users ? parseJson(row.prefer_users, []) : [],
    myPriority: row.my_priority == null ? null : Number(row.my_priority)
  };
}

const TOPIC_SELECT = `
SELECT t.*, u.display_name AS creator_name, u.username AS creator_username,
  (SELECT COUNT(*) FROM preferences p JOIN users pu2 ON pu2.id = p.user_id
     WHERE p.topic_id = t.id AND pu2.id ${NOT_ADMIN}) AS prefer_count,
  (SELECT json_group_array(json_object('userId', p.user_id, 'displayName', pu.display_name, 'username', pu.username, 'avatar', pu.avatar, 'priority', p.priority))
     FROM preferences p JOIN users pu ON pu.id = p.user_id
     WHERE p.topic_id = t.id AND pu.id ${NOT_ADMIN}) AS prefer_users,
  (SELECT p2.priority FROM preferences p2 WHERE p2.topic_id = t.id AND p2.user_id = :viewerId) AS my_priority
FROM topics t
LEFT JOIN users u ON u.id = t.created_by
`;

export function listTopics(viewerId = null) {
  const rows = db.prepare(`${TOPIC_SELECT} ORDER BY t.id ASC`).all({ viewerId });
  return rows.map(rowToTopic);
}

export function getTopic(id, viewerId = null) {
  const row = db.prepare(`${TOPIC_SELECT} WHERE t.id = :id`).get({ id, viewerId });
  return row ? rowToTopic(row) : null;
}

export function insertTopic(data, userId, meta = {}) {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO topics (title, summary, audience, features, pipeline, difficulties, metrics, scope,
                        difficulty, category, core_work, risk, tags, case_note, source, gen_method, is_complete, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    data.title,
    data.summary || '',
    data.audience || '',
    JSON.stringify(data.features || []),
    data.pipeline || '',
    JSON.stringify(data.difficulties || []),
    JSON.stringify(data.metrics || []),
    data.scope || '',
    data.difficulty || '中',
    data.category || guessCategory(data.title),
    data.coreWork || '',
    data.risk || '',
    JSON.stringify(data.tags || []),
    data.caseNote || '',
    meta.source || 'user',
    meta.genMethod || '',
    meta.isComplete === false ? 0 : 1,
    userId ?? null,
    now
  );
  return getTopic(Number(info.lastInsertRowid), userId ?? null);
}

export function updateTopic(id, data, viewerId = null) {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE topics SET title=?, summary=?, audience=?, features=?, pipeline=?, difficulties=?, metrics=?, scope=?,
      difficulty=?, category=?, core_work=?, risk=?, tags=?, case_note=?, is_complete=?
    WHERE id=?
  `).run(
    data.title,
    data.summary || '',
    data.audience || '',
    JSON.stringify(data.features || []),
    data.pipeline || '',
    JSON.stringify(data.difficulties || []),
    JSON.stringify(data.metrics || []),
    data.scope || '',
    data.difficulty || '中',
    data.category || guessCategory(data.title),
    data.coreWork || '',
    data.risk || '',
    JSON.stringify(data.tags || []),
    data.caseNote || '',
    data.isComplete === false ? 0 : 1,
    id
  );
  return getTopic(id, viewerId);
}

export function deleteTopic(id) {
  db.prepare('DELETE FROM topics WHERE id = ?').run(id);
}

export function titleExists(title, excludeId = null) {
  const row = excludeId
    ? db.prepare('SELECT id FROM topics WHERE title = ? AND id != ?').get(title, excludeId)
    : db.prepare('SELECT id FROM topics WHERE title = ?').get(title);
  return Boolean(row);
}

// ---------- 类别（全局共享，仅管理员可编辑） ----------
export function listCategories() {
  return db.prepare('SELECT name, created_at FROM categories ORDER BY rowid ASC').all()
    .map(r => ({ name: r.name, createdAt: r.created_at }));
}

export function addCategory(name) {
  const clean = String(name || '').trim();
  if (!clean) return { ok: false, error: '类别名称不能为空' };
  const exists = db.prepare('SELECT name FROM categories WHERE name = ?').get(clean);
  if (exists) return { ok: false, error: '该类别已存在' };
  db.prepare('INSERT INTO categories (name, created_at) VALUES (?, ?)')
    .run(clean, new Date().toISOString());
  return { ok: true, name: clean };
}

export function renameCategory(oldName, newName) {
  const clean = String(newName || '').trim();
  if (!clean) return { ok: false, error: '类别名称不能为空' };
  const old = db.prepare('SELECT name FROM categories WHERE name = ?').get(oldName);
  if (!old) return { ok: false, error: '原类别不存在' };
  if (oldName === clean) return { ok: true, name: clean };
  const dup = db.prepare('SELECT name FROM categories WHERE name = ?').get(clean);
  if (dup) return { ok: false, error: '该类别已存在' };
  const tx = db.prepare('UPDATE categories SET name = ? WHERE name = ?');
  const up = db.prepare('UPDATE topics SET category = ? WHERE category = ?');
  db.exec('BEGIN');
  try {
    tx.run(clean, oldName);
    up.run(clean, oldName);
    db.exec('COMMIT');
    return { ok: true, name: clean };
  } catch (e) {
    db.exec('ROLLBACK');
    return { ok: false, error: '修改失败' };
  }
}

export function deleteCategory(name) {
  const used = db.prepare('SELECT COUNT(*) AS c FROM topics WHERE category = ?').get(name).c;
  if (used > 0) return { ok: false, error: `仍有 ${used} 个选题使用该类别，请先修改这些选题` };
  db.prepare('DELETE FROM categories WHERE name = ?').run(name);
  return { ok: true };
}

// ---------- 志愿（多对多 + 优先度） ----------
export function getUserPreferences(userId) {
  const rows = db.prepare(`
    SELECT p.topic_id, p.priority, t.title, t.summary, t.difficulty, t.category, t.core_work, t.risk, t.tags, t.source
    FROM preferences p JOIN topics t ON t.id = p.topic_id
    WHERE p.user_id = ? ORDER BY p.priority ASC
  `).all(userId);
  return rows.map(r => ({
    topicId: r.topic_id,
    priority: r.priority,
    title: r.title,
    summary: r.summary,
    difficulty: r.difficulty,
    category: r.category || guessCategory(r.title),
    coreWork: r.core_work,
    risk: r.risk,
    tags: parseJson(r.tags, []),
    source: r.source
  }));
}

export function togglePreference(userId, topicId, want) {
  const exists = db.prepare('SELECT priority FROM preferences WHERE user_id=? AND topic_id=?').get(userId, topicId);
  if (want && !exists) {
    const max = db.prepare('SELECT COALESCE(MAX(priority), 0) AS m FROM preferences WHERE user_id=?').get(userId);
    db.prepare('INSERT INTO preferences (user_id, topic_id, priority, created_at) VALUES (?, ?, ?, ?)')
      .run(userId, topicId, Number(max.m) + 1, new Date().toISOString());
    return { selected: true, priority: Number(max.m) + 1 };
  }
  if (!want && exists) {
    db.prepare('DELETE FROM preferences WHERE user_id=? AND topic_id=?').run(userId, topicId);
    resequence(userId);
    return { selected: false, priority: null };
  }
  return { selected: Boolean(exists), priority: exists ? Number(exists.priority) : null };
}

function resequence(userId) {
  const rows = db.prepare('SELECT topic_id FROM preferences WHERE user_id=? ORDER BY priority ASC').all(userId);
  const stmt = db.prepare('UPDATE preferences SET priority=? WHERE user_id=? AND topic_id=?');
  rows.forEach((r, i) => stmt.run(i + 1, userId, r.topic_id));
}

export function setPreferenceOrder(userId, orderedTopicIds) {
  const current = db.prepare('SELECT topic_id FROM preferences WHERE user_id=? ORDER BY priority ASC').all(userId)
    .map(r => Number(r.topic_id));
  const wanted = orderedTopicIds.map(Number).filter(id => current.includes(id));
  // 未出现在列表里的保持原有相对顺序追加在末尾
  const rest = current.filter(id => !wanted.includes(id));
  const final = [...wanted, ...rest];
  const stmt = db.prepare('UPDATE preferences SET priority=? WHERE user_id=? AND topic_id=?');
  final.forEach((tid, i) => stmt.run(i + 1, userId, tid));
  return getUserPreferences(userId);
}

// ---------- 统计（管理员不参与数据呈现） ----------
export function getStats() {
  const topics = db.prepare('SELECT id, title, category FROM topics ORDER BY id').all();
  const users = db.prepare(
    `SELECT id, username, display_name, avatar FROM users WHERE id ${NOT_ADMIN} ORDER BY id`
  ).all();
  const prefs = db.prepare(
    `SELECT p.user_id, p.topic_id, p.priority FROM preferences p
     JOIN users u ON u.id = p.user_id
     WHERE u.id ${NOT_ADMIN}
     ORDER BY p.user_id, p.priority`
  ).all();

  const matrix = {};
  prefs.forEach(p => { matrix[`${p.user_id}_${p.topic_id}`] = Number(p.priority); });

  return {
    topics: topics.map(t => ({
      id: t.id,
      title: t.title,
      category: t.category || guessCategory(t.title),
      preferCount: prefs.filter(p => p.topic_id === t.id).length
    })),
    users: users.map(u => ({
      id: u.id,
      username: u.username,
      displayName: u.display_name,
      avatar: u.avatar,
      count: prefs.filter(p => p.user_id === u.id).length
    })),
    matrix,
    totalPreferences: prefs.length
  };
}

// ---------- 评论 ----------
export function listComments(topicId) {
  const rows = db.prepare(`
    SELECT c.id, c.content, c.created_at, u.username, u.display_name, u.avatar
    FROM comments c JOIN users u ON u.id = c.user_id
    WHERE c.topic_id = ? ORDER BY c.created_at ASC, c.id ASC
  `).all(topicId);
  return rows.map(r => ({
    id: r.id,
    content: r.content,
    createdAt: r.created_at,
    username: r.username,
    displayName: r.display_name,
    avatar: r.avatar
  }));
}

export function insertComment(topicId, userId, content) {
  const clean = String(content || '').trim().slice(0, 1000);
  if (!clean) return { ok: false, error: '评论内容不能为空' };
  const info = db.prepare(
    'INSERT INTO comments (topic_id, user_id, content, created_at) VALUES (?, ?, ?, ?)'
  ).run(topicId, userId, clean, new Date().toISOString());
  return { ok: true, id: Number(info.lastInsertRowid) };
}

// ---------- 种子 ----------
export function seedIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM topics').get().c;
  if (Number(count) > 0) return { seeded: false, count: Number(count) };
  for (const t of PRESET_TOPICS) {
    insertTopic(t, null, { source: 'preset', genMethod: 'preset', isComplete: true });
  }
  return { seeded: true, count: PRESET_TOPICS.length };
}
