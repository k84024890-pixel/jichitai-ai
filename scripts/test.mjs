// 動作確認。外部には接続しない。 使い方: node scripts/test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanItem, safeUrl, isDate, titleScore, hasDate, buildIndex, buildArchives, SECRET, parseFeed, decodeHtml } from './lib.mjs';
import { audit, judge, mergeReport } from './validate.mjs';
import { parse } from './collect.mjs';
import worker from '../worker/worker.js';

const T = '2026-12-12';
const item = (n, o = {}) => ({ title: `試験市が生成AIの実証${n}を開始`, short: `見出し${n}`, published: '2026-12-11', source: '試験', url: `https://example.com/${n}`, org: '試験市', tag: '実証実験', issuer: '自治体', effect: '検証前', summary: '要約', ...o });
const good = i => ({ status: 200, text: `${i.title} 2026年12月11日` });

test('URL・日付・認証情報の判定', () => {
  assert.equal(safeUrl('https://www.city.example.lg.jp/a#x'), 'https://www.city.example.lg.jp/a');
  for (const u of ['http://example.com', 'javascript:alert(1)', 'https://localhost/', 'https://127.0.0.1/', 'https://a:b@example.com/', 'https://news.google.com/rss/x', 'x']) assert.equal(safeUrl(u), '', u);
  assert.ok(isDate('2026-12-11')); assert.ok(!isDate('2026-02-30')); assert.ok(!isDate('12/11'));
  assert.ok(SECRET.test('sk-ant-' + 'oat01-abcdefgh')); assert.ok(!SECRET.test('令和8年度の実証'));
  assert.equal(cleanItem(item(1, { tag: '不明' })), null);
  assert.ok(hasDate('2026-12-01', '令和8年12月1日')); assert.ok(titleScore('生成AIチャットボット', '全く別の記事') < 0.3);
});

test('原文と合わない記事・古い記事・掲載済みの記事を除外する', async () => {
  const data = { items: [item(1), item(2), item(3), item(4, { published: '2026-12-20' }), item(5, { published: '2026-10-01' }), item(6), item(7), item(1),
    item(8, { tag: '公募', bid: { deadline: '2026-12-01' } }), item(9, { tag: '公募', published: '2026-10-01', bid: { deadline: '2027-01-10' } })] };
  const open = async u => { const n = u.split('/').pop(); return n === '2' ? { status: 404, text: '' } : n === '3' ? { status: 200, text: '別の内容' } : n === '7' ? { status: 403, text: '' } : { status: 200, text: `試験市が生成AIの実証${n}を開始 2026年12月11日` }; };
  const reports = { '2026-12-11': { items: [{ url: 'https://example.com/6' }], services: [] } };
  const r = await audit({ data, fetched: [] }, reports, [], T, open);
  assert.deepEqual(r.items.map(i => i.url.split('/').pop()), ['1', '9']);
  assert.equal(judge({ status: 403 }, item(7), true), 'ok');
  assert.equal(judge({ status: 404 }, item(7), true), 'ページが存在しない');
});

test('予定の追加・結果の反映', async () => {
  const ev = o => ({ id: 'a', org: '試験市', kind: '実証', what: '実証', start: '2026-10-01', end: '2026-12-01', check: '', url: 'https://example.com/e', result: '', resultDate: '', resultUrl: '', ...o });
  const open = async u => ({ status: u.endsWith('/none') ? 404 : 200, text: '' });
  const go = (n, old) => audit({ data: { events: [n] } }, {}, old, T, open).then(r => r.events);
  assert.equal((await go(ev({ result: '完結率60%', resultDate: '2026-12-10', resultUrl: 'https://example.com/r' }), [ev()]))[0].result, '完結率60%');
  assert.equal((await go(ev({ result: '完結率60%', resultDate: '2026-12-10', resultUrl: 'https://example.com/none' }), [ev()]))[0].result, '');
  assert.equal((await go(ev({ id: 'b', end: '2027-03' }), [])).length, 1);
  assert.equal((await go(ev({ id: 'c' }), [])).length, 0);
});

test('同じ日の再更新で、掲載済みの記事と要約を失わない', () => {
  const old = mergeReport(null, { summary: ['旧1', '旧2', '旧3'] }, [item(1, { pick: 1 }), item(2, { pick: 2 })], [], T);
  const none = mergeReport(old, { summary: ['新着なし'], note: '注' }, [], [], T);
  assert.deepEqual(none.summary, old.summary); assert.equal(none.items.length, 2); assert.equal(none.note, '注');
  const more = mergeReport(old, { summary: ['新'] }, [item(3, { pick: 1 }), item(4, { pick: 2 })], [], T);
  assert.equal(more.items.length, 4); assert.equal(more.items.filter(i => i.pick).length, 3); assert.deepEqual(more.summary, ['新']);
});

test('一覧の作成', () => {
  const s = (d, u) => ({ name: '製品A', announced: d, url: 'https://example.com/s', updates: [{ date: d, text: u, url: 'https://example.com/' + u }] });
  const reports = { '2026-11-20': { items: [item(1, { tag: '公募', bid: { deadline: '2026-11-30' } }), item(2, { tag: '公募', bid: { deadline: '2027-01-10' } })], services: [s('2026-11-20', 'x')] }, [T]: { items: [], services: [s(T, 'y')] } };
  const i = buildIndex(reports, T);
  assert.deepEqual(i.dates, [T, '2026-11-20']); assert.deepEqual(i.bids.map(b => b.url), ['https://example.com/2']);
  assert.equal(i.services.length, 1); assert.deepEqual(i.services[0].updates.map(u => u.text), ['y', 'x']);
  assert.deepEqual(Object.keys(buildArchives(reports)), ['2026-11', '2026-12']);
});

test('Claude の出力から、開いたページと結果を取り出す', () => {
  const L = o => JSON.stringify(o), use = (id, url) => L({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'WebFetch', input: { url } }] } }), res = (id, content) => L({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  const p = parse([use('1', 'https://example.com/1'), res('1', '本文'), use('2', 'https://example.com/2'), res('2', 'Not fetched: x'), '壊れた行', L({ type: 'result', structured_output: { items: [] } })].join('\n'));
  assert.deepEqual(p.fetched, ['https://example.com/1']); assert.ok(p.result.structured_output);
});

test('更新ボタンの中継：PIN・間隔・回数制限', async () => {
  const kv = new Map(), real = globalThis.fetch; let runs = [], sent = 0, status = 200;
  const env = { ALLOWED_ORIGIN: 'https://a.github.io', GITHUB_REPO: 'a/b', GITHUB_TOKEN: 'dummy', UPDATE_PIN: 'correct-pin-1', LOCK: { get: async k => (kv.has(k) ? JSON.parse(kv.get(k)) : null), put: async (k, v) => kv.set(k, v), delete: async k => kv.delete(k) } };
  globalThis.fetch = async (u, o) => { if (o?.method === 'POST') { sent++; return new Response(null, { status: 204 }); } return new Response(JSON.stringify({ workflow_runs: runs }), { status }); };
  const run = (pin, origin = env.ALLOWED_ORIGIN, e = env) => worker.fetch(new Request('https://w.workers.dev/run', { method: 'POST', headers: { Origin: origin }, body: JSON.stringify({ pin }) }), e);
  try {
    assert.equal((await run('correct-pin-1', 'https://evil.example')).status, 403);
    assert.equal((await run('correct-pin-1', undefined, { ...env, UPDATE_PIN: '1234' })).status, 500);
    assert.equal((await run('correct-pin-1')).status, 202); assert.equal(sent, 1);
    runs = [{ event: 'workflow_dispatch', status: 'in_progress', created_at: new Date().toISOString() }]; assert.equal((await run('correct-pin-1')).status, 409);
    runs = [{ event: 'schedule', status: 'completed', created_at: new Date().toISOString() }]; assert.equal((await run('correct-pin-1')).status, 429);
    runs = [{ event: 'push', status: 'in_progress', created_at: new Date().toISOString() }]; assert.equal((await run('correct-pin-1')).status, 202); assert.equal(sent, 2);
    status = 401; const bad = await run('correct-pin-1'); assert.equal(bad.status, 502); assert.ok(!(await bad.text()).includes('dummy')); status = 200;
    for (let i = 0; i < 5; i++) assert.equal((await run('x')).status, 401);
    assert.equal((await run('correct-pin-1')).status, 429); assert.equal(sent, 2);
  } finally { globalThis.fetch = real; }
});

test('フィード（RSS・Atom・Bing・Shift_JIS）を読み取る', () => {
  const rss = '<rss><item><title><![CDATA[A市がAI実証]]></title><link>https://example.com/a</link><pubDate>Fri, 11 Dec 2026 23:00:00 GMT</pubDate></item><item><title>B</title><link>http://www.bing.com/news/apiclick.aspx?url=https%3a%2f%2fexample.com%2fb&amp;c=1</link></item></rss>';
  const r = parseFeed(decodeHtml(new TextEncoder().encode(rss)));
  assert.deepEqual(r.map(x => [x.title, x.url, x.date]), [['A市がAI実証', 'https://example.com/a', '2026-12-12'], ['B', 'https://example.com/b', '']]);
  assert.equal(parseFeed('<feed><entry><title>C</title><link href="https://example.com/c"/><updated>2026-12-10T00:00:00Z</updated></entry></feed>')[0].url, 'https://example.com/c');
  const sjis = Uint8Array.from([...'<?xml version="1.0" encoding="Shift_JIS"?><t>'].map(c => c.charCodeAt(0)).concat([0x8e, 0x73]));
  assert.ok(decodeHtml(sjis).endsWith('市'));
});
