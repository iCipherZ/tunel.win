'use strict';
// Tunnel admin: device + tunnel manager for frps (frp). No third-party deps.
// Listens on 127.0.0.1 only. Caddy exposes /admin* over HTTPS.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');

// ---------- configuration (environment variables) ----------
// TUNNEL_DOMAIN         required  base domain, e.g. tunel.win (panel at https://<domain>/admin, apps at <name>.<domain>)
// TUNNEL_LEGACY_DOMAIN  optional  an old domain that is still accepted for certificates and redirected by the proxy
// TUNNEL_PORT           optional  panel listen port on 127.0.0.1 (default 8796)
// TUNNEL_PUBLIC_PORTS   optional  public TCP range, "30000-30999" by default
// FRP_VERSION           optional  frp release the install scripts download (default 0.72.0)
// FRPS_API              optional  frps dashboard URL (default http://127.0.0.1:7500)
const env = process.env;
const BASE_DOMAIN = String(env.TUNNEL_DOMAIN || '').trim().toLowerCase();
if (!/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(BASE_DOMAIN)) {
  console.error('Set TUNNEL_DOMAIN to your base domain, for example TUNNEL_DOMAIN=tunnel.example.com');
  process.exit(1);
}
const LEGACY_DOMAIN = String(env.TUNNEL_LEGACY_DOMAIN || '').trim().toLowerCase();
const PORT = Number(env.TUNNEL_PORT) || 8796;
const HOST = '127.0.0.1';
const PUBLIC_ORIGIN = 'https://' + BASE_DOMAIN;
const FRP_VERSION = env.FRP_VERSION || '0.72.0';
const FRPS_API = env.FRPS_API || 'http://127.0.0.1:7500';
const PUBLIC_DIR = path.join(__dirname, 'public');
const CRED_DIR = env.CREDENTIALS_DIRECTORY || '/etc/tunnel-admin';
const STATE_DIR = env.STATE_DIRECTORY || '/var/lib/tunnel-admin';
const DATA_FILE = path.join(STATE_DIR, 'data.json');
try { fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 }); } catch (e) { /* managed by systemd */ }
// Public TCP ports (SSH, databases): this service opens a port in PUBLIC_RANGE on all interfaces and forwards it to the
// tunnel's private frp port (public port + INTERNAL_OFFSET, loopback only). Override with TUNNEL_PUBLIC_PORTS="30000-30999".
const PUBLIC_RANGE = (/^(\d{1,5})-(\d{1,5})$/.exec(env.TUNNEL_PUBLIC_PORTS || '30000-30999') || []).slice(1).map(Number);
const PUB_LO = PUBLIC_RANGE[0] || 30000, PUB_HI = PUBLIC_RANGE[1] || 30999;
const INTERNAL_OFFSET = 10000;            // frps allowPorts must cover PUB_LO+OFFSET .. PUB_HI+OFFSET
const PUB_MAX_PER_DEVICE = 5;
const PUB_MAX_HOURS = 24 * 90;

const secrets = JSON.parse(fs.readFileSync(path.join(CRED_DIR, 'secrets.json'), 'utf8'));
const HOOK_PATH = '/internal/hook/' + secrets.hookSecret;

// ---------- data store ----------
let db = { devices: [], tunnels: [] };
try { db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { /* first run */ }
function save() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DATA_FILE);
  if (typeof syncGateways === 'function') setImmediate(syncGateways);
}
const rid = (n) => crypto.randomBytes(n).toString('hex');
const now = () => new Date().toISOString();

// ---------- validation ----------
const LABEL = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;
const RESERVED = new Set(['www', 'admin', 'api', 'mail', 'tunnel', 'frp', 'ns1', 'ns2']);
const isTunnelDomain = (d) => [BASE_DOMAIN, LEGACY_DOMAIN].some((b) => b && (d === b || d.endsWith('.' + b)));
const DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
function cleanStr(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max); }
function hostsInUse(exceptId) {
  const s = new Set();
  for (const t of db.tunnels) {
    if (t.id === exceptId || t.kind === 'tcp') continue;
    s.add(t.subdomain + '.' + BASE_DOMAIN);
    for (const d of t.customDomains) s.add(d);
  }
  return s;
}
function parseTunnelInput(b, exceptId) {
  const out = {};
  const errs = [];
  out.app = cleanStr(b.app, 60);
  if (!out.app) errs.push('Give the application a name.');
  out.subdomain = cleanStr(b.subdomain, 40).toLowerCase();
  if (!LABEL.test(out.subdomain)) errs.push('Subdomain: lowercase letters, digits and hyphens, 1 to 40 characters, no hyphen at either end.');
  else if (RESERVED.has(out.subdomain)) errs.push('That subdomain is reserved.');
  out.localHost = cleanStr(b.localHost || '127.0.0.1', 80);
  if (!/^[A-Za-z0-9.\-]+$/.test(out.localHost)) errs.push('Local host looks wrong. Use 127.0.0.1, localhost or a LAN address.');
  const port = Number(b.localPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errs.push('Local port must be between 1 and 65535.');
  out.localPort = port;
  let cds = Array.isArray(b.customDomains) ? b.customDomains : String(b.customDomains || '').split(/[\s,]+/);
  cds = [...new Set(cds.map((d) => cleanStr(d, 253).toLowerCase()).filter(Boolean))];
  if (cds.length > 5) errs.push('At most 5 custom domains per tunnel.');
  for (const d of cds) {
    if (!DOMAIN.test(d)) errs.push('"' + d + '" is not a valid domain name.');
    else if (isTunnelDomain(d)) errs.push('"' + d + '" is on a tunnel domain. Use the subdomain field instead.');
  }
  out.customDomains = cds;
  out.enabled = b.enabled === undefined ? true : !!b.enabled;
  const used = hostsInUse(exceptId);
  if (!errs.length) {
    if (used.has(out.subdomain + '.' + BASE_DOMAIN)) errs.push('That subdomain is already taken.');
    for (const d of cds) if (used.has(d)) errs.push('"' + d + '" is already used by another tunnel.');
  }
  return { out, errs };
}

// ---------- private TCP tunnels (SSH, databases) ----------
// Served as frp "stcp": nothing is opened on the public internet. A visitor must hold a device token
// AND the tunnel secret, and connects through a local port on its own machine.
function parseAllow(v) {
  const list = Array.isArray(v) ? v : String(v || '').split(/[\s,]+/);
  const out = []; const errs = [];
  for (const raw of list) {
    const x = cleanStr(raw, 64); if (!x) continue;
    const [addr, bits] = x.split('/');
    const fam = net.isIPv4(addr) ? 4 : net.isIPv6(addr) ? 6 : 0;
    const max = fam === 4 ? 32 : 128;
    if (!fam || (bits !== undefined && !(/^\d{1,3}$/.test(bits) && Number(bits) <= max))) errs.push('"' + x + '" is not an IP address or CIDR range.');
    else if (bits !== undefined && Number(bits) === 0) errs.push('"' + x + '" would allow everyone. Leave the list empty for that.');
    else out.push(x);
  }
  if (out.length > 20) errs.push('At most 20 allowed addresses per tunnel.');
  return { out: [...new Set(out)], errs };
}
function pubPortFree(port, exceptId) {
  return !db.tunnels.some((x) => x.id !== exceptId && x.publicPort === port) && !listenErr.has('sys:' + port);
}
function allocPubPort(exceptId, avoid) {
  const n = PUB_HI - PUB_LO + 1;
  for (let i = 0; i < 400; i++) {
    const p = PUB_LO + crypto.randomInt(n);
    if (p !== avoid && pubPortFree(p, exceptId)) return p;
  }
  return 0;
}
// b: request body. cur: existing tunnel (PATCH) or null.
function parseTcpInput(b, cur) {
  const errs = [];
  const app = cleanStr(b.app || b.name, 60);
  if (!app) errs.push('Give the tunnel a name, for example "Office SSH".');
  const localHost = cleanStr(b.localHost || b.host || '127.0.0.1', 80);
  if (!/^[A-Za-z0-9.\-]+$/.test(localHost)) errs.push('Local host looks wrong. Use 127.0.0.1 or a LAN address.');
  const localPort = Number(b.localPort !== undefined ? b.localPort : b.port);
  if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) errs.push('Local port must be between 1 and 65535.');
  const out = { app, localHost, localPort };
  // public exposure (optional). access: 'private' (default, stcp) or 'public' (open port on the server)
  const wantPublic = b.access !== undefined ? b.access === 'public' : (b.public !== undefined ? !!b.public : !!(cur && cur.publicPort));
  if (!wantPublic) { out.publicPort = 0; out.allow = []; out.expiresAt = ''; out.maxConns = 20; return { out, errs }; }
  const curId = cur ? cur.id : null;
  let pp = b.publicPort !== undefined && b.publicPort !== '' && b.publicPort !== null ? Number(b.publicPort) : (cur && cur.publicPort) || 0;
  if (!pp) { pp = allocPubPort(curId, localPort); if (!pp) errs.push('No free public port left in ' + PUB_LO + '-' + PUB_HI + '.'); }
  else if (!Number.isInteger(pp) || pp < PUB_LO || pp > PUB_HI) errs.push('Public port must be between ' + PUB_LO + ' and ' + PUB_HI + '.');
  else if (!pubPortFree(pp, curId)) errs.push('Public port ' + pp + ' is already in use.');
  if (pp && pp === localPort) errs.push('The public port must differ from the local port.');
  out.publicPort = pp;
  const al = parseAllow(b.allow !== undefined ? b.allow : (cur ? cur.allow : []));
  errs.push(...al.errs); out.allow = al.out;
  let exp = cur ? cur.expiresAt || '' : '';
  if (b.expiresHours !== undefined) {
    const h = Number(b.expiresHours);
    if (b.expiresHours === '' || h === 0) exp = '';
    else if (!(h > 0 && h <= PUB_MAX_HOURS)) errs.push('Expiry must be between 1 hour and ' + PUB_MAX_HOURS + ' hours, or empty for none.');
    else exp = new Date(Date.now() + h * 3600e3).toISOString();
  }
  out.expiresAt = exp;
  const mc = b.maxConns !== undefined ? Number(b.maxConns) : (cur && cur.maxConns) || 20;
  if (!Number.isInteger(mc) || mc < 1 || mc > 200) errs.push('Max connections must be between 1 and 200.');
  out.maxConns = mc;
  if (!errs.length && !(cur && cur.publicPort) && db.tunnels.filter((x) => x.publicPort && x.deviceId === (cur ? cur.deviceId : b.__deviceId)).length >= PUB_MAX_PER_DEVICE) errs.push('At most ' + PUB_MAX_PER_DEVICE + ' public ports per device.');
  return { out, errs };
}
function makeTcpTunnel(d, out) {
  return { id: 't' + rid(4), kind: 'tcp', deviceId: d.id, createdAt: now(), app: out.app, subdomain: '', localHost: out.localHost, localPort: out.localPort, customDomains: [], enabled: true, secret: rid(16),
    publicPort: out.publicPort || 0, allow: out.allow || [], expiresAt: out.expiresAt || '', maxConns: out.maxConns || 20 };
}
const isPub = (t) => t.kind === 'tcp' && !!t.publicPort;
const isExpired = (t) => !!(t.expiresAt && Date.parse(t.expiresAt) <= Date.now());

// ---------- public TCP gateway ----------
const listenErr = new Map();   // 'sys:<port>' or tunnelId -> message
const gw = new Map();          // port -> { server, tunnelId, conns:Set, total, lastIp, lastAt, denied }
const ipHits = new Map();      // 'port|ip' -> [timestamps]
function normIp(a) { a = String(a || ''); return a.startsWith('::ffff:') ? a.slice(7) : a; }
function buildAllow(list) {
  if (!list.length) return null;
  const bl = new net.BlockList();
  for (const x of list) {
    const [addr, bits] = x.split('/'); const fam = net.isIPv4(addr) ? 'ipv4' : 'ipv6';
    if (bits === undefined) bl.addAddress(addr, fam); else bl.addSubnet(addr, Number(bits), fam);
  }
  return bl;
}
function pubActive(t) {
  const d = db.devices.find((x) => x.id === t.deviceId);
  return isPub(t) && t.enabled && !isExpired(t) && !!d && d.enabled;
}
function openGateway(t) {
  const port = t.publicPort;
  const g = { tunnelId: t.id, conns: new Set(), total: 0, lastIp: '', lastAt: '', denied: 0, allowKey: '', bl: null, server: null };
  g.bl = buildAllow(t.allow || []); g.allowKey = (t.allow || []).join(',');
  g.server = net.createServer({ noDelay: true }, (c) => {
    const cur = db.tunnels.find((x) => x.id === g.tunnelId);
    const ip = normIp(c.remoteAddress);
    const fam = net.isIPv6(ip) ? 'ipv6' : 'ipv4';
    const deny = (why) => { g.denied++; console.log('pub-deny', g.tunnelId, port, ip, why); c.destroy(); };
    if (!cur || !pubActive(cur)) return deny('inactive');
    if (g.bl && !g.bl.check(ip, fam)) return deny('not-allowlisted');
    const key = port + '|' + ip; const tnow = Date.now();
    const hits = (ipHits.get(key) || []).filter((x) => tnow - x < 60e3); hits.push(tnow); ipHits.set(key, hits);
    if (hits.length > 30) return deny('rate-limit');
    if (g.conns.size >= (cur.maxConns || 20)) return deny('max-connections');
    g.total++; g.lastIp = ip; g.lastAt = now();
    console.log('pub-conn', g.tunnelId, port, ip);
    const up = net.connect({ host: '127.0.0.1', port: port + INTERNAL_OFFSET });
    g.conns.add(c); c.setKeepAlive(true, 60e3); up.setKeepAlive(true, 60e3);
    const end = () => { g.conns.delete(c); c.destroy(); up.destroy(); };
    c.on('error', end); up.on('error', end); c.on('close', end); up.on('close', end);
    c.pipe(up); up.pipe(c);
  });
  g.server.on('error', (e) => { listenErr.set(t.id, e.code === 'EADDRINUSE' ? 'Port ' + port + ' is used by another program on the server.' : String(e.message)); if (e.code === 'EADDRINUSE') listenErr.set('sys:' + port, 1); closeGateway(port); });
  g.server.listen(port, '0.0.0.0', () => { listenErr.delete(t.id); console.log('pub-open', t.id, port); });
  gw.set(port, g);
}
function closeGateway(port) {
  const g = gw.get(port); if (!g) return;
  gw.delete(port);
  try { g.server.close(); } catch (e) { /* already closed */ }
  for (const c of g.conns) c.destroy();
  console.log('pub-close', g.tunnelId, port);
}
function syncGateways() {
  const want = new Map();
  for (const t of db.tunnels) if (pubActive(t) && t.publicPort >= PUB_LO && t.publicPort <= PUB_HI && !listenErr.has('sys:' + t.publicPort)) want.set(t.publicPort, t);
  for (const [port, g] of [...gw]) {
    const t = want.get(port);
    if (!t || t.id !== g.tunnelId || (t.allow || []).join(',') !== g.allowKey) closeGateway(port);
  }
  for (const [port, t] of want) if (!gw.has(port)) openGateway(t);
}
setInterval(syncGateways, 15e3).unref();
setInterval(() => { const c = Date.now() - 60e3; for (const [k, a] of ipHits) if (!a.length || a[a.length - 1] < c) ipHits.delete(k); }, 60e3).unref();

function visitConfig(visitor, t, bindPort) {
  const owner = db.devices.find((x) => x.id === t.deviceId);
  const L = [];
  L.push('# Reach "' + t.app.replace(/[\r\n]/g, ' ') + '" through ' + BASE_DOMAIN + ' (private TCP tunnel)');
  L.push('# Holds the device token and tunnel secret. Do not share this file.');
  L.push('serverAddr = "' + BASE_DOMAIN + '"');
  L.push('serverPort = 7000');
  L.push('user = "' + visitor.user + '"');
  L.push('metadatas.token = "' + visitor.token + '"');
  L.push('loginFailExit = true');
  L.push('');
  L.push('[[visitors]]');
  L.push('name = "v-' + t.id + '"');
  L.push('type = "stcp"');
  L.push('serverUser = "' + owner.user + '"');
  L.push('serverName = "' + t.id + '"');
  L.push('secretKey = "' + t.secret + '"');
  L.push('bindAddr = "127.0.0.1"');
  L.push('bindPort = ' + bindPort);
  return L.join('\n') + '\n';
}

// ---------- frps live status ----------
let statusCache = { at: 0, data: null };
async function frpsStatus() {
  if (Date.now() - statusCache.at < 2000 && statusCache.data) return statusCache.data;
  const auth = 'Basic ' + Buffer.from(secrets.dash.user + ':' + secrets.dash.pass).toString('base64');
  const get = async (p) => {
    const r = await fetch(FRPS_API + p, { headers: { Authorization: auth }, signal: AbortSignal.timeout(2500) });
    if (!r.ok) throw new Error(p + ' ' + r.status);
    return r.json();
  };
  const data = { ok: false, proxies: {}, clients: {} };
  try {
    for (const kind of ['http', 'stcp', 'tcp']) {
      const px = await get('/api/proxy/' + kind);
      for (const p of px.proxies || []) {
        data.proxies[p.name] = { online: p.status === 'online', conns: p.curConns || 0, inToday: p.todayTrafficIn || 0, outToday: p.todayTrafficOut || 0, lastStart: p.lastStartTime || '' };
      }
    }
    data.ok = true;
  } catch (e) { data.error = String(e.message || e); }
  try {
    const cl = await get('/api/clients');
    for (const c of Array.isArray(cl) ? cl : []) data.clients[c.user] = { online: !!c.online, hostname: c.hostname || '', os: c.os || '', ip: c.clientIP || '', lastConnected: c.lastConnectedAt || c.firstConnectedAt || '' };
  } catch (e) { /* older frps or none */ }
  statusCache = { at: Date.now(), data };
  return data;
}

// ---------- views ----------
function pubView(t) {
  const g = gw.get(t.publicPort);
  return { port: t.publicPort, host: BASE_DOMAIN, address: BASE_DOMAIN + ':' + t.publicPort, allow: t.allow || [], expiresAt: t.expiresAt || '', expired: isExpired(t), maxConns: t.maxConns || 20,
    listening: !!g, error: listenErr.get(t.id) || '', conns: g ? g.conns.size : 0, total: g ? g.total : 0, denied: g ? g.denied : 0, lastIp: g ? g.lastIp : '', lastAt: g ? g.lastAt : '' };
}
function tunnelView(t, dev, st) {
  const pname = dev.user + '.' + t.id;
  const live = st.proxies[pname];
  const tcp = t.kind === 'tcp';
  return {
    id: t.id, kind: tcp ? 'tcp' : 'http', deviceId: t.deviceId, app: t.app, subdomain: tcp ? '' : t.subdomain, host: tcp ? '' : t.subdomain + '.' + BASE_DOMAIN,
    url: tcp ? '' : 'https://' + t.subdomain + '.' + BASE_DOMAIN + '/', localHost: t.localHost, localPort: t.localPort,
    customDomains: t.customDomains, enabled: t.enabled, createdAt: t.createdAt,
    online: !!(live && live.online), inToday: live ? live.inToday : 0, outToday: live ? live.outToday : 0,
    pub: isPub(t) ? pubView(t) : null,
  };
}
function deviceView(d, st, withToken) {
  const tunnels = db.tunnels.filter((t) => t.deviceId === d.id).map((t) => tunnelView(t, d, st));
  const cl = st.clients[d.user];
  const v = {
    id: d.id, name: d.name, os: d.os, notes: d.notes, enabled: d.enabled, createdAt: d.createdAt,
    user: d.user, tunnels,
    online: !!(cl ? cl.online : tunnels.some((t) => t.online)),
    clientHost: cl ? cl.hostname : '', clientIp: cl ? cl.ip : '', lastConnected: cl ? cl.lastConnected : '',
  };
  if (withToken) v.token = d.token;
  return v;
}
function frpcConfig(d) {
  const L = [];
  L.push('# frpc config for device "' + d.name + '" (generated by ' + PUBLIC_ORIGIN + '/admin)');
  L.push('# Regenerate after changing tunnels in the panel. Do not share this file: it holds the device token.');
  L.push('serverAddr = "' + BASE_DOMAIN + '"');
  L.push('serverPort = 7000');
  L.push('user = "' + d.user + '"');
  L.push('metadatas.token = "' + d.token + '"');
  L.push('loginFailExit = true');
  L.push('');
  L.push('# Lets "frpc reload -c <this file>" apply changes without a restart. Local only.');
  L.push('webServer.addr = "127.0.0.1"');
  L.push('webServer.port = 7400');
  const ts = db.tunnels.filter((t) => t.deviceId === d.id && t.enabled);
  if (!ts.length) { L.push(''); L.push('# No enabled tunnels yet. Add one in the panel, then regenerate this file.'); }
  for (const t of ts) {
    L.push('');
    L.push('# ' + t.app.replace(/[\r\n]/g, ' '));
    L.push('[[proxies]]');
    L.push('name = "' + t.id + '"');
    if (isPub(t)) {
      L.push('type = "tcp"');
      L.push('localIP = "' + t.localHost + '"');
      L.push('localPort = ' + t.localPort);
      L.push('remotePort = ' + (t.publicPort + INTERNAL_OFFSET) + '  # server-internal; the public address is ' + BASE_DOMAIN + ':' + t.publicPort);
      continue;
    }
    if (t.kind === 'tcp') {
      L.push('type = "stcp"');
      L.push('secretKey = "' + t.secret + '"');
      L.push('allowUsers = ["*"]  # any registered device that also holds the secret key');
      L.push('localIP = "' + t.localHost + '"');
      L.push('localPort = ' + t.localPort);
      continue;
    }
    L.push('type = "http"');
    L.push('localIP = "' + t.localHost + '"');
    L.push('localPort = ' + t.localPort);
    L.push('subdomain = "' + t.subdomain + '"');
    L.push('hostHeaderRewrite = "' + t.localHost + ':' + t.localPort + '"');
    if (t.customDomains.length) L.push('customDomains = [' + t.customDomains.map((x) => '"' + x + '"').join(', ') + ']');
  }
  return L.join('\n') + '\n';
}

// ---------- auth, sessions, rate limits ----------
const sessions = new Map(); // sid -> {csrf, exp}
const SESSION_TTL = 12 * 3600 * 1000;
const fails = new Map(); // ip -> [timestamps]
let globalFails = [];
const WINDOW = 15 * 60 * 1000;
function pruneFails(arr) { const c = Date.now() - WINDOW; while (arr.length && arr[0] < c) arr.shift(); return arr; }
function lockedFor(ip) {
  const a = pruneFails(fails.get(ip) || []);
  fails.set(ip, a);
  pruneFails(globalFails);
  if (a.length >= 5) return Math.ceil((a[0] + WINDOW - Date.now()) / 1000);
  if (globalFails.length >= 40) return Math.ceil((globalFails[0] + WINDOW - Date.now()) / 1000);
  return 0;
}
function noteFail(ip) { const a = fails.get(ip) || []; a.push(Date.now()); fails.set(ip, a); globalFails.push(Date.now()); }
const buckets = new Map(); // ip -> {n, t}
function rateOk(key, max, perMs) {
  const b = buckets.get(key);
  const t = Date.now();
  if (!b || t - b.t > perMs) { buckets.set(key, { n: 1, t }); return true; }
  b.n++; return b.n <= max;
}
setInterval(() => {
  const t = Date.now();
  for (const [k, s] of sessions) if (s.exp < t) sessions.delete(k);
  for (const [k, b] of buckets) if (t - b.t > 3600e3) buckets.delete(k);
  for (const [k, a] of fails) { pruneFails(a); if (!a.length) fails.delete(k); }
}, 60e3).unref();

function eq(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
function checkPassword(user, pw) {
  const a = secrets.admin;
  const h = crypto.scryptSync(String(pw), Buffer.from(a.salt, 'hex'), 64, { N: a.N, r: a.r, p: a.p, maxmem: 128 * 1024 * 1024 });
  const okPw = crypto.timingSafeEqual(h, Buffer.from(a.hash, 'hex'));
  const okUser = eq(user, a.user);
  return okPw && okUser;
}
const COOKIE = '__Host-tsess';
function getSession(req) {
  const m = /(?:^|;\s*)__Host-tsess=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  if (!m) return null;
  const s = sessions.get(m[1]);
  if (!s || s.exp < Date.now()) { sessions.delete(m[1]); return null; }
  s.sid = m[1];
  return s;
}
function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || req.socket.remoteAddress || 'unknown';
}

// ---------- http helpers ----------
const SEC_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
function send(res, code, body, type, extra) {
  const h = Object.assign({}, SEC_HEADERS, { 'Content-Type': type || 'application/json; charset=utf-8' }, extra || {});
  res.writeHead(code, h);
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const json = (res, code, obj, extra) => send(res, code, obj, 'application/json; charset=utf-8', extra);
function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > 65536) { reject(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(Object.assign(new Error('bad json'), { code: 400 })); }
    });
    req.on('error', reject);
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function serveStatic(res, rel) {
  const p = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!p.startsWith(PUBLIC_DIR + path.sep)) return json(res, 404, { error: 'not found' });
  fs.readFile(p, (err, buf) => {
    if (err) return json(res, 404, { error: 'not found' });
    const ext = path.extname(p);
    send(res, 200, buf, MIME[ext] || 'application/octet-stream', ext === '.ttf' ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {});
  });
}

// ---------- frps plugin hook ----------
function hookReply(res, reject, reason) {
  json(res, 200, reject ? { reject: true, reject_reason: reason } : { reject: false, unchange: true });
}
function findDeviceByUser(u) { return db.devices.find((d) => d.user === u); }
async function handleHook(req, res) {
  const body = await readBody(req);
  const op = body.op; const c = body.content || {};
  if (op === 'Login') {
    const d = findDeviceByUser(String(c.user || ''));
    const tok = c.metas && c.metas.token;
    if (!d || !tok || !eq(tok, d.token)) return hookReply(res, true, 'unknown device or bad token');
    if (!d.enabled) return hookReply(res, true, 'device disabled');
    return hookReply(res, false);
  }
  if (op === 'NewProxy') {
    const u = c.user || {};
    const d = findDeviceByUser(String(u.user || ''));
    const tok = u.metas && u.metas.token;
    if (!d || !d.enabled || !tok || !eq(tok, d.token)) return hookReply(res, true, 'unknown device or bad token');
    if (c.proxy_type !== 'http' && c.proxy_type !== 'stcp' && c.proxy_type !== 'tcp') return hookReply(res, true, 'only http, private tcp (stcp) and panel-approved public tcp tunnels are allowed');
    const t = db.tunnels.find((x) => d.user + '.' + x.id === c.proxy_name && x.deviceId === d.id);
    if (!t || !t.enabled) return hookReply(res, true, 'tunnel not defined or disabled in the panel');
    if (isPub(t)) {
      if (c.proxy_type !== 'tcp' || Number(c.remote_port) !== t.publicPort + INTERNAL_OFFSET) return hookReply(res, true, 'public tcp tunnel settings do not match the panel');
      return hookReply(res, false);
    }
    if (c.proxy_type === 'tcp') return hookReply(res, true, 'this tunnel is not approved for a public port in the panel');
    if (t.kind === 'tcp') {
      if (c.proxy_type !== 'stcp' || !eq(c.sk || '', t.secret)) return hookReply(res, true, 'tcp tunnel settings do not match the panel');
      return hookReply(res, false);
    }
    if (c.proxy_type !== 'http') return hookReply(res, true, 'tunnel type does not match the panel');
    const cds = (c.custom_domains || []).map(String).sort().join(',');
    if (String(c.subdomain || '') !== t.subdomain || cds !== [...t.customDomains].sort().join(',')) return hookReply(res, true, 'hostnames do not match the panel');
    return hookReply(res, false);
  }
  return hookReply(res, false);
}

// Caddy on-demand TLS gate: only issue certs for registered hostnames.
function askAllowed(domain) {
  domain = String(domain || '').toLowerCase();
  if (domain === BASE_DOMAIN || (LEGACY_DOMAIN && domain === LEGACY_DOMAIN)) return true;
  for (const t of db.tunnels) {
    if (!t.enabled || t.kind === 'tcp') continue;
    if (domain === t.subdomain + '.' + BASE_DOMAIN || (LEGACY_DOMAIN && domain === t.subdomain + '.' + LEGACY_DOMAIN) || t.customDomains.includes(domain)) {
      const d = db.devices.find((x) => x.id === t.deviceId);
      if (d && d.enabled) return true;
    }
  }
  return false;
}

// ---------- router ----------
async function route(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const method = req.method;

  if (p === HOOK_PATH && method === 'POST') return handleHook(req, res);
  if (p === '/internal/ask' && method === 'GET') {
    return askAllowed(url.searchParams.get('domain')) ? send(res, 200, 'ok', 'text/plain') : send(res, 403, 'no', 'text/plain');
  }
  if (p === '/healthz') return send(res, 200, 'ok', 'text/plain');

  if (!(p === '/admin' || p.startsWith('/admin/'))) return json(res, 404, { error: 'not found' });
  const ip = clientIp(req);

  // static
  if (method === 'GET' && (p === '/admin' || p === '/admin/')) return serveStatic(res, 'index.html');
  if (method === 'GET' && p.startsWith('/admin/static/')) return serveStatic(res, p.slice('/admin/static/'.length));

  // one-line installers (public, contain no secrets)
  if (method === 'GET' && (p === '/admin/install.sh' || p === '/admin/install.ps1' || p === '/admin/connect.sh')) {
    const f = p.endsWith('/connect.sh') ? 'connect.sh' : p.endsWith('.sh') ? 'install.sh' : 'install.ps1';
    const tpl = fs.readFileSync(path.join(__dirname, f), 'utf8').split('@@ORIGIN@@').join(PUBLIC_ORIGIN).split('@@DOMAIN@@').join(BASE_DOMAIN).split('@@FRPV@@').join(FRP_VERSION);
    return send(res, 200, tpl, 'text/plain; charset=utf-8');
  }

  // device registers a local port: auto subdomain, returns the public URL
  if (method === 'POST' && p === '/admin/client/expose') {
    if (!rateOk('exp:' + ip, 30, 60e3)) return json(res, 429, { error: 'slow down' });
    const m = /^Bearer\s+([a-f0-9]{16,128})$/.exec(req.headers.authorization || '');
    const d = m && db.devices.find((x) => eq(x.token, m[1]));
    if (!d || !d.enabled) { noteFail(ip); return send(res, 401, 'unauthorized\n', 'text/plain'); }
    const b = await readBody(req);
    const port = Number(b.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return json(res, 400, { error: 'Port must be between 1 and 65535.' });
    const host = cleanStr(b.host || '127.0.0.1', 80);
    if (!/^[A-Za-z0-9.\-]+$/.test(host)) return json(res, 400, { error: 'Bad host.' });
    let t = db.tunnels.find((x) => x.deviceId === d.id && x.localPort === port && x.localHost === host);
    if (!t) {
      if (db.tunnels.filter((x) => x.deviceId === d.id).length >= 30) return json(res, 400, { error: 'Tunnel limit per device reached (30).' });
      const used = hostsInUse(null);
      const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
      const base = slug(b.name) || slug(d.name) || 'app';
      let sub = (slug(b.name) ? base : base + '-' + port).slice(0, 40).replace(/-+$/, '');
      if (!LABEL.test(sub) || RESERVED.has(sub) || used.has(sub + '.' + BASE_DOMAIN)) {
        do { sub = (base + '-' + port + '-' + rid(2)).slice(0, 40); } while (!LABEL.test(sub) || used.has(sub + '.' + BASE_DOMAIN));
      }
      t = { id: 't' + rid(4), deviceId: d.id, createdAt: now(), app: cleanStr(b.name, 60) || ('Port ' + port), subdomain: sub, localHost: host, localPort: port, customDomains: [], enabled: true };
      db.tunnels.push(t);
    } else if (!t.enabled) t.enabled = true;
    save();
    return json(res, 200, { url: 'https://' + t.subdomain + '.' + BASE_DOMAIN + '/', subdomain: t.subdomain, port: t.localPort });
  }

  // device registers a private TCP tunnel (SSH, database) for one of its own local ports
  if (method === 'POST' && p === '/admin/client/expose-tcp') {
    if (!rateOk('exp:' + ip, 30, 60e3)) return json(res, 429, { error: 'slow down' });
    const m = /^Bearer\s+([a-f0-9]{16,128})$/.exec(req.headers.authorization || '');
    const d = m && db.devices.find((x) => eq(x.token, m[1]));
    if (!d || !d.enabled) { noteFail(ip); return send(res, 401, 'unauthorized\n', 'text/plain'); }
    const { out, errs } = parseTcpInput(Object.assign({}, await readBody(req), { access: 'private' }), null);
    if (errs.length) return json(res, 400, { error: errs[0] });
    let t = db.tunnels.find((x) => x.deviceId === d.id && x.kind === 'tcp' && x.localPort === out.localPort && x.localHost === out.localHost);
    if (!t) {
      if (db.tunnels.filter((x) => x.deviceId === d.id).length >= 30) return json(res, 400, { error: 'Tunnel limit per device reached (30).' });
      t = makeTcpTunnel(d, out); db.tunnels.push(t);
    } else t.enabled = true;
    save();
    return json(res, 200, { id: t.id, port: t.localPort });
  }
  // a device asks for the visitor config that lets it reach a private TCP tunnel on a chosen local port
  if (method === 'GET' && p === '/admin/client/visit') {
    if (!rateOk('cfg:' + ip, 30, 60e3)) return json(res, 429, { error: 'slow down' });
    const m = /^Bearer\s+([a-f0-9]{16,128})$/.exec(req.headers.authorization || '');
    const d = m && db.devices.find((x) => eq(x.token, m[1]));
    if (!d || !d.enabled) { noteFail(ip); return send(res, 401, 'unauthorized\n', 'text/plain'); }
    const t = db.tunnels.find((x) => x.id === String(url.searchParams.get('tunnel') || '') && x.kind === 'tcp' && x.enabled && !x.publicPort);
    const bp = Number(url.searchParams.get('port'));
    if (!t || !Number.isInteger(bp) || bp < 1024 || bp > 65535) return json(res, 400, { error: 'Unknown tunnel, or port not between 1024 and 65535.' });
    return send(res, 200, visitConfig(d, t, bp), 'text/plain; charset=utf-8');
  }

  // device pulls its own config with its bearer token
  if (method === 'GET' && p === '/admin/client/config') {
    if (!rateOk('cfg:' + ip, 30, 60e3)) return json(res, 429, { error: 'slow down' });
    const m = /^Bearer\s+([a-f0-9]{16,128})$/.exec(req.headers.authorization || '');
    const d = m && db.devices.find((x) => eq(x.token, m[1]));
    if (!d || !d.enabled) { noteFail(ip); return send(res, 401, 'unauthorized\n', 'text/plain'); }
    return send(res, 200, frpcConfig(d), 'text/plain; charset=utf-8');
  }

  if (!p.startsWith('/admin/api/')) return json(res, 404, { error: 'not found' });
  if (!rateOk('api:' + ip, 240, 60e3)) return json(res, 429, { error: 'Too many requests. Wait a minute.' });
  const api = p.slice('/admin/api'.length);

  if (api === '/login' && method === 'POST') {
    const wait = lockedFor(ip);
    if (wait) return json(res, 429, { error: 'Too many failed sign-ins. Try again in ' + Math.ceil(wait / 60) + ' minutes.' }, { 'Retry-After': String(wait) });
    const b = await readBody(req);
    const ok = checkPassword(cleanStr(b.username, 100), String(b.password || '').slice(0, 200));
    if (!ok) {
      noteFail(ip);
      await new Promise((r) => setTimeout(r, 600));
      return json(res, 401, { error: 'Wrong username or password.' });
    }
    fails.delete(ip);
    const sid = rid(32); const csrf = rid(16);
    sessions.set(sid, { csrf, exp: Date.now() + SESSION_TTL });
    return json(res, 200, { ok: true, csrf }, { 'Set-Cookie': COOKIE + '=' + sid + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + SESSION_TTL / 1000 });
  }

  const sess = getSession(req);
  if (api === '/session' && method === 'GET') {
    return sess ? json(res, 200, { authed: true, csrf: sess.csrf, baseDomain: BASE_DOMAIN, frpVersion: FRP_VERSION, origin: PUBLIC_ORIGIN, publicRange: PUB_LO + '-' + PUB_HI }) : json(res, 200, { authed: false, baseDomain: BASE_DOMAIN });
  }
  if (!sess) return json(res, 401, { error: 'Sign in first.' });

  if (method !== 'GET') {
    const origin = req.headers.origin;
    if (origin && origin !== PUBLIC_ORIGIN) return json(res, 403, { error: 'bad origin' });
    if (!req.headers['x-csrf'] || !eq(req.headers['x-csrf'], sess.csrf)) return json(res, 403, { error: 'Session expired. Reload the page.' });
  }

  if (api === '/logout' && method === 'POST') {
    sessions.delete(sess.sid);
    return json(res, 200, { ok: true }, { 'Set-Cookie': COOKIE + '=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0' });
  }

  let m;
  if (api === '/devices' && method === 'GET') {
    const st = await frpsStatus();
    return json(res, 200, { devices: db.devices.map((d) => deviceView(d, st, false)), frps: { ok: st.ok, error: st.error || '' } });
  }
  if (api === '/devices' && method === 'POST') {
    const b = await readBody(req);
    const name = cleanStr(b.name, 60);
    if (!name) return json(res, 400, { error: 'Give the device a name.' });
    if (db.devices.length >= 50) return json(res, 400, { error: 'Device limit reached (50).' });
    const d = { id: 'd' + rid(4), name, os: ['linux', 'macos', 'windows'].includes(b.os) ? b.os : 'linux', notes: cleanStr(b.notes, 300), enabled: true, createdAt: now(), token: rid(32) };
    d.user = d.id;
    db.devices.push(d); save();
    return json(res, 201, deviceView(d, await frpsStatus(), true));
  }
  if ((m = /^\/devices\/(d[a-f0-9]{8})$/.exec(api))) {
    const d = db.devices.find((x) => x.id === m[1]);
    if (!d) return json(res, 404, { error: 'No such device.' });
    if (method === 'GET') return json(res, 200, deviceView(d, await frpsStatus(), true));
    if (method === 'PATCH') {
      const b = await readBody(req);
      if (b.name !== undefined) { const n = cleanStr(b.name, 60); if (!n) return json(res, 400, { error: 'Name cannot be empty.' }); d.name = n; }
      if (b.notes !== undefined) d.notes = cleanStr(b.notes, 300);
      if (b.os !== undefined && ['linux', 'macos', 'windows'].includes(b.os)) d.os = b.os;
      if (b.enabled !== undefined) d.enabled = !!b.enabled;
      save(); statusCache.at = 0;
      return json(res, 200, deviceView(d, await frpsStatus(), true));
    }
    if (method === 'DELETE') {
      db.devices = db.devices.filter((x) => x !== d);
      db.tunnels = db.tunnels.filter((t) => t.deviceId !== d.id);
      save();
      return json(res, 200, { ok: true });
    }
  }
  if ((m = /^\/devices\/(d[a-f0-9]{8})\/rotate-token$/.exec(api)) && method === 'POST') {
    const d = db.devices.find((x) => x.id === m[1]);
    if (!d) return json(res, 404, { error: 'No such device.' });
    d.token = rid(32); save();
    return json(res, 200, deviceView(d, await frpsStatus(), true));
  }
  if ((m = /^\/devices\/(d[a-f0-9]{8})\/config$/.exec(api)) && method === 'GET') {
    const d = db.devices.find((x) => x.id === m[1]);
    if (!d) return json(res, 404, { error: 'No such device.' });
    return send(res, 200, frpcConfig(d), 'text/plain; charset=utf-8');
  }
  if ((m = /^\/devices\/(d[a-f0-9]{8})\/tunnels$/.exec(api)) && method === 'POST') {
    const d = db.devices.find((x) => x.id === m[1]);
    if (!d) return json(res, 404, { error: 'No such device.' });
    if (db.tunnels.filter((t) => t.deviceId === d.id).length >= 30) return json(res, 400, { error: 'Tunnel limit per device reached (30).' });
    const { out, errs } = parseTunnelInput(await readBody(req), null);
    if (errs.length) return json(res, 400, { error: errs[0], errors: errs });
    const t = Object.assign({ id: 't' + rid(4), deviceId: d.id, createdAt: now() }, out);
    db.tunnels.push(t); save();
    return json(res, 201, tunnelView(t, d, await frpsStatus()));
  }
  if ((m = /^\/devices\/(d[a-f0-9]{8})\/tcp-tunnels$/.exec(api)) && method === 'POST') {
    const d = db.devices.find((x) => x.id === m[1]);
    if (!d) return json(res, 404, { error: 'No such device.' });
    if (db.tunnels.filter((t) => t.deviceId === d.id).length >= 30) return json(res, 400, { error: 'Tunnel limit per device reached (30).' });
    const { out, errs } = parseTcpInput(Object.assign({}, await readBody(req), { __deviceId: d.id }), null);
    if (errs.length) return json(res, 400, { error: errs[0], errors: errs });
    const t = makeTcpTunnel(d, out); db.tunnels.push(t); save();
    return json(res, 201, tunnelView(t, d, await frpsStatus()));
  }
  if ((m = /^\/tunnels\/(t[a-f0-9]{8})\/visit$/.exec(api)) && method === 'GET') {
    const t = db.tunnels.find((x) => x.id === m[1] && x.kind === 'tcp');
    if (!t) return json(res, 404, { error: 'No such TCP tunnel.' });
    return json(res, 200, { id: t.id, secret: t.secret });
  }
  if ((m = /^\/tunnels\/(t[a-f0-9]{8})$/.exec(api))) {
    const t = db.tunnels.find((x) => x.id === m[1]);
    if (!t) return json(res, 404, { error: 'No such tunnel.' });
    const d = db.devices.find((x) => x.id === t.deviceId);
    if (method === 'PATCH' && t.kind === 'tcp') {
      const b = await readBody(req);
      const { out, errs } = parseTcpInput(Object.assign({}, { app: t.app, localHost: t.localHost, localPort: t.localPort }, b), t);
      if (errs.length) return json(res, 400, { error: errs[0], errors: errs });
      Object.assign(t, out);
      if (b.enabled !== undefined) t.enabled = !!b.enabled;
      save();
      return json(res, 200, tunnelView(t, d, await frpsStatus()));
    }
    if (method === 'PATCH') {
      const b = await readBody(req);
      const merged = Object.assign({}, { app: t.app, subdomain: t.subdomain, localHost: t.localHost, localPort: t.localPort, customDomains: t.customDomains, enabled: t.enabled }, b);
      const { out, errs } = parseTunnelInput(merged, t.id);
      if (errs.length) return json(res, 400, { error: errs[0], errors: errs });
      Object.assign(t, out); save();
      return json(res, 200, tunnelView(t, d, await frpsStatus()));
    }
    if (method === 'DELETE') { db.tunnels = db.tunnels.filter((x) => x !== t); save(); return json(res, 200, { ok: true }); }
  }
  return json(res, 404, { error: 'not found' });
}

http.createServer((req, res) => {
  route(req, res).catch((e) => {
    if (!res.headersSent) json(res, e.code === 413 ? 413 : e.code === 400 ? 400 : 500, { error: e.code ? e.message : 'Server error.' });
    if (!e.code) console.error('error', req.method, String(req.url).split('?')[0], e && e.message);
  });
}).listen(PORT, HOST, () => console.log('tunnel-admin listening on ' + HOST + ':' + PORT));
syncGateways();
