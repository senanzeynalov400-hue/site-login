// Eplay SMP sitesi: statik dosyalar + Microsoft (Xbox/Bedrock) girişi
// Bağımlılık yok, Node 18+ yeterli.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const CLIENT_ID = process.env.MS_CLIENT_ID || '';
const CLIENT_SECRET = process.env.MS_CLIENT_SECRET || '';
const SECRET = process.env.SESSION_SECRET || CLIENT_SECRET || 'degistir-beni';
const BASE_URL = (process.env.BASE_URL || '').replace(/\/$/, '');
const PUBLIC = path.join(__dirname, 'public');
const COOKIE = 'eplay_sess', STATE_COOKIE = 'eplay_state';
const MAX_AGE = 60 * 60 * 24 * 30;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.ogg': 'audio/ogg', '.woff2': 'font/woff2'
};

const b64 = (b) => Buffer.from(b).toString('base64url');
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
function pack(obj) { const v = b64(JSON.stringify(obj)); return v + '.' + sign(v); }
function unpack(tok) {
  if (!tok) return null;
  const [v, sig] = tok.split('.');
  if (!v || !sig) return null;
  const good = sign(v);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try {
    const o = JSON.parse(Buffer.from(v, 'base64url').toString());
    if (o.exp && o.exp < Date.now()) return null;
    return o;
  } catch { return null; }
}
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function origin(req) {
  if (BASE_URL) return BASE_URL;
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return proto + '://' + host;
}
function setCookie(res, req, name, value, maxAge) {
  const secure = origin(req).startsWith('https') ? '; Secure' : '';
  const c = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
  const prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [].concat(prev, c));
}
function redirect(res, url) { res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' }); res.end(); }
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function postJson(url, body, headers) {
  const r = await fetch(url, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json' }, headers || {}),
    body: JSON.stringify(body)
  });
  let data = null;
  try { data = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, data };
}

async function xboxLogin(msAccessToken) {
  const a = await postJson('https://user.auth.xboxlive.com/user/authenticate', {
    Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: 'd=' + msAccessToken },
    RelyingParty: 'http://auth.xboxlive.com', TokenType: 'JWT'
  });
  if (!a.ok) throw new Error('xbl');
  const x = await postJson('https://xsts.auth.xboxlive.com/xsts/authorize', {
    Properties: { SandboxId: 'RETAIL', UserTokens: [a.data.Token] },
    RelyingParty: 'http://xboxlive.com', TokenType: 'JWT'
  });
  if (!x.ok) {
    const e = new Error('xsts'); e.xerr = x.data && x.data.XErr; throw e;
  }
  const claim = x.data.DisplayClaims.xui[0];
  let name = claim.gtg, pic = null;
  try {
    const r = await fetch('https://profile.xboxlive.com/users/me/profile/settings?settings=Gamertag,GameDisplayPicRaw', {
      headers: { Authorization: `XBL3.0 x=${claim.uhs};${x.data.Token}`, 'x-xbl-contract-version': '2', Accept: 'application/json' }
    });
    if (r.ok) {
      const d = await r.json();
      const s = d.profileUsers[0].settings;
      const pi = s.find((i) => i.id === 'GameDisplayPicRaw');
      const gt = s.find((i) => i.id === 'Gamertag');
      if (pi && /^https:\/\//.test(pi.value)) pic = pi.value;
      if (gt && gt.value) name = gt.value;
    }
  } catch {}
  if (!name) throw new Error('xsts');
  return { name, pic };
}

async function handleAuth(req, res, url) {
  const p = url.pathname;

  if (p === '/auth/me') {
    const s = unpack(cookies(req)[COOKIE]);
    return json(res, 200, { user: s ? { name: s.name, pic: s.pic || null } : null });
  }

  if (p === '/auth/logout') {
    setCookie(res, req, COOKIE, '', 0);
    return json(res, 200, { ok: true });
  }

  if (p === '/auth/login') {
    if (!CLIENT_ID || !CLIENT_SECRET) return redirect(res, '/?giris=ayar');
    const state = crypto.randomBytes(16).toString('hex');
    setCookie(res, req, STATE_COOKIE, state, 600);
    const q = new URLSearchParams({
      client_id: CLIENT_ID, response_type: 'code', redirect_uri: origin(req) + '/auth/callback',
      scope: 'XboxLive.signin offline_access', state, prompt: 'select_account'
    });
    return redirect(res, 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?' + q);
  }

  if (p === '/auth/callback') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const saved = cookies(req)[STATE_COOKIE];
    setCookie(res, req, STATE_COOKIE, '', 0);
    if (url.searchParams.get('error')) return redirect(res, '/?giris=iptal');
    if (!code || !state || !saved || state !== saved) return redirect(res, '/?giris=hata');
    try {
      const tr = await fetch('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code, grant_type: 'authorization_code',
          redirect_uri: origin(req) + '/auth/callback', scope: 'XboxLive.signin offline_access'
        })
      });
      const t = await tr.json();
      if (!tr.ok || !t.access_token) return redirect(res, '/?giris=hata');
      const u = await xboxLogin(t.access_token);
      setCookie(res, req, COOKIE, pack({ name: u.name, pic: u.pic, exp: Date.now() + MAX_AGE * 1000 }), MAX_AGE);
      return redirect(res, '/?giris=ok');
    } catch (e) {
      console.error('giris hatasi:', e.message, e.xerr || '');
      return redirect(res, '/?giris=' + (e.message === 'xsts' && e.xerr === 2148916233 ? 'xbox' : 'hata'));
    }
  }

  return json(res, 404, { error: 'yok' });
}

function findIndex() {
  const c = [path.join(PUBLIC, 'index.html'), path.join(__dirname, 'index.html')];
  return c.find((f) => fs.existsSync(f));
}

function serveStatic(req, res, url) {
  const idx = findIndex();
  const sendIndex = () => {
    if (!idx) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('index.html bulunamadi. Dosya public/index.html yerinde olmali.');
    }
    fs.readFile(idx, (e, b) => {
      if (e) { res.writeHead(500); return res.end('Okunamadi'); }
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(b);
    });
  };
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '/index.html' || rel.endsWith('/')) return sendIndex();
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end('Yasak'); }
  fs.readFile(file, (err, buf) => {
    if (err) return sendIndex();
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(buf);
  });
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/auth/')) {
    handleAuth(req, res, url).catch((e) => { console.error(e); json(res, 500, { error: 'sunucu' }); });
  } else {
    serveStatic(req, res, url);
  }
}).listen(PORT, () => console.log('Eplay sitesi calisiyor, port ' + PORT));
