// 「今すぐ更新」の中継。PIN を確かめ、正しいときだけ GitHub Actions を起動する。
// 秘密の値（GITHUB_TOKEN・UPDATE_PIN）は Cloudflare に登録し、このファイルには書かない。
const MAX_FAILS = 5;                  // 続けて間違えられる回数
const LOCK_MS = 15 * 60 * 1000;       // 間違えすぎたときに止める時間
const INTERVAL_MS = 30 * 60 * 1000;   // 次に更新できるまでの間隔
const WORKFLOW = 'daily-update.yml';
let recent = { at: 0, body: null };

const reply = (status, body, env) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin',
  },
});

async function samePin(a, b) { // 文字数や一致した位置が処理時間から分からない比べ方
  const h = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

const github = (env, path, init = {}) => fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${WORKFLOW}/${path}`, {
  ...init,
  headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'dashboard-update' },
});

async function latestRuns(env) {
  const r = await github(env, 'runs?per_page=10');
  if (!r.ok) throw new Error('GitHub ' + r.status);
  const runs = (await r.json()).workflow_runs.filter(x => x.event !== 'push');
  return { active: runs.find(x => x.status !== 'completed'), last: runs[0] };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!env.ALLOWED_ORIGIN || !env.GITHUB_REPO || !env.GITHUB_TOKEN || !env.UPDATE_PIN || env.UPDATE_PIN.length < 10 || !env.LOCK)
      return reply(500, { message: '更新ボタンの設定が終わっていません。README の「更新ボタンの設定」を確認してください。' }, { ALLOWED_ORIGIN: env.ALLOWED_ORIGIN || 'null' });
    if (req.headers.get('Origin') !== env.ALLOWED_ORIGIN) return reply(403, { message: 'この場所からは使えません。' }, env);
    if (req.method === 'OPTIONS') return reply(200, {}, env);

    try {
      if (req.method === 'GET' && url.pathname === '/status') {
        if (Date.now() - recent.at > 15000) { // GitHub への問い合わせは15秒に1回まで
          const { active } = await latestRuns(env);
          recent = { at: Date.now(), body: active ? { running: true, startedAt: active.created_at } : { running: false } };
        }
        return reply(200, recent.body, env);
      }

      if (req.method === 'POST' && url.pathname === '/run') {
        const fail = (await env.LOCK.get('fail', 'json')) || { count: 0, until: 0 };
        if (fail.until > Date.now()) return reply(429, { message: 'PINの間違いが続いたため、受付を止めています。15分ほど待ってください。' }, env);
        const text = await req.text();
        let pin = ''; try { if (text.length < 500) pin = String(JSON.parse(text).pin ?? ''); } catch { /* 形式違いは不一致として扱う */ }
        if (!(await samePin(pin, env.UPDATE_PIN))) {
          const count = fail.count + 1, lock = count >= MAX_FAILS;
          await env.LOCK.put('fail', JSON.stringify({ count: lock ? 0 : count, until: lock ? Date.now() + LOCK_MS : 0 }), { expirationTtl: 3600 });
          return reply(401, { message: 'PINが違います。' }, env);
        }
        if (fail.count) await env.LOCK.delete('fail');

        const { active, last } = await latestRuns(env);
        if (active) return reply(409, { message: 'すでに更新中です。完了までお待ちください。' }, env);
        const wait = last ? Date.parse(last.created_at) + INTERVAL_MS - Date.now() : 0;
        if (wait > 0) return reply(429, { message: `前回の更新から30分たっていません。あと${Math.ceil(wait / 60000)}分待ってください。` }, env);
        const r = await github(env, 'dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
        if (!r.ok) throw new Error('GitHub ' + r.status);
        return reply(202, { message: '更新を開始しました。' }, env);
      }
      return reply(404, { message: '対象がありません。' }, env);
    } catch (e) {
      console.error(e.message);
      const auth = /GitHub (401|403|404)/.test(e.message);
      return reply(502, { message: auth ? 'GitHubに接続できません。Cloudflareに登録した GITHUB_TOKEN の期限と権限を確認してください。' : '更新を開始できませんでした。時間をおいてもう一度押してください。' }, env);
    }
  },
};
