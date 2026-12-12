// 毕设预选平台服务端：原生 http，无第三方依赖
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  db, createUser, getUserByUsername, getUserById, publicUser, verifyPassword,
  createSession, getSessionUser, deleteSession,
  listTopics, getTopic, insertTopic, updateTopic, deleteTopic, titleExists,
  getUserPreferences, togglePreference, setPreferenceOrder, getStats, seedIfEmpty,
  getAvatarPool, isAdminUser,
  getUserLlmSetting, saveUserLlmSetting, clearUserLlmSetting,
  listCategories, addCategory, renameCategory, deleteCategory, guessCategory,
  listComments, insertComment
} from './lib/db.js';
import { generateTopicSpec, normalizeAndValidate } from './lib/generator.js';
import { avatarDataUri, avatarName } from './lib/avatar.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 8910);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

// ---------- LLM 配置 ----------
// 优先级：用户自定义配置 > 环境变量 > 内置默认（DeepSeek）
// 内置默认 Key 仅保存在服务端，不会通过接口返回给前端。
const LLM_BUILTIN = {
  enabled: true,
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: 'sk-cbd22846193e4a51af7bb5058275ae14',
  model: 'deepseek-chat'
};

const LLM_ENV = {
  enabled: Boolean(process.env.LLM_API_KEY),
  baseUrl: process.env.LLM_BASE_URL || LLM_BUILTIN.baseUrl,
  apiKey: process.env.LLM_API_KEY || LLM_BUILTIN.apiKey,
  model: process.env.LLM_MODEL || LLM_BUILTIN.model
};

const LLM_DEFAULT = process.env.LLM_API_KEY ? LLM_ENV : LLM_BUILTIN;

// 解析某位用户实际生效的配置：用户自定义优先，否则用系统默认
function resolveLlmConfig(userId) {
  const custom = getUserLlmSetting(userId);
  if (custom && custom.apiKey) {
    return {
      enabled: custom.enabled,
      baseUrl: custom.baseUrl || LLM_DEFAULT.baseUrl,
      apiKey: custom.apiKey,
      model: custom.model || LLM_DEFAULT.model,
      source: 'user'
    };
  }
  return { ...LLM_DEFAULT, source: process.env.LLM_API_KEY ? 'env' : 'builtin' };
}

// ---------- 工具 ----------
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  raw.split(';').forEach(part => {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  });
  return out;
}

function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > maxBytes) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

function currentUser(req) {
  const token = parseCookies(req).sid;
  return getSessionUser(token);
}

function requireUser(req, res) {
  const u = currentUser(req);
  if (!u) { sendJson(res, 401, { error: '请先登录' }); return null; }
  return u;
}

// 仅「管理员」可执行（选题编辑、删除等写操作）
function requireAdmin(req, res) {
  const u = requireUser(req, res);
  if (!u) return null;
  if (!isAdminUser(u)) {
    sendJson(res, 403, { error: '仅管理员可编辑选题' });
    return null;
  }
  return u;
}

// ---------- 路由 ----------
const routes = [];
function route(method, pattern, handler) {
  const keys = [];
  const regex = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, regex, keys, handler });
}

// 健康检查
route('GET', '/api/health', (req, res) => {
  sendJson(res, 200, {
    ok: true,
    llm: { enabled: LLM_DEFAULT.enabled, baseUrl: LLM_DEFAULT.baseUrl, model: LLM_DEFAULT.model },
    users: Number(db.prepare('SELECT COUNT(*) c FROM users').get().c),
    topics: Number(db.prepare('SELECT COUNT(*) c FROM topics').get().c)
  });
});

// 认证
// 头像池：10 款中性漫画人脸，注册页据此预览「你将获得的头像」
route('GET', '/api/avatars', (req, res) => {
  const pool = getAvatarPool();
  sendJson(res, 200, {
    ...pool,
    nextAvatar: {
      key: pool.nextKey,
      name: avatarName(pool.nextKey),
      dataUri: avatarDataUri(pool.nextKey)
    }
  });
});

route('POST', '/api/auth/register', async (req, res) => {
  const body = await readBody(req);
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  const displayName = String(body.displayName || '').trim() || username;

  if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]{2,20}$/.test(username)) {
    return sendJson(res, 400, { error: '用户名需为 2-20 位字母、数字、下划线或中文' });
  }
  if (password.length < 6) return sendJson(res, 400, { error: '密码至少 6 位' });
  if (getUserByUsername(username)) return sendJson(res, 409, { error: '该用户名已被注册' });

  const user = createUser({ username, password, displayName });
  const { token, expires } = createSession(user.id);
  res.setHeader('Set-Cookie', `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor((expires - Date.now()) / 1000)}`);
  sendJson(res, 201, { user: publicUser(user) });
});

route('POST', '/api/auth/login', async (req, res) => {
  const body = await readBody(req);
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  const row = getUserByUsername(username);
  if (!row || !verifyPassword(password, row.password_hash, row.salt)) {
    return sendJson(res, 401, { error: '用户名或密码错误' });
  }
  const { token, expires } = createSession(row.id);
  res.setHeader('Set-Cookie', `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor((expires - Date.now()) / 1000)}`);
  sendJson(res, 200, { user: publicUser(getUserById(row.id)) });
});

route('POST', '/api/auth/logout', (req, res) => {
  deleteSession(parseCookies(req).sid);
  res.setHeader('Set-Cookie', 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  sendJson(res, 200, { ok: true });
});

route('GET', '/api/auth/me', (req, res) => {
  const u = currentUser(req);
  sendJson(res, 200, { user: u ? publicUser(u) : null });
});

// 类别选项（全局共享；读取需登录，增改删仅管理员）
route('GET', '/api/categories', (req, res) => {
  if (!requireUser(req, res)) return;
  sendJson(res, 200, { categories: listCategories() });
});

route('POST', '/api/categories', async (req, res) => {
  const u = requireAdmin(req, res);
  if (!u) return;
  const body = await readBody(req);
  const result = addCategory(body.name);
  sendJson(res, result.ok ? 201 : 400, result.ok
    ? { category: result.name, categories: listCategories() }
    : { error: result.error });
});

route('PUT', '/api/categories/:name', async (req, res, params) => {
  const u = requireAdmin(req, res);
  if (!u) return;
  const body = await readBody(req);
  const result = renameCategory(decodeURIComponent(params.name), body.name);
  sendJson(res, result.ok ? 200 : 400, result.ok
    ? { category: result.name, categories: listCategories() }
    : { error: result.error });
});

route('DELETE', '/api/categories/:name', (req, res, params) => {
  const u = requireAdmin(req, res);
  if (!u) return;
  const result = deleteCategory(decodeURIComponent(params.name));
  sendJson(res, result.ok ? 200 : 400, result.ok
    ? { categories: listCategories() }
    : { error: result.error });
});

// 选题
route('GET', '/api/topics', (req, res) => {
  const u = currentUser(req);
  sendJson(res, 200, { topics: listTopics(u ? u.id : null) });
});

route('GET', '/api/topics/:id', (req, res, params) => {
  const u = currentUser(req);
  const t = getTopic(Number(params.id), u ? u.id : null);
  if (!t) return sendJson(res, 404, { error: '选题不存在' });
  sendJson(res, 200, { topic: t });
});

// 自动生成规范化内容
route('POST', '/api/topics/generate', async (req, res) => {
  const u = requireUser(req, res);
  if (!u) return;
  const body = await readBody(req);
  try {
    const result = await generateTopicSpec(body.title, body.hint, resolveLlmConfig(u.id));
    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, 400, { error: err.message || '生成失败' });
  }
});

// 写入选题时解析类别：管理员可新增类别选项，普通用户只能用已有类别
function resolveCategoryForWrite(data, user) {
  const name = String(data.category || '').trim();
  if (!name) { data.category = guessCategory(data.title); return { ok: true }; }
  const known = listCategories().some(c => c.name === name);
  if (known) { data.category = name; return { ok: true }; }
  if (isAdminUser(user)) {
    const r = addCategory(name);
    if (!r.ok) return { ok: false, error: r.error };
    data.category = name;
    return { ok: true };
  }
  return { ok: false, error: `类别「${name}」不存在，请联系管理员新增后再选择` };
}

// 新增选题
route('POST', '/api/topics', async (req, res) => {
  const u = requireUser(req, res);
  if (!u) return;
  const body = await readBody(req);
  const data = normalizeAndValidate(body);
  if (!data.title) return sendJson(res, 400, { error: '请填写选题名称' });
  if (titleExists(data.title)) return sendJson(res, 409, { error: '已有同名选题，请换一个名称或编辑原选题' });
  const cr = resolveCategoryForWrite(data, u);
  if (!cr.ok) return sendJson(res, 400, { error: cr.error });

  const topic = insertTopic(data, u.id, {
    source: 'user',
    genMethod: body.genMethod || 'manual',
    isComplete: data.isComplete
  });
  sendJson(res, 201, { topic });
});

// 编辑选题（仅管理员）
route('PUT', '/api/topics/:id', async (req, res, params) => {
  const u = requireAdmin(req, res);
  if (!u) return;
  const id = Number(params.id);
  const existing = getTopic(id, u.id);
  if (!existing) return sendJson(res, 404, { error: '选题不存在' });

  const body = await readBody(req);
  const data = normalizeAndValidate({ ...body, title: body.title || existing.title });
  if (titleExists(data.title, id)) return sendJson(res, 409, { error: '已有同名选题' });
  const cr = resolveCategoryForWrite(data, u);
  if (!cr.ok) return sendJson(res, 400, { error: cr.error });

  const topic = updateTopic(id, data, u.id);
  sendJson(res, 200, { topic });
});

// 删除选题（仅管理员）
route('DELETE', '/api/topics/:id', (req, res, params) => {
  const u = requireAdmin(req, res);
  if (!u) return;
  const id = Number(params.id);
  const existing = getTopic(id, u.id);
  if (!existing) return sendJson(res, 404, { error: '选题不存在' });
  if (existing.source === 'preset') return sendJson(res, 403, { error: '预置选题不可删除，可以编辑修订' });
  deleteTopic(id);
  sendJson(res, 200, { ok: true });
});

// 评论：读取需登录；发表需登录
route('GET', '/api/comments/:topicId', (req, res, params) => {
  if (!requireUser(req, res)) return;
  const topicId = Number(params.topicId);
  if (!getTopic(topicId)) return sendJson(res, 404, { error: '选题不存在' });
  sendJson(res, 200, { comments: listComments(topicId) });
});

route('POST', '/api/comments', async (req, res) => {
  const u = requireUser(req, res);
  if (!u) return;
  const body = await readBody(req);
  const topicId = Number(body.topicId);
  if (!getTopic(topicId, u.id)) return sendJson(res, 404, { error: '选题不存在' });
  const result = insertComment(topicId, u.id, body.content);
  if (!result.ok) return sendJson(res, 400, { error: result.error });
  sendJson(res, 201, { comments: listComments(topicId) });
});

// 志愿
route('GET', '/api/preferences', (req, res) => {
  const u = requireUser(req, res);
  if (!u) return;
  sendJson(res, 200, { preferences: getUserPreferences(u.id) });
});

route('POST', '/api/preferences/toggle', async (req, res) => {
  const u = requireUser(req, res);
  if (!u) return;
  const body = await readBody(req);
  const topicId = Number(body.topicId);
  const topic = getTopic(topicId, u.id);
  if (!topic) return sendJson(res, 404, { error: '选题不存在' });

  // 自建课题仅创建者本人可选；管理员创建的课题视为公共选题，所有人可选
  const isOwn = topic.source === 'user' && topic.createdBy === u.id;
  if (topic.source === 'user' && !isOwn && !topic.creatorIsAdmin) {
    return sendJson(res, 403, { error: '这是他人自建的课题，不能加入志愿' });
  }

  const result = togglePreference(u.id, topicId, Boolean(body.selected));
  sendJson(res, 200, { ...result, preferences: getUserPreferences(u.id) });
});

route('PUT', '/api/preferences/order', async (req, res) => {
  const u = requireUser(req, res);
  if (!u) return;
  const body = await readBody(req);
  if (!Array.isArray(body.orderedTopicIds)) return sendJson(res, 400, { error: '参数格式错误' });
  sendJson(res, 200, { preferences: setPreferenceOrder(u.id, body.orderedTopicIds) });
});

// 统计
route('GET', '/api/stats', (req, res) => {
  requireUser(req, res);
  sendJson(res, 200, getStats());
});

// LLM 配置：每位用户可保存自己的接口配置；未配置时使用系统内置默认（DeepSeek）
// 注意：任何接口都不会把 API Key 返回给前端。
route('GET', '/api/llm-config', (req, res) => {
  const u = requireUser(req, res);
  if (!u) return;
  const custom = getUserLlmSetting(u.id);
  const effective = resolveLlmConfig(u.id);
  sendJson(res, 200, {
    // 当前生效配置（Key 只给是否已配置的标记）
    enabled: effective.enabled,
    baseUrl: effective.baseUrl,
    model: effective.model,
    hasKey: Boolean(effective.apiKey),
    source: effective.source,            // builtin | env | user
    // 用户自定义配置（用于回填表单）
    hasCustom: Boolean(custom && custom.apiKey),
    custom: custom && custom.apiKey
      ? { enabled: custom.enabled, baseUrl: custom.baseUrl, model: custom.model }
      : null,
    // 系统默认（用于表单占位提示）
    defaults: { baseUrl: LLM_DEFAULT.baseUrl, model: LLM_DEFAULT.model }
  });
});

route('PUT', '/api/llm-config', async (req, res) => {
  const u = requireUser(req, res);
  if (!u) return;
  const body = await readBody(req);

  // 恢复默认：清空该用户的自定义配置
  if (body.reset) {
    clearUserLlmSetting(u.id);
    const eff = resolveLlmConfig(u.id);
    return sendJson(res, 200, { ok: true, reset: true, source: eff.source, enabled: eff.enabled, hasKey: Boolean(eff.apiKey) });
  }

  const prev = getUserLlmSetting(u.id);
  const apiKey = body.apiKey === undefined || String(body.apiKey).trim() === ''
    ? (prev ? prev.apiKey : '')
    : String(body.apiKey).trim();

  if (!apiKey) {
    return sendJson(res, 400, { error: '请填写 API Key；如需使用系统默认配置，请点击「恢复默认」' });
  }

  const saved = saveUserLlmSetting(u.id, {
    enabled: Boolean(body.enabled),
    baseUrl: String(body.baseUrl || LLM_DEFAULT.baseUrl).trim(),
    apiKey,
    model: String(body.model || LLM_DEFAULT.model).trim()
  });

  sendJson(res, 200, {
    ok: true,
    source: 'user',
    enabled: saved.enabled,
    hasKey: Boolean(saved.apiKey),
    baseUrl: saved.baseUrl,
    model: saved.model
  });
});

// ---------- 静态文件 ----------
function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  rel = decodeURIComponent(rel);
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(filePath, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not Found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(buf);
  });
}

// ---------- 服务器 ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);

  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = pathname.match(r.regex);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
    try {
      await r.handler(req, res, params);
    } catch (err) {
      console.error('[API error]', req.method, pathname, err);
      if (!res.headersSent) sendJson(res, 500, { error: err.message || '服务器内部错误' });
    }
    return;
  }
  sendJson(res, 404, { error: '接口不存在' });
});

const seedResult = seedIfEmpty();
server.listen(PORT, HOST, () => {
  console.log(`毕设预选平台已启动: http://localhost:${PORT}`);
  console.log(`选题数: ${seedResult.count}${seedResult.seeded ? '（首次播种）' : ''}`);
  console.log(`大模型生成: 默认 ${LLM_DEFAULT.model}（${LLM_DEFAULT.baseUrl}），用户可在设置页覆盖`);
});
