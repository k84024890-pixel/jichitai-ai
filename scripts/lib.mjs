// 収集と検査で共通に使う処理
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const DATA = process.env.DATA_DIR || path.join(ROOT, 'site', 'data');
export const WORK = process.env.WORK_DIR || path.join(ROOT, 'work');

export const TAGS = ['新サービス', '導入事例', '実証実験', '公募', '制度・ガイドライン', '調査'];
export const ISSUERS = ['自治体', '国', '企業・団体', '報道'];
export const KINDS = ['実証', '予定'];

export const nowJST = (d = new Date()) => d.toLocaleString('sv-SE', { timeZone: 'Asia/Tokyo' }).replace(' ', 'T') + '+09:00';
export const todayJST = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export const monthEnd = d => (d && d.length === 7 ? d + '-31' : d || '');

export async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT' && fallback !== undefined) return fallback; throw e; }
}
export async function writeJSON(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value, null, 1) + '\n', 'utf8');
}
export async function loadReports() {
  const dir = path.join(DATA, 'reports');
  const names = await readdir(dir).catch(() => []);
  const out = {};
  for (const n of names.filter(n => /^\d{4}-\d\d-\d\d\.json$/.test(n)).sort()) out[n.slice(0, 10)] = await readJSON(path.join(dir, n));
  return out;
}

// ---- 値の整形（決めた項目だけを残し、長さと形式をそろえる） ----
export const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
export const strs = (v, n, max) => (Array.isArray(v) ? v.map(x => str(x, max)).filter(Boolean).slice(0, n) : []);
export const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
export const date = v => (isDate(v) ? v : '');
export const dateOrMonth = v => (isDate(v) || (typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)) ? v : '');
export function safeUrl(v) {
  let u; try { u = new URL(v); } catch { return ''; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
  if (!/^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) || /\.(local|internal|localhost|test|invalid)$/i.test(u.hostname)) return '';
  if (/(^|\.)(news\.google\.com|google\.com|google\.co\.jp|bing\.com)$/i.test(u.hostname)) return ''; // 検索結果・転送用URLは載せない
  u.hash = '';
  return u.href.length <= 500 ? u.href : '';
}

export function cleanItem(x) {
  const i = {
    title: str(x?.title, 160), short: str(x?.short, 45), published: date(x?.published), source: str(x?.source, 60), url: safeUrl(x?.url),
    org: str(x?.org, 60), tag: TAGS.includes(x?.tag) ? x.tag : '', issuer: ISSUERS.includes(x?.issuer) ? x.issuer : '',
    effect: str(x?.effect, 80), summary: str(x?.summary, 260),
  };
  if (!i.title || !i.published || !i.url || !i.tag || !i.summary) return null;
  if (str(x.product, 40)) i.product = str(x.product, 40);
  if ([1, 2, 3].includes(x.pick)) i.pick = x.pick;
  if (i.tag === '公募') i.bid = { deadline: date(x.bid?.deadline), budget: str(x.bid?.budget, 60), scope: str(x.bid?.scope, 140) };
  return i;
}
export function cleanService(x) {
  const s = {
    name: str(x?.name, 50), vendor: str(x?.vendor, 60), announced: date(x?.announced), task: str(x?.task, 80), features: str(x?.features, 160),
    pricing: str(x?.pricing, 140), form: str(x?.form, 80), lgwan: str(x?.lgwan, 40), url: safeUrl(x?.url),
    updates: (Array.isArray(x?.updates) ? x.updates : []).map(u => ({ date: date(u?.date), text: str(u?.text, 50), url: safeUrl(u?.url) })).filter(u => u.date && u.text && u.url).slice(0, 8),
  };
  return s.name && s.url && s.announced ? s : null;
}
export function cleanEvent(x) {
  const e = {
    id: str(x?.id, 60).toLowerCase().replace(/[^a-z0-9-]/g, '-'), org: str(x?.org, 60), kind: KINDS.includes(x?.kind) ? x.kind : '実証', what: str(x?.what, 80),
    start: dateOrMonth(x?.start), end: dateOrMonth(x?.end), check: str(x?.check, 100), url: safeUrl(x?.url),
    result: str(x?.result, 200), resultDate: date(x?.resultDate), resultUrl: safeUrl(x?.resultUrl),
  };
  return e.id && e.what && e.url && (e.start || e.end) ? e : null;
}

// 認証情報らしい文字列が混じったら、公開せずに止める
export const SECRET = /(sk-ant-[a-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.)/;

// ---- 原文との照合 ----
const norm = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function titleScore(title, pageText) {
  const t = norm(title), p = norm(pageText);
  if (t.length < 4) return p.includes(t) ? 1 : 0;
  let hit = 0, n = 0;
  for (let i = 0; i + 4 <= t.length; i++) { n++; if (p.includes(t.slice(i, i + 4))) hit++; }
  return hit / n;
}
export function hasDate(d, pageText) {
  const [y, m, dd] = d.split('-'), M = +m, D = +dd, t = pageText.normalize('NFKC').replace(/\s+/g, '');
  const forms = [`${y}年${M}月${D}日`, `${y}年${m}月${dd}日`, `令和${y - 2018}年${M}月${D}日`, `${y}-${m}-${dd}`, `${y}/${m}/${dd}`, `${y}/${M}/${D}`, `${y}.${m}.${dd}`, `${y}.${M}.${D}`, `${y}${m}${dd}`];
  return forms.some(f => t.includes(f));
}

export function decodeHtml(buf, contentType = '') {
  const headText = new TextDecoder('latin1').decode(buf.slice(0, 4096));
  const cs = (/charset=["']?([\w-]+)/i.exec(contentType) || /(?:charset|encoding)=["']?([\w-]+)/i.exec(headText) || [])[1] || 'utf-8';
  let t; try { t = new TextDecoder(cs).decode(buf); } catch { t = new TextDecoder('utf-8').decode(buf); }
  return t.replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch { return ''; } }).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
}

// ---- フィードの読み取り（RSS・RDF・Atom 共通） ----
export function parseFeed(xml) {
  const tag = (b, names) => { for (const n of names) { const m = new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i').exec(b); if (m) return m[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ').trim(); } return ''; };
  return [...xml.matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi)].map(([b]) => {
    let url = tag(b, ['link']) || (/<link[^>]*href=["']([^"']+)/i.exec(b) || [])[1] || '';
    try { const u = new URL(url); if (/(^|\.)bing\.com$/i.test(u.hostname)) url = u.searchParams.get('url') || ''; } catch { url = ''; }
    const d = new Date(tag(b, ['pubDate', 'dc:date', 'published', 'updated']));
    return { title: str(tag(b, ['title']), 160), url: safeUrl(url), date: isNaN(d) ? '' : todayJST(d), text: str(tag(b, ['description', 'summary', 'content']), 200) };
  }).filter(x => x.title && x.url);
}

// ---- 画面用のまとめ ----
export function buildIndex(reports, today) {
  const dates = Object.keys(reports).sort().reverse(), seen = new Set(), bids = [], services = new Map();
  for (const d of dates) {
    for (const i of reports[d].items || []) {
      if (i.tag !== '公募' || seen.has(i.url)) continue;
      seen.add(i.url);
      if (i.bid?.deadline ? i.bid.deadline >= today : daysBetween(i.published, today) <= 30) bids.push(i);
    }
    for (const s of reports[d].services || []) {
      const base = services.get(s.name);
      if (!base) services.set(s.name, { ...s, updates: [...(s.updates || [])] });
      else for (const u of s.updates || []) if (!base.updates.some(x => x.url === u.url)) base.updates.push(u);
    }
  }
  const list = [...services.values()].sort((a, b) => b.announced.localeCompare(a.announced)).slice(0, 60);
  for (const s of list) s.updates = s.updates.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
  return { dates, bids, services: list };
}
export function buildArchives(reports) {
  const m = {};
  for (const d of Object.keys(reports).sort()) (m[d.slice(0, 7)] ??= { reports: {} }).reports[d] = reports[d];
  return m;
}
