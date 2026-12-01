// Eplay SMP sitesi: statik dosyalar + Microsoft (Xbox/Bedrock) girişi
// Azure uygulama kaydı gerekmez: Minecraft'ın kendi (Android) istemci kimliğiyle
// "cihaz kodu" (device code) girişi kullanılır — Acacia projesinin docs/auth.md'sinde
// anlatılan akışın aynısı, web sitesine uyarlanmış hali.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const SECRET = process.env.SESSION_SECRET || 'degistir-beni';
const PUBLIC = path.join(__dirname, 'public');
const COOKIE = 'eplay_sess';
const MAX_AGE = 60 * 60 * 24 * 30;

// Minecraft (Android) istemci kimliği — gophertunnel/acacia'nın da kullandığı,
// herkese açık, resmi Minecraft istemci kimliği. Kendi Azure kaydımız değil.
const MS_CLIENT_ID = '0000000048183522';
const MS_SCOPE = 'service::user.auth.xboxlive.com::MBI_SSL';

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
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => resolve(b));
  });
}

async function postForm(url, params) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params)
  });
  let data = null;
  try { data = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, data };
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

// Xbox hesabı: MSA erişim anahtarından gamertag + profil resmi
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
  if (!x.ok) { const e = new Error('xsts'); e.xerr = x.data && x.data.XErr; throw e; }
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

// Bekleyen cihaz-kodu girişleri: id -> { device_code, interval, expiresAt, done, result }
const pending = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [id, p] of pending) if (p.expiresAt < now) pending.delete(id);
}, 30000).unref();

async function startDeviceLogin() {
  const r = await postForm('https://login.live.com/oauth20_connect.srf', {
    client_id: MS_CLIENT_ID, scope: MS_SCOPE, response_type: 'device_code'
  });
  if (!r.ok || !r.data || !r.data.device_code) throw new Error('baslatilamadi');
  const id = crypto.randomBytes(12).toString('hex');
  pending.set(id, {
    device_code: r.data.device_code,
    interval: Math.max(2, r.data.interval || 5),
    expiresAt: Date.now() + (r.data.expires_in || 900) * 1000,
    done: false, result: null, nextPoll: 0
  });
  return { id, user_code: r.data.user_code, verification_uri: r.data.verification_uri || 'https://www.microsoft.com/link', interval: Math.max(2, r.data.interval || 5), expires_in: r.data.expires_in || 900 };
}

async function pollDeviceLogin(id) {
  const p = pending.get(id);
  if (!p) return { status: 'error', reason: 'yok' };
  if (p.done) return p.result;
  if (Date.now() < p.nextPoll) return { status: 'pending' };
  const r = await postForm('https://login.live.com/oauth20_token.srf', {
    client_id: MS_CLIENT_ID, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    device_code: p.device_code, scope: MS_SCOPE
  });
  if (r.ok && r.data && r.data.access_token) {
    try {
      const u = await xboxLogin(r.data.access_token);
      p.done = true;
      p.result = { status: 'ok', user: u };
      pending.delete(id);
      return p.result;
    } catch (e) {
      p.done = true;
      p.result = { status: 'error', reason: e.message === 'xsts' && e.xerr === 2148916233 ? 'xbox' : 'hata' };
      pending.delete(id);
      return p.result;
    }
  }
  const err = r.data && r.data.error;
  if (err === 'authorization_pending') { p.nextPoll = Date.now() + p.interval * 1000; return { status: 'pending' }; }
  if (err === 'slow_down') { p.interval += 5; p.nextPoll = Date.now() + p.interval * 1000; return { status: 'pending' }; }
  pending.delete(id);
  if (err === 'expired_token') return { status: 'error', reason: 'sure_doldu' };
  if (err === 'authorization_declined') return { status: 'error', reason: 'iptal' };
  return { status: 'error', reason: 'hata' };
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
    try { return json(res, 200, await startDeviceLogin()); }
    catch (e) { console.error('cihaz kodu baslatma hatasi:', e.message); return json(res, 500, { error: 'baslatilamadi' }); }
  }

  if (p === '/auth/poll') {
    const id = url.searchParams.get('id');
    if (!id) return json(res, 400, { status: 'error', reason: 'id yok' });
    const result = await pollDeviceLogin(id);
    if (result.status === 'ok') {
      setCookie(res, req, COOKIE, pack({ name: result.user.name, pic: result.user.pic, exp: Date.now() + MAX_AGE * 1000 }), MAX_AGE);
      return json(res, 200, { status: 'ok', user: result.user });
    }
    return json(res, 200, result);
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

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/auth/')) {
    try { await handleAuth(req, res, url); } catch (e) { console.error(e); json(res, 500, { error: 'sunucu' }); }
  } else {
    serveStatic(req, res, url);
  }
}).listen(PORT, () => console.log('Eplay sitesi calisiyor, port ' + PORT));
