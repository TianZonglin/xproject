// 选题规范化生成器
// 策略：优先调用 OpenAI 兼容的大模型接口；未配置或失败时降级为"结构模板 + 相似选题改写"。
// 两种方式都强制输出统一结构：8 项功能 / 3 项难点 / 4 项指标。

import { PRESET_TOPICS, STRUCTURE_SPEC } from './seed.js';
import { guessCategory } from './db.js';

const FEATURE_STAGES = [
  '输入接入', '核心处理', '智能分析', '结果呈现',
  '人工干预', '规则校验', '输出导出', '统计评测'
];

// ---------- 相似度计算：字符二元组 Jaccard ----------
function bigrams(s) {
  const t = String(s || '').toLowerCase().replace(/\s+/g, '');
  const set = new Set();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  return set;
}

function similarity(a, b) {
  const A = bigrams(a), B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export function findSimilarTopics(text, topN = 3) {
  return PRESET_TOPICS
    .map(t => ({
      topic: t,
      score: Math.max(
        similarity(text, t.title),
        0.6 * similarity(text, t.title + ' ' + t.summary),
        0.5 * similarity(text, t.title + ' ' + t.tags.join(' '))
      )
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topN);
}

// ---------- 结构校验与修复 ----------
export function normalizeAndValidate(raw) {
  const errors = [];
  const out = {
    title: String(raw.title || '').trim(),
    summary: String(raw.summary || '').trim(),
    audience: String(raw.audience || '').trim(),
    features: [],
    pipeline: String(raw.pipeline || '').trim(),
    difficulties: [],
    metrics: [],
    scope: String(raw.scope || '').trim(),
    difficulty: STRUCTURE_SPEC.difficultyLevels.includes(raw.difficulty) ? raw.difficulty : '中',
    category: String(raw.category || '').trim() || guessCategory(String(raw.title || '')),
    coreWork: String(raw.coreWork || '').trim(),
    risk: String(raw.risk || '').trim(),
    tags: Array.isArray(raw.tags) ? raw.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 6) : []
  };

  const pick = (arr, n, label) => {
    const list = (Array.isArray(arr) ? arr : [])
      .map(x => {
        if (x && typeof x === 'object') {
          const name = String(x.name || '').trim();
          const desc = String(x.desc || '').trim();
          return name ? { name, desc } : { name: '', desc };
        }
        const s = String(x || '').trim();
        return { name: '', desc: s };
      })
      .filter(x => x.name || x.desc);

    if (list.length === 0) { errors.push(`${label}为空`); return list; }
    if (list.length > n) { errors.push(`${label}超出 ${n} 项，已截断`); return list.slice(0, n); }
    if (list.length < n) errors.push(`${label}不足 ${n} 项（当前 ${list.length} 项）`);
    return list;
  };

  out.features = pick(raw.features, STRUCTURE_SPEC.featureCount, '核心功能');
  out.difficulties = pick(raw.difficulties, STRUCTURE_SPEC.difficultyCount, '关键难点').map(x => x.desc || x.name);
  out.metrics = pick(raw.metrics, STRUCTURE_SPEC.metricCount, '评估指标').map(x => x.desc || x.name);

  if (!out.title) errors.push('缺少选题名称');
  if (!out.summary) errors.push('缺少一句话定位');
  if (!out.pipeline) errors.push('缺少技术路线');
  if (!out.scope) errors.push('缺少学生应完成内容');

  out.structureErrors = errors;
  out.isComplete = errors.length === 0;
  return out;
}

// ---------- 降级生成：按选题名生成通用骨架 ----------
// 不照搬预置选题的具体内容（避免张冠李戴），只复用其结构与难度定位。
// 功能名由选题名关键词推导，描述留为需人工补充的引导语。
const KEYWORD_STAGES = [
  { keys: ['解析', '识别', '抽取', '提取', '采集', '抓取', '导入'], name: '数据接入与解析' },
  { keys: ['生成', '创作', '设计', '自动', '智能', '合成'], name: '核心生成与处理' },
  { keys: ['图谱', '知识', '诊断', '分析', '匹配', '推荐', '预测'], name: '知识建模与分析' },
  { keys: ['可视化', '看板', '展示', '呈现', '视频', '动画', '页面'], name: '结果呈现与交互' },
  { keys: ['校对', '审', '校验', '检查', '评测', '监测', '预警'], name: '规则校验与质检' },
  { keys: ['批注', '编辑', '修改', '重绘', '人工', '协同'], name: '人工干预与修订' },
  { keys: ['导出', '发布', '分享', '下载', '输出', '对接'], name: '输出导出与对接' },
  { keys: ['统计', '效果', '指标', '排行', '反馈', '优化'], name: '统计评测与反馈' }
];

// 通用骨架顺序作为保底；关键词命中只用于"替换"同位阶段，不额外新增，避免同义重复
const STAGE_ORDER = [
  '数据接入与解析', '核心处理与生成', '智能分析与建模', '结果呈现与交互',
  '人工干预与修订', '规则校验与质检', '输出导出与对接', '统计评测与反馈'
];

function deriveFeatureNames(title, hint) {
  const text = title + ' ' + (hint || '');
  const hit = KEYWORD_STAGES.filter(s => s.keys.some(k => text.includes(k))).map(s => s.name);
  const names = STAGE_ORDER.slice();
  // 关键词命中的阶段名替换到语义最接近的位置，最多替换 3 项以保持骨架完整
  hit.slice(0, 3).forEach(h => {
    const idx = names.findIndex(n => n.slice(0, 2) === h.slice(0, 2) || h.slice(0, 2) === n.slice(-2));
    if (idx >= 0 && !names.includes(h)) names[idx] = h;
  });
  return names;
}

function templateFallback(title, hint) {
  const query = title + ' ' + (hint || '');
  const similar = findSimilarTopics(query, 2);
  const base = similar[0].topic;

  const names = deriveFeatureNames(title, hint);
  const features = names.map((name, i) => ({
    name,
    desc: `【待补充】围绕「${title}」说明本环节的输入、处理动作与输出结果（第 ${i + 1} 项）。`
  }));

  const merged = {
    title,
    summary: `围绕「${title}」构建一套可运行的系统${hint ? '，' + hint.replace(/[。.]$/, '') : ''}，并提供可量化的评测结果。`,
    audience: `【待补充】明确该系统的目标用户群体，如：相关业务人员、教师、学生或研究人员。`,
    features,
    pipeline: `需求与数据接入 → 核心处理（${title}）→ 结果呈现 → 人工修订 → 规则校验 → 输出导出 → 统计评测`,
    difficulties: [
      `「${title}」的核心算法或模型效果难以保证，需明确技术选型与备选方案。`,
      '数据获取与质量保障：需明确数据来源、规模与合规边界。',
      '评测指标设计：缺少公开基准时需自建测试集并说明其代表性。'
    ],
    metrics: [
      `核心任务准确率（需自建标注集，计算 P/R/F1 或等价量化指标）。`,
      '系统整体可用性：核心任务完成率与用户满意度（对照人工基线）。',
      '单次处理耗时与资源成本。',
      '人工修订比例或修改轮次（越低越好）。'
    ],
    scope: `【待补充】明确学生应完成的边界：${base ? `可参照「${base.title}」的做法——${base.scope}` : '建议先做最小可用版本，再扩展功能。'}`,
    difficulty: base ? base.difficulty : '中',
    category: base ? (base.category || guessCategory(title)) : guessCategory(title),
    coreWork: '核心算法 + 系统实现',
    risk: '数据与评测',
    tags: ['待完善']
  };

  return {
    data: normalizeAndValidate(merged),
    method: 'template',
    similar: similar.map(s => ({ title: s.topic.title, score: Number(s.score.toFixed(3)) })),
    note: '未配置大模型接口，已生成结构骨架（含 8 项功能 / 3 项难点 / 4 项指标）。功能描述与目标用户标为【待补充】，请人工填写；或在「设置」中配置大模型接口以获得完整内容。'
  };
}

// ---------- 大模型生成 ----------
const SYSTEM_PROMPT = `你是毕业设计选题规范化助手。用户给出一个选题名称和可选的补充说明，你要输出严格符合统一结构的 JSON。

结构要求（必须严格遵守数量）：
- title: 选题名称
- summary: 一句话定位，直白说明这个系统是什么、给谁用、干什么（40-80字）
- audience: 目标用户（顿号分隔）
- features: 核心功能，必须恰好 8 项，每项为 {"name":"功能名","desc":"一句说明"}。顺序按"输入接入→核心处理→智能分析→结果呈现→人工干预→规则校验→输出导出→统计评测"组织
- pipeline: 技术路线，一条箭头链，5-7 个环节，用 " → " 分隔
- difficulties: 关键难点，必须恰好 3 项，每项为字符串，选最致命的三个
- metrics: 评估指标，必须恰好 4 项，每项为字符串，第 1 项必须是可自动计算的量化指标
- scope: 学生应完成的内容范围建议，一句话
- difficulty: 难度，只能是 "低"、"中"、"中高"、"高" 之一
- category: 选题类别，从这些里选最贴切的一个：文档解析、知识图谱、可视化、音视频制作、Agent 智能体、增强现实、出版监测、综合应用
- coreWork: 核心工作量（8字以内）
- risk: 主要风险（8字以内）
- tags: 2-4 个标签

要求：面向学生毕设，功能要能落地，不写空话；不编造不存在的开源项目；涉及开源模型时只写广为人知的（如 BERT、ResNet、YOLO、Whisper、Stable Diffusion、MusicGen、OXR 等）。
只输出 JSON，不要任何解释文字或代码块标记。`;

function extractJson(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) s = s.slice(first, last + 1);
  return JSON.parse(s);
}

async function llmGenerate(title, hint, cfg) {
  const similar = findSimilarTopics(title + ' ' + (hint || ''), 2)
    .map(s => s.topic.title);

  const userPrompt = `选题名称：${title}
${hint ? '补充说明：' + hint + '\n' : ''}参考的相似预置选题（仅供结构参考，不要照抄）：${similar.join('、') || '无'}

请输出符合结构的 JSON。`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs || 60000);

  try {
    const res = await fetch(cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({
        model: cfg.model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.4,
        response_format: { type: 'json_object' }
      }),
      signal: controller.signal
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`接口返回 ${res.status}: ${detail.slice(0, 300)}`);
    }
    const json = await res.json();
    const content = json?.choices?.[0]?.message?.content;
    if (!content) throw new Error('接口返回内容为空');

    const parsed = extractJson(content);
    return {
      data: normalizeAndValidate({ ...parsed, title: parsed.title || title }),
      method: 'llm',
      model: cfg.model,
      similar: similar.map(t => ({ title: t }))
    };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- 对外入口 ----------
export async function generateTopicSpec(title, hint, llmConfig) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('请先填写选题名称');

  if (llmConfig && llmConfig.enabled && llmConfig.apiKey && llmConfig.baseUrl && llmConfig.model) {
    try {
      const r = await llmGenerate(cleanTitle, hint, llmConfig);
      return r;
    } catch (err) {
      const fb = templateFallback(cleanTitle, hint);
      fb.note = `大模型生成失败（${err.message}），已降级为模板生成，请人工修订。`;
      fb.llmError = err.message;
      return fb;
    }
  }
  return templateFallback(cleanTitle, hint);
}
