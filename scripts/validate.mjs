// 収集結果を検査し、通ったものだけを site/data に書き込む。
// 使い方: node scripts/validate.mjs          収集結果の検査と反映
//         node scripts/validate.mjs --build  過去データから一覧だけを作り直す
import { appendFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { DATA, WORK, SECRET, nowJST, todayJST, daysBetween, monthEnd, readJSON, writeJSON, loadReports, strs, str, cleanItem, cleanService, cleanEvent, titleScore, hasDate, decodeHtml, buildIndex, buildArchives, safeUrl } from './lib.mjs';

export async function openPage(url) {
  try {
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(25000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; link-checker)', 'Accept-Language': 'ja' } });
    if (!r.ok) { await r.body?.cancel(); return { status: r.status, text: '' }; }
    const type = r.headers.get('content-type') || '', buf = await r.arrayBuffer();
    return { status: r.status, pdf: /pdf/i.test(type), text: /pdf/i.test(type) ? '' : decodeHtml(buf.slice(0, 3e6), type) };
  } catch { return { status: 0, text: '' }; }
}

// 判定: ok＝掲載、それ以外は掲載しない理由
export function judge(page, item, fetchedByClaude) {
  if (page.status === 404 || page.status === 410) return 'ページが存在しない';
  if (page.status < 200 || page.status >= 300) return fetchedByClaude ? 'ok' : 'ページを開けない'; // 自動アクセスを断るサイトは、収集時に開けた記録があれば載せる
  if (page.pdf) return fetchedByClaude ? 'ok' : 'PDFの内容を照合できない';
  if (!item) return 'ok';
  const score = titleScore(item.title, page.text), dated = hasDate(item.published, page.text);
  if (score >= 0.6 || (dated && score >= 0.3)) return 'ok';
  return '表題と公開日が原文と一致しない';
}

async function pool(list, n, fn) {
  const out = new Array(list.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); } }));
  return out;
}

export async function audit({ data, fetched = [] }, reports, oldEvents, today, open = openPage) {
  const log = [], seenBefore = new Set(Object.entries(reports).filter(([d]) => d !== today).flatMap(([, r]) => r.items.map(i => i.url)));
  const read = new Set(fetched.map(safeUrl)), cache = new Map();
  const page = url => { if (!cache.has(url)) cache.set(url, open(url)); return cache.get(url); };
  const drop = (what, why) => { log.push(`除外：${why}：${what}`); return false; };

  const used = new Set();
  let items = (Array.isArray(data.items) ? data.items : []).slice(0, 30).map(x => cleanItem(x) || (drop(str(x?.title, 60) || '（表題なし）', '必要な項目が足りない'), null)).filter(Boolean).filter(i => {
    if (seenBefore.has(i.url) || used.has(i.url)) return drop(i.title, '掲載済み');
    used.add(i.url);
    const age = daysBetween(i.published, today);
    if (age < 0) return drop(i.title, '公開日が未来');
    if (i.tag === '公募' ? (i.bid.deadline && i.bid.deadline < today) || age > 120 : age > 30) return drop(i.title, '古い、または締切済み');
    return true;
  });
  const verdicts = await pool(items, 4, async i => judge(await page(i.url), i, read.has(i.url)));
  items = items.filter((i, k) => verdicts[k] === 'ok' || drop(i.title, verdicts[k])).slice(0, 20);

  const linkOk = async url => url && judge(await page(url), null, read.has(url)) === 'ok';
  const services = [];
  for (const s of (Array.isArray(data.services) ? data.services : []).map(cleanService).filter(Boolean).slice(0, 10)) {
    if (!(await linkOk(s.url))) { drop(s.name, 'サービスのページを開けない'); continue; }
    const ups = []; for (const u of s.updates) if (await linkOk(u.url)) ups.push(u);
    services.push({ ...s, updates: ups });
  }

  const events = new Map(oldEvents.map(e => [e.id, e]));
  for (const e of (Array.isArray(data.events) ? data.events : []).map(cleanEvent).filter(Boolean).slice(0, 20)) {
    const old = events.get(e.id);
    if (e.result && !(e.resultUrl && e.resultDate && e.resultDate <= today && (await linkOk(e.resultUrl)))) { drop(e.what, '結果の一次ソースを確認できない'); e.result = e.resultUrl = e.resultDate = ''; }
    if (old) { if (e.result && !old.result) events.set(e.id, { ...old, result: e.result, resultUrl: e.resultUrl, resultDate: e.resultDate }); continue; }
    if (monthEnd(e.end || e.start) < today && !e.result) { drop(e.what, '終了済みの予定'); continue; }
    if (await linkOk(e.url)) events.set(e.id, e); else drop(e.what, '予定のページを開けない');
  }
  const keep = [...events.values()].filter(e => (e.result ? daysBetween(e.resultDate, today) <= 90 : daysBetween(monthEnd(e.end || e.start).replace(/-31$/, '-28'), today) <= 180));
  return { items, services, events: keep, log };
}

// 同じ日に2回以上更新したときは統合する
export function mergeReport(old, data, items, services, today) {
  const texts = { summary: strs(data.summary, 3, 160), weekly: strs(data.weekly, 3, 160), topics: strs(data.topics, 3, 60), insights: strs(data.insights, 3, 160) };
  const note = str(data.note, 400);
  if (!old) return { date: today, ...texts, note, items: ranked(items, []), services };
  const urls = new Set(old.items.map(i => i.url)), fresh = items.filter(i => !urls.has(i.url)), names = new Set(services.map(s => s.name));
  const base = fresh.length ? Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v.length ? v : old[k]])) : { summary: old.summary, weekly: old.weekly, topics: old.topics, insights: old.insights };
  return { date: today, ...base, note, items: ranked(fresh, old.items), services: [...services, ...old.services.filter(s => !names.has(s.name))] };
}
function ranked(fresh, old) { // 注目は1日3件まで
  const all = [...fresh, ...old], top = new Set([...fresh.filter(i => i.pick).sort((a, b) => a.pick - b.pick), ...old.filter(i => i.pick).sort((a, b) => a.pick - b.pick)].slice(0, 3));
  let n = 0; const rank = new Map([...top].map(i => [i, ++n]));
  return all.map(({ pick, ...i }, k) => (rank.has(all[k]) ? { ...i, pick: rank.get(all[k]) } : i));
}

export async function build(reports, today) {
  await writeJSON(path.join(DATA, 'index.json'), buildIndex(reports, today));
  for (const [m, v] of Object.entries(buildArchives(reports))) await writeJSON(path.join(DATA, 'archive', m + '.json'), v);
}

const output = async (k, v) => { if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };

async function main() {
  const today = todayJST(), reports = await loadReports(), statusFile = path.join(DATA, 'status.json'), status = await readJSON(statusFile, {});
  if (process.argv.includes('--build')) { await build(reports, today); console.log('一覧を作り直しました'); return; }
  try {
    const failed = await readJSON(path.join(WORK, 'error.json'), null);
    if (failed) throw Object.assign(new Error(failed.message), { shown: true });
    await access(path.join(WORK, 'raw.json')).catch(() => { throw Object.assign(new Error('収集結果がありません。GitHubの Actions で記録を確認してください。'), { shown: true }); });
    const raw = await readJSON(path.join(WORK, 'raw.json'));
    const eventsFile = path.join(DATA, 'events.json'), old = await readJSON(eventsFile, { items: [] });
    const r = await audit(raw, reports, old.items, today);
    r.log.forEach(l => console.log(l));
    const before = new Set((reports[today]?.items || []).map(i => i.url)), report = mergeReport(reports[today], raw.data, r.items, r.services, today);
    if (!report.summary.length) throw Object.assign(new Error('3行要約が作られませんでした。もう一度更新してください。'), { shown: true });
    if (SECRET.test(JSON.stringify([report, r.events]))) throw Object.assign(new Error('認証情報らしい文字列が含まれていたため、公開を止めました。'), { shown: true });
    reports[today] = report;
    await writeJSON(path.join(DATA, 'reports', today + '.json'), report);
    await writeJSON(eventsFile, { items: r.events });
    await build(reports, today);
    const n = report.items.filter(i => !before.has(i.url)).length, now = nowJST();
    await writeJSON(statusFile, { state: 'done', lastSuccess: now, lastRun: now, message: `新着${n}件` });
    console.log(`完了：新着${n}件、除外${r.log.length}件`);
    await output('ok', 'true');
  } catch (e) {
    console.error(e);
    await writeJSON(statusFile, { ...status, state: 'error', lastRun: nowJST(), message: e.shown ? e.message : '検査の途中で失敗しました。GitHubの Actions で記録を確認してください。' });
    await output('ok', 'false');
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) await main();
