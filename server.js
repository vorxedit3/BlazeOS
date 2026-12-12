/* BlazeOS OS local backend — zero dependencies, Node.js 16+.
   Binds to 127.0.0.1 only. Stores your data as JSON files in ./data */
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), { spawn, execFile } = require('child_process'), dns = require('dns'), net = require('net');
const PORT = +process.env.PORT || 3000, HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname, DATA = path.join(ROOT, 'data'), ICONS = path.join(DATA, 'icons');
const REAL_ROOT = path.join(ROOT, 'files');
fs.mkdirSync(ICONS, { recursive: true }); fs.mkdirSync(REAL_ROOT, { recursive: true });
function safeReal(rel) {
  const raw = String(rel || '').replace(/\\/g, '/');
  if (raw.split('/').some(x => x === '..')) throw new Error('invalid path');
  const cleaned = raw.split('/').filter(x => x && x !== '.').join('/');
  const full = path.join(REAL_ROOT, cleaned);
  if (full !== REAL_ROOT && !full.startsWith(REAL_ROOT + path.sep)) throw new Error('outside root');
  return full;
}
function realRel(full) { return path.relative(REAL_ROOT, full).split(path.sep).join('/'); }
function realName(name) {
  const n = String(name || '');
  if (!n || n.length > 255 || n === '.' || n === '..' || /[\/\\]/.test(n) || n.includes('\0')) throw new Error('invalid name');
  return n;
}
const REAL_MIME = { '.txt':'text/plain', '.md':'text/markdown', '.json':'application/json', '.js':'text/javascript', '.ts':'text/plain', '.css':'text/css', '.html':'text/html', '.csv':'text/csv', '.log':'text/plain', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif', '.webp':'image/webp', '.svg':'image/svg+xml', '.mp3':'audio/mpeg', '.wav':'audio/wav', '.ogg':'audio/ogg', '.mp4':'video/mp4', '.webm':'video/webm', '.pdf':'application/pdf' };
const MAX_BODY = 96 * 1024 * 1024;
const STATIC = { '/': 'index.html', '/index.html': 'index.html', '/styles.css': 'styles.css', '/app.js': 'app.js' };
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  res.end(body);
};
const EXTRA_HOSTS = (process.env.ALLOWED_HOSTS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
const hostOk = req => { const h = String(req.headers.host || '').toLowerCase(); return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h) || EXTRA_HOSTS.includes(h.replace(/:\d+$/, '')); };

function readBody(req, res, cb) {
  const chunks = []; let size = 0;
  req.on('data', c => { size += c.length; if (size > MAX_BODY) { send(res, 413, '{"error":"too large"}'); req.destroy(); } else chunks.push(c); });
  req.on('end', () => cb(Buffer.concat(chunks)));
}

function fetchIcon(domain, cb) {
  const file = path.join(ICONS, domain + '.png');
  if (fs.existsSync(file)) return cb(null, file);
  const url = 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(domain) + '&sz=128';
  https.get(url, { timeout: 6000 }, r => {
    if (r.statusCode !== 200) { r.resume(); return cb(new Error('upstream ' + r.statusCode)); }
    const parts = []; r.on('data', d => parts.push(d));
    r.on('end', () => { try { fs.writeFileSync(file, Buffer.concat(parts)); cb(null, file); } catch (e) { cb(e); } });
  }).on('error', cb).on('timeout', function () { this.destroy(new Error('timeout')); });
}


/* ---- Safe page proxy for the BlazeOS Browser (public sites only, scripts stripped) ---- */
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:127.') || v.startsWith('::ffff:10.') || v.startsWith('::ffff:192.168.');
}
function safeLookup(hostname, opts, cb) {
  dns.lookup(hostname, opts, (err, addr, fam) => {
    if (err) return cb(err);
    const list = Array.isArray(addr) ? addr : [{ address: addr, family: fam }];
    if (list.some(x => isPrivateIp(x.address))) return cb(new Error('blocked private address'));
    if (opts && opts.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}
function proxyFetch(target, hops, cb) {
  let u; try { u = new URL(target); } catch (e) { return cb(new Error('bad url')); }
  if (!/^https?:$/.test(u.protocol)) return cb(new Error('only http(s) allowed'));
  if (net.isIP(u.hostname) && isPrivateIp(u.hostname)) return cb(new Error('blocked private address'));
  const lib = u.protocol === 'https:' ? https : http;
  const rq = lib.request(u, { method: 'GET', lookup: safeLookup, timeout: 12000, headers: {
    'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 BlazeOS',
    'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', 'Accept-Encoding': 'identity' } }, r => {
    if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
      r.resume(); if (hops <= 0) return cb(new Error('too many redirects'));
      return proxyFetch(new URL(r.headers.location, u).href, hops - 1, cb);
    }
    const chunks = []; let size = 0;
    r.on('data', c => { size += c.length; if (size > 25 * 1024 * 1024) { rq.destroy(new Error('too large')); } else chunks.push(c); });
    r.on('end', () => cb(null, r, Buffer.concat(chunks), u.href));
    r.on('error', cb);
  });
  rq.on('timeout', () => rq.destroy(new Error('timeout')));
  rq.on('error', cb); rq.end();
}
function rewriteHtml(html, finalUrl, origin) {
  const px = t => origin + '/api/proxy?url=' + encodeURIComponent(t);
  const abs = h => { try { return new URL(h, finalUrl).href; } catch (e) { return null; } };
  html = html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<script\b[^>]*\/>/gi, '');
  html = html.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  html = html.replace(/<meta[^>]+http-equiv\s*=\s*["']?(refresh|content-security-policy)["']?[^>]*>/gi, '');
  html = html.replace(/(<(?:a|area)\b[^>]*?\shref\s*=\s*)("([^"]*)"|'([^']*)')/gi, (m, pre, q, d, sq) => {
    const h = (d !== undefined ? d : sq) || ''; if (/^(#|javascript:|mailto:|tel:|data:)/i.test(h)) return m;
    const a = abs(h); return a ? pre + '"' + px(a).replace(/"/g, '&quot;') + '"' : m;
  });
  html = html.replace(/<form\b([^>]*)>/gi, (m, attrs) => {
    const am = attrs.match(/\saction\s*=\s*("([^"]*)"|'([^']*)')/i);
    const target = abs(am ? (am[2] !== undefined ? am[2] : am[3]) || '' : '') || finalUrl;
    const clean = attrs.replace(/\s(action|method|target)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return '<form' + clean + ' action="' + origin + '/api/proxy" method="get"><input type="hidden" name="__u" value="' + target.replace(/"/g, '&quot;') + '">';
  });
  html = html.replace(/\starget\s*=\s*("[^"]*"|'[^']*')/gi, '');
  const base = '<base href="' + finalUrl.replace(/"/g, '&quot;') + '">';
  if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, m => m + base); else html = base + html;
  return html;
}

/* ---- Real host monitoring + authenticated command execution ---- */
const KEY_FILE = path.join(DATA, 'admin.key');
let ADMIN_KEY = process.env.BLAZE_KEY || '';
if (!ADMIN_KEY) { try { ADMIN_KEY = fs.readFileSync(KEY_FILE, 'utf8').trim(); } catch (e) {} }
if (!ADMIN_KEY) { ADMIN_KEY = crypto.randomBytes(9).toString('base64url'); try { fs.writeFileSync(KEY_FILE, ADMIN_KEY, { mode: 0o600 }); } catch (e) {} }
const keyOk = req => { const k = String(req.headers['x-blaze-key'] || ''); const a = Buffer.from(k), b = Buffer.from(ADMIN_KEY); return a.length === b.length && crypto.timingSafeEqual(a, b) && req.headers['x-blazeos'] === '1'; };
let cpuPrev = null, cpuUsage = { total: 0, cores: [] };
function readCpu() {
  try {
    const lines = fs.readFileSync('/proc/stat', 'utf8').split('\n').filter(l => /^cpu/.test(l));
    const cur = lines.map(l => { const n = l.trim().split(/\s+/).slice(1).map(Number); const idle = n[3] + (n[4] || 0); return { idle, total: n.reduce((a, b) => a + b, 0) }; });
    if (cpuPrev) {
      const pct = (c, p) => { const dt = c.total - p.total, di = c.idle - p.idle; return dt > 0 ? Math.max(0, Math.min(100, Math.round((1 - di / dt) * 1000) / 10)) : 0; };
      cpuUsage = { total: pct(cur[0], cpuPrev[0]), cores: cur.slice(1).map((c, i) => pct(c, cpuPrev[i + 1] || c)) };
    }
    cpuPrev = cur;
  } catch (e) {
    const c = os.cpus(); cpuUsage = { total: Math.min(100, Math.round(os.loadavg()[0] / c.length * 100)), cores: [] };
  }
}
readCpu(); setInterval(readCpu, 1000).unref();
function memInfo() {
  try {
    const m = {}; fs.readFileSync('/proc/meminfo', 'utf8').split('\n').forEach(l => { const x = l.match(/^(\w+):\s+(\d+)/); if (x) m[x[1]] = +x[2] * 1024; });
    return { total: m.MemTotal, available: m.MemAvailable ?? m.MemFree, swapTotal: m.SwapTotal || 0, swapFree: m.SwapFree || 0 };
  } catch (e) { return { total: os.totalmem(), available: os.freemem(), swapTotal: 0, swapFree: 0 }; }
}
function run(cmd, args, cb) { execFile(cmd, args, { timeout: 5000, maxBuffer: 2 * 1024 * 1024 }, (err, out) => cb(err ? '' : out)); }
function osRelease() { try { const m = fs.readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="?([^"\n]+)"?/m); return m ? m[1] : os.type(); } catch (e) { return os.type(); } }
function cpuInfo() {
  let model = 'Unknown CPU', mhz = 0;
  try { const t = fs.readFileSync('/proc/cpuinfo', 'utf8'); const m = t.match(/model name\s*:\s*(.+)/); if (m) model = m[1].trim(); const f = t.match(/cpu MHz\s*:\s*([\d.]+)/); if (f) mhz = Math.round(+f[1]); } catch (e) { const c = os.cpus()[0]; if (c) { model = c.model; mhz = c.speed; } }
  return { model, mhz, cores: os.cpus().length };
}
function collectSys(cb) {
  run('df', ['-kPT'], dfOut => {
    const seen = new Set(), disks = [];
    dfOut.split('\n').slice(1).forEach(l => {
      const p = l.trim().split(/\s+/); if (p.length < 7) return;
      const [fsn, type, total, used, avail, , ...mp] = p; const mount = mp.join(' ');
      if (/^(tmpfs|devtmpfs|squashfs|efivarfs|proc|sysfs|cgroup.*|shm|none)$/.test(fsn) || /^(tmpfs|devtmpfs|squashfs|efivarfs|proc|sysfs)$/.test(type)) return;
      if (/^\/(proc|sys|dev|run)(\/|$)/.test(mount) || /^\/etc\/(hosts|hostname|resolv\.conf)$/.test(mount)) return;
      const key = fsn + ':' + total; if (seen.has(key)) return; seen.add(key);
      disks.push({ device: fsn, type, mount, total: +total * 1024, used: +used * 1024, free: +avail * 1024 });
    });
    run('ps', ['-eo', 'pid,user:12,pcpu,pmem,rss,etimes,comm', '--sort=-pcpu'], psOut => {
      const rows = psOut.split('\n').slice(1).filter(Boolean); const procs = rows.slice(0, 60).map(l => { const p = l.trim().split(/\s+/); return { pid: +p[0], user: p[1], cpu: +p[2], mem: +p[3], rssMB: Math.round(+p[4] / 1024), uptime: +p[5], name: p.slice(6).join(' ') }; });
      const mem = memInfo(), ci = cpuInfo();
      const nets = []; const ni = os.networkInterfaces(); Object.keys(ni).forEach(k => ni[k].forEach(a => { if (!a.internal && a.family === 'IPv4') nets.push({ name: k, address: a.address }); }));
      cb({ ok: true, time: Date.now(), hostname: os.hostname(), os: osRelease(), kernel: os.release(), arch: os.arch(), uptime: Math.round(os.uptime()), load: os.loadavg(),
        cpu: { ...ci, usage: cpuUsage.total, perCore: cpuUsage.cores }, mem: { total: mem.total, used: mem.total - mem.available, available: mem.available, swapTotal: mem.swapTotal, swapUsed: mem.swapTotal - mem.swapFree },
        disks, procs, procCount: rows.length, net: nets, node: process.version, user: (os.userInfo().username) });
    });
  });
}

const server = http.createServer((req, res) => {
  if (!hostOk(req)) return send(res, 403, '{"error":"bad host"}');
  const u = new URL(req.url, 'http://localhost');
  const p = u.pathname;

  if (p === '/api/health') return send(res, 200, JSON.stringify({ ok: true, name: 'BlazeOS backend', version: '2.1.0' }));



  if (p === '/api/sys' && req.method === 'GET') return collectSys(d => send(res, 200, JSON.stringify(d)));

  if (p === '/api/auth' && req.method === 'GET') return send(res, keyOk(req) ? 200 : 401, JSON.stringify({ ok: keyOk(req) }));

  if (p === '/api/exec' && req.method === 'POST') {
    if (!keyOk(req)) return send(res, 401, '{"error":"admin key required"}');
    return readBody(req, res, buf => {
      let b; try { b = JSON.parse(buf.toString('utf8')); } catch (e) { return send(res, 400, '{"error":"bad json"}'); }
      const cmd = String(b.cmd || ''); if (!cmd || cmd.length > 20000) return send(res, 400, '{"error":"bad command"}');
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      const script = 'cd "$BCWD" 2>/dev/null || cd "$HOME" 2>/dev/null || cd /; eval "$BCMD"; rc=$?; printf "\\n__BLAZE_END__:%s:%s\\n" "$rc" "$PWD"';
      const child = spawn('bash', ['-c', script], { env: { ...process.env, BCMD: cmd, BCWD: String(b.cwd || process.env.HOME || '/'), DEBIAN_FRONTEND: 'noninteractive', TERM: 'dumb', LANG: process.env.LANG || 'C.UTF-8' }, stdio: ['ignore', 'pipe', 'pipe'] });
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) {} res.write('\n[BlazeOS] Command timed out after 10 minutes.\n'); }, 600000);
      child.stdout.on('data', d => res.write(d)); child.stderr.on('data', d => res.write(d));
      child.on('error', e => { res.write('\n[BlazeOS] ' + e.message + '\n'); });
      child.on('close', () => { clearTimeout(timer); res.end(); });
      res.on('close', () => { try { child.kill('SIGTERM'); } catch (e) {} });
    });
  }

  if (p === '/api/kill' && req.method === 'POST') {
    if (!keyOk(req)) return send(res, 401, '{"error":"admin key required"}');
    return readBody(req, res, buf => {
      try { const pid = +JSON.parse(buf.toString('utf8')).pid; if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) throw new Error('refused'); process.kill(pid, 'SIGTERM'); send(res, 200, '{"ok":true}'); }
      catch (e) { send(res, 400, JSON.stringify({ error: e.message })); }
    });
  }

  if (p === '/api/proxy' && req.method === 'GET') {
    let target = u.searchParams.get('url');
    if (!target && u.searchParams.get('__u')) {
      const t = new URL(u.searchParams.get('__u'));
      for (const [k, v] of u.searchParams) if (k !== '__u') t.searchParams.set(k, v);
      target = t.href;
    }
    if (!target) return send(res, 400, 'Missing url', 'text/plain');
    const origin = 'http://' + req.headers.host;
    return proxyFetch(target, 5, (err, r, buf, finalUrl) => {
      if (err) return send(res, 502, '<!doctype html><meta charset="utf-8"><body style="font:15px Segoe UI,Arial;padding:40px;color:#333"><h2>This page can’t be reached</h2><p>' + String(err.message).replace(/[<>&]/g, '') + '</p><p>BlazeOS can only open public http(s) sites. Try the “Open in real browser tab” button.</p></body>', 'text/html; charset=utf-8');
      const ct = String(r.headers['content-type'] || 'application/octet-stream');
      const headers = { 'Content-Type': ct, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "script-src 'none'; object-src 'none'; frame-ancestors 'self'" };
      if (/text\/html|application\/xhtml/i.test(ct)) {
        const out = Buffer.from(rewriteHtml(buf.toString('utf8'), finalUrl, origin), 'utf8');
        headers['Content-Type'] = 'text/html; charset=utf-8'; headers['Content-Length'] = out.length;
        res.writeHead(r.statusCode || 200, headers); return res.end(out);
      }
      if (/svg|javascript|xml/i.test(ct) && !/xhtml/i.test(ct)) headers['Content-Type'] = 'text/plain; charset=utf-8';
      headers['Content-Length'] = buf.length; res.writeHead(r.statusCode || 200, headers); res.end(buf);
    });
  }

  if (p === '/api/realfs' && req.method === 'GET') {
    try {
      const rel = u.searchParams.get('path') || '';
      const dir = safeReal(rel);
      if (!fs.existsSync(dir)) return send(res, 404, JSON.stringify({error:'not found'}));
      const lst = fs.lstatSync(dir);
      if (!lst.isDirectory() || lst.isSymbolicLink()) return send(res, 400, JSON.stringify({error:'not a folder'}));
      const entries = fs.readdirSync(dir, {withFileTypes:true}).filter(e => !e.name.startsWith('.') && !e.isSymbolicLink()).map(e => {
        const full = path.join(dir, e.name); const st = fs.statSync(full);
        return { name:e.name, path:realRel(full), type:e.isDirectory()?'folder':'file', size:st.size, modified:st.mtimeMs,
          mime: e.isDirectory()?'':(REAL_MIME[path.extname(e.name).toLowerCase()]||'application/octet-stream') };
      }).sort((a,b)=>(a.type===b.type?a.name.localeCompare(b.name):a.type==='folder'?-1:1));
      return send(res, 200, JSON.stringify({path:rel, parent: rel ? path.posix.dirname(rel)==='.'?'':path.posix.dirname(rel) : null, root:REAL_ROOT, entries}));
    } catch(e) { return send(res, 400, JSON.stringify({error:e.message})); }
  }

  if (p === '/api/real/download' && req.method === 'GET') {
    try {
      const file = safeReal(u.searchParams.get('path') || '');
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.isSymbolicLink()) return send(res, 400, '{"error":"not a file"}');
      const data = fs.readFileSync(file);
      res.writeHead(200, {'Content-Type': REAL_MIME[path.extname(file).toLowerCase()]||'application/octet-stream', 'Content-Disposition':'attachment; filename="'+path.basename(file).replace(/"/g,'')+'"', 'Content-Length':data.length, 'Cache-Control':'no-store'});
      return res.end(data);
    } catch(e) { return send(res, 404, JSON.stringify({error:e.message})); }
  }

  if (p === '/api/real/upload' && req.method === 'POST') {
    if (req.headers['x-blazeos'] !== '1') return send(res, 403, '{"error":"missing header"}');
    try {
      const dir = safeReal(u.searchParams.get('path') || '');
      if (!fs.statSync(dir).isDirectory()) throw new Error('not a folder');
      const name = realName(u.searchParams.get('name'));
      return readBody(req, res, buf => {
        if (!buf.length) return send(res, 400, '{"error":"empty file"}');
        fs.writeFileSync(path.join(dir, name), buf);
        send(res, 200, JSON.stringify({ok:true, name}));
      });
    } catch(e) { return send(res, 400, JSON.stringify({error:e.message})); }
  }

  if (p === '/api/real/mkdir' && req.method === 'POST') {
    if (req.headers['x-blazeos'] !== '1') return send(res, 403, '{"error":"missing header"}');
    return readBody(req, res, buf => {
      try { const b=JSON.parse(buf.toString('utf8')); const dir=safeReal(b.path||''); const name=realName(b.name); fs.mkdirSync(path.join(dir,name)); send(res,200,'{"ok":true}'); }
      catch(e){ send(res,400,JSON.stringify({error:e.message})); }
    });
  }

  if (p === '/api/real/rename' && req.method === 'POST') {
    if (req.headers['x-blazeos'] !== '1') return send(res, 403, '{"error":"missing header"}');
    return readBody(req, res, buf => {
      try { const b=JSON.parse(buf.toString('utf8')); const src=safeReal(b.path||''); const name=realName(b.name); fs.renameSync(src,path.join(path.dirname(src),name)); send(res,200,'{"ok":true}'); }
      catch(e){ send(res,400,JSON.stringify({error:e.message})); }
    });
  }

  if (p === '/api/real' && req.method === 'DELETE') {
    if (req.headers['x-blazeos'] !== '1') return send(res, 403, '{"error":"missing header"}');
    try {
      const src = safeReal(u.searchParams.get('path')||'');
      if (src === REAL_ROOT) throw new Error('cannot delete root');
      const trash = path.join(REAL_ROOT, '.trash'); fs.mkdirSync(trash,{recursive:true});
      fs.renameSync(src, path.join(trash, Date.now()+'-'+path.basename(src)));
      return send(res,200,'{"ok":true,"trashed":true}');
    } catch(e){ return send(res,400,JSON.stringify({error:e.message})); }
  }

  if (p === '/api/system' && req.method === 'GET') {
    let cpu = 'Unknown CPU';
    try { const c = os.cpus(); if (c && c[0]) cpu = c[0].model; } catch (e) {}
    return send(res, 200, JSON.stringify({
      ok: true, hostname: os.hostname(), platform: os.platform(), release: os.release(),
      arch: os.arch(), cpu, cores: os.cpus().length, memoryGB: os.totalmem()/1073741824,
      uptime: Math.round(os.uptime()), node: process.version
    }));
  }

  const kv = p.match(/^\/api\/kv\/([a-z0-9_-]{1,40})$/);
  if (kv) {
    const file = path.join(DATA, 'kv-' + kv[1] + '.json');
    if (req.method === 'GET') {
      if (!fs.existsSync(file)) return send(res, 404, 'null');
      return send(res, 200, fs.readFileSync(file));
    }
    if (req.method === 'PUT') {
      if (req.headers['x-blazeos'] !== '1') return send(res, 403, '{"error":"missing header"}');
      return readBody(req, res, buf => {
        try { JSON.parse(buf.toString('utf8')); } catch (e) { return send(res, 400, '{"error":"invalid json"}'); }
        const tmp = file + '.tmp'; fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file);
        send(res, 200, '{"ok":true}');
      });
    }
    return send(res, 405, '{"error":"method"}');
  }

  if (p === '/api/icon' && req.method === 'GET') {
    const d = (u.searchParams.get('d') || '').toLowerCase();
    if (!/^(?=.{4,100}$)([a-z0-9-]+\.)+[a-z]{2,}$/.test(d)) return send(res, 400, '{"error":"bad domain"}');
    return fetchIcon(d, (err, file) => err ? send(res, 404, '{"error":"no icon"}') : send(res, 200, fs.readFileSync(file), 'image/png'));
  }

  if (req.method !== 'GET') return send(res, 405, '{"error":"method"}');
  let rel = STATIC[p];
  if (!rel && /^\/assets\/[\w.-]+$/.test(p)) rel = p.slice(1);
  if (!rel) return send(res, 404, 'Not found', 'text/plain');
  const full = path.join(ROOT, rel);
  if (!full.startsWith(ROOT) || !fs.existsSync(full)) return send(res, 404, 'Not found', 'text/plain');
  send(res, 200, fs.readFileSync(full), MIME[path.extname(full)] || 'application/octet-stream');
});

server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Close the other BlazeOS window or set PORT.` : e.message); process.exit(1); });
server.listen(PORT, HOST, () => {
  console.log(`\n  ADMIN KEY (needed for Terminal, Linux Software, Task Manager actions): ${ADMIN_KEY}\n  BlazeOS is running at http://localhost:${PORT}\n  Data folder: ${DATA}\n  Press Ctrl+C to stop.\n`);
});
