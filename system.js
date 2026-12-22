// The rest of the pretend computer: users, packages, services, jobs, network, archives, editors.
// All of it is made up. Nothing here reaches a real network or a real system.
const PKGS = { cowsay: 'a talking cow for your terminal', sl: 'a steam train for people who mistype ls', httpd: 'web server', nginx: 'small and fast web server', tree: 'show directories as a tree', htop: 'colourful process viewer', fishcam: 'live view of the fishing hole' };
const WEBPAGES = {
  'http://numbersapi.com/random': '18000 is about how many kilometres an emperor penguin can swim in a year.\n',
  'http://ice.example/weather.txt': 'Today: snow\nTomorrow: snow\nWind: rude\n',
  'http://ice.example/fish.txt': 'cod\nkrill\nsquid\n',
  'http://ice.example/status': '{"station":"floe","penguins":42,"fish":"plenty"}\n',
};
const HOSTS = { localhost: '127.0.0.1', floe: '192.168.7.2', ship: '192.168.7.9', 'ice.example': '203.0.113.7', 'www.google.com': '142.250.0.100', 'google.com': '142.250.0.100', 'numbersapi.com': '203.0.113.9' };

const initSys = o => ({
  pkgs: new Set(['bash', 'coreutils', 'grep', 'cowsay']), alias: {}, jobs: [], cron: '', at: [], seen: '', rec: null, power: '', db: null, pass: new Set(), remote: null,
  services: { cron: 'active', heater: 'inactive', radio: 'active', ssh: 'active' }, enabled: new Set(['cron', 'ssh']),
  fw: new Set(['22/tcp']), ports: [{ port: 22, pid: 300, prog: 'sshd' }, { port: 80, pid: 512, prog: 'nginx' }],
  ...o,
});

// ---- helpers ----
const root = x => { if (x.sh.user !== 'root') throw new Fail('Permission denied. This needs administrator rights: put sudo in front'); };
const table = (sh, f) => lines(sh.get(f).d).map(l => l.split(':'));
const setTable = (sh, f, rows) => { sh.get(f).d = unlines(rows.map(r => r.join(':'))); };
const userOf = (sh, n) => table(sh, '/etc/passwd').find(r => r[0] === n || r[2] === n);
const groupOf = (sh, n) => table(sh, '/etc/group').find(r => r[0] === n || r[2] === n);
const hostIp = h => { const ip = HOSTS[h] || (/^\d+(\.\d+){3}$/.test(h) ? h : null); if (!ip) throw new Fail(`${h}: Name or service not known. The practice network only knows ${Object.keys(HOSTS).join(', ')}`, 2); return ip; };
const page = u => { const k = (/^\w+:\/\//.test(u) ? u : 'http://' + u).replace(/^https:/, 'http:').replace(/\/$/, ''); hostIp(/^\w+:\/\/([^\/:]+)/.exec(k)?.[1] ?? u); if (!(k in WEBPAGES)) throw new Fail('404 Not Found. The practice network has: ' + Object.keys(WEBPAGES).join(' '), 8); return WEBPAGES[k]; };

function enterSession(sh, user, more = {}) { // su and ssh; exit goes back
  sh.stack.push({ user: sh.user, host: sh.host, root: sh.root, cwd: sh.cwd, old: sh.old, env: sh.env });
  Object.assign(sh, { user }, more);
  sh.env = { ...sh.env, USER: user, HOME: user === 'root' ? '/root' : '/home/' + user };
}
function remote(sh) {
  if (!sh.sys.remote) {
    const r = Object.assign(Object.create(Shell.prototype), { root: dir(), cwd: '/', clock: 0, user: 'root', env: {}, sys: {} });
    for (const d of ['/tmp', '/etc', '/home/pip', '/root']) r.mkdirs(d);
    r.put('/etc/hostname', 'ship\n');
    r.put('/etc/passwd', 'root:x:0:0:root:/root:/bin/bash\npip:x:1001:1001::/home/pip:/bin/bash\n');
    r.put('/etc/group', 'root:x:0:\npip:x:1001:\n');
    r.put('/home/pip/log.txt', 'Sailing north. Fish ahead.\n');
    sh.sys.remote = r;
  }
  return sh.sys.remote;
}
const target = (t, name) => { const m = /^(?:([\w-]+)@)?([\w.-]+)$/.exec(t || ''); if (!m) throw new Fail(`usage: ${name} user@host`); if (m[2] !== 'ship' && m[2] !== HOSTS.ship) throw new Fail(`Could not resolve hostname ${m[2]}. The practice network has one server, named ship`, 255); return m[1] || 'penguin'; };

function screen(x, kind, path, text, save) { // full-screen programs; the page supplies sh.onedit
  if (!x.sh.onedit) throw new Fail('needs a terminal');
  x.sh.onedit({ kind, path, text, save });
}
const editor = kind => (a, x) => {
  const p = a.filter(s => !/^[-+]/.test(s))[0];
  if (!p) throw new Fail(`name a file, for example: ${kind} notes.txt`);
  const n = x.sh.get(p);
  if (n?.t === 'd') throw new Fail(`${p} is a directory`);
  const sh = x.sh;
  screen(x, kind === 'nano' ? 'nano' : 'vi', p, n ? sh.read(p) : '', t => sh.write(p, t));
};
const pager = (a, x) => {
  const f = inputs(a.filter(s => !/^[-+]/.test(s)), x), d = f.map(i => i.d).join('');
  if (!f.length) return 1;
  x.sh.sys.seen = `${x.name} ${f[0].n}`;
  if (x.tty && x.sh.onedit) screen(x, 'less', f[0].n, d); else x.out(d);
};

const packages = (a, x) => {
  const s = x.sh.sys, [cmd, ...n] = a.filter(v => v[0] !== '-'), have = a.includes('--installed') || n[0] === 'installed';
  const list = (k, f) => x.out(k.map(p => `${p} - ${PKGS[p] || 'part of the base system'}${f && s.pkgs.has(p) ? ' [installed]' : ''}\n`).join(''));
  if (cmd === 'search') { if (!n[0]) throw new Fail('name something to search for'); list(Object.keys(PKGS).filter(p => (p + PKGS[p]).includes(n[0])), true); return; }
  if (cmd === 'list') { list(have ? [...s.pkgs].sort() : Object.keys(PKGS), !have); return; }
  if (cmd === 'info' || cmd === 'show') { if (!PKGS[n[0]]) throw new Fail(`no package named ${n[0]}`); list([n[0]], true); return; }
  if (!['install', 'remove', 'purge', 'erase', 'update', 'upgrade'].includes(cmd)) throw new Fail(`usage: ${x.name} install|remove|search|list PACKAGE`);
  root(x);
  if (/^up/.test(cmd)) { x.out('All packages are up to date.\n'); return; }
  if (!n.length) throw new Fail(`name a package to ${cmd}`);
  for (const p of n) {
    if (cmd === 'install') { if (!PKGS[p]) throw new Fail(`Unable to locate package ${p}. Try: ${x.name} search ${p[0]}`, 100); x.out(s.pkgs.has(p) ? `${p} is already the newest version.\n` : `Unpacking ${p} ...\nSetting up ${p} ... done\n`); s.pkgs.add(p); }
    else { if (!s.pkgs.has(p)) throw new Fail(`Package ${p} is not installed`); if (!PKGS[p]) throw new Fail(`${p} is part of the base system, leave it in place`); s.pkgs.delete(p); x.out(`Removing ${p} ... done\n`); }
  }
};

const power = kind => (a, x) => { if (kind === 'shutdown' && a.includes('-c')) { x.sh.sys.power = ''; x.out('Shutdown cancelled.\n'); return; } root(x); x.sh.sys.power = kind === 'shutdown' && a.includes('-r') ? 'reboot' : kind; x.out(x.sh.sys.power === 'reboot' ? 'The system is going down for reboot. Brr.\n...\nThe system is back up.\n' : 'The system is powering off. Good night.\n(A real one would stay off. This one was only pretending.)\n'); };

const pack = (sh, ps, x, rec) => {
  const e = [];
  for (const p of ps) {
    if (!sh.get(p)) { x.err(`${x.name} warning: name not matched: ${p}\n`); x.code = 12; continue; }
    walk(sh, p.replace(/(.)\/$/, '$1'), (q, n, d) => { if (!rec && d) return; e.push([n.t === 'd' ? q + '/' : q, n.t, n.t === 'd' ? '' : n.d, n.m]); });
  }
  return e;
};
const GZ = '\x1f[gzip]', ZIP = '\x1f[zip]';
function gz(a, x) {
  const { f, a: ps } = opts(a, 'kdcvf123456789r', { keep: 'k', decompress: 'd', stdout: 'c' }), sh = x.sh, un = f.d || x.name !== 'gzip', out = f.c || x.name === 'zcat';
  if (!ps.length) { if (x.in === null) throw new Fail('name a file'); x.out(un ? x.in.replace(GZ, '') : GZ + x.in); return; }
  for (let p of ps) {
    if (un && !sh.get(p) && sh.get(p + '.gz')) p += '.gz';
    let d;
    try { d = sh.read(p); } catch (e) { x.err(`${x.name}: ${e.message}\n`); x.code = 1; continue; }
    if (un && !/\.t?gz$/.test(p)) { x.err(`${x.name}: ${p}: unknown suffix -- ignored\n`); x.code = 2; continue; }
    if (un && !d.startsWith(GZ) && !d.startsWith(TAR)) { x.err(`${x.name}: ${p}: not in gzip format\n`); x.code = 1; continue; }
    if (!un && /\.gz$/.test(p)) { x.err(`gzip: ${p} already has .gz suffix -- unchanged\n`); x.code = 2; continue; }
    const r = un ? d.replace(GZ, '') : GZ + d, to = un ? p.replace(/\.tgz$/, '.tar').replace(/\.gz$/, '') : p + '.gz';
    if (out) { x.out(r); continue; }
    if (sh.get(to) && !f.f) { x.err(`${x.name}: ${to} already exists; use -f to replace it\n`); x.code = 2; continue; }
    sh.write(to, r);
    if (!f.k) sh.drop(p);
  }
}

// A calculator with bc's rules: whole-number division unless scale is set.
function bc(src, scale, out) {
  const vars = {};
  const cut = (v, s) => { const k = 10 ** Math.min(s, 15); return { v: Math.trunc(v * k + Math.sign(v) * 1e-9) / k, s }; };
  for (const st of src.replace(/#.*|\/\*[^]*?\*\//g, '').split(/[;\n]/)) {
    const t = st.match(/\d*\.\d+|\d+\.?|[a-z_]\w*|[<>=!]=|\S/g);
    if (!t) continue;
    let i = 0;
    const bad = () => { throw new Fail('syntax error: ' + st.trim()); };
    const prim = () => {
      const k = t[i++];
      if (k === '(') { const v = cmpr(); if (t[i++] !== ')') bad(); return v; }
      if (k === '-') { const v = prim(); return { v: -v.v, s: v.s }; }
      if (/^[\d.]/.test(k || '')) return { v: +k, s: (k.split('.')[1] || '').length };
      if (k === 'sqrt' && t[i] === '(') { const v = prim(); if (v.v < 0) throw new Fail('square root of a negative number'); return cut(Math.sqrt(v.v), Math.max(scale, v.s)); }
      if (/^[a-z]/.test(k || '')) return k === 'scale' ? { v: scale, s: 0 } : vars[k] || { v: 0, s: 0 };
      return bad();
    };
    const pow = () => { const a = prim(); if (t[i] !== '^') return a; i++; const b = pow(); return b.v < 0 ? cut(a.v ** b.v, scale) : cut(a.v ** b.v, Math.min(a.s * b.v, Math.max(scale, a.s))); };
    const mul = () => { let a = pow(); while (/^[*\/%]$/.test(t[i])) { const o = t[i++], b = pow(); if (o !== '*' && !b.v) throw new Fail('Divide by zero'); a = o === '*' ? cut(a.v * b.v, Math.min(a.s + b.s, Math.max(scale, a.s, b.s))) : o === '/' ? cut(a.v / b.v, scale) : cut(a.v - cut(a.v / b.v, scale).v * b.v, Math.max(scale + b.s, a.s)); } return a; };
    const add = () => { let a = mul(); while (t[i] === '+' || t[i] === '-') { const o = t[i++], b = mul(); a = cut(o === '+' ? a.v + b.v : a.v - b.v, Math.max(a.s, b.s)); } return a; };
    const cmpr = () => { const a = add(); if (!/^([<>=!]=|[<>])$/.test(t[i])) return a; const o = t[i++], b = add(); return { v: +{ '<': a.v < b.v, '>': a.v > b.v, '<=': a.v <= b.v, '>=': a.v >= b.v, '==': a.v === b.v, '!=': a.v !== b.v }[o], s: 0 }; };
    if (t[0] === 'quit') return;
    if (/^[a-z]/.test(t[0]) && t[1] === '=') { i = 2; const v = cmpr(); if (i < t.length) bad(); if (t[0] === 'scale') scale = Math.max(0, Math.min(15, Math.trunc(v.v))); else vars[t[0]] = v; continue; }
    const r = cmpr();
    if (i < t.length) bad();
    out((r.v === 0 ? '0' : r.v.toFixed(r.s).replace(/^(-?)0\./, '$1.')) + '\n');
  }
}

Object.assign(CMDS, {
  // ---- users ----
  whoami: (a, x) => { x.out(x.sh.user + '\n'); },
  id(a, x) {
    const n = a.filter(s => s[0] !== '-')[0] || x.sh.user, u = userOf(x.sh, n);
    if (!u) throw new Fail(`'${n}': no such user`);
    const g = table(x.sh, '/etc/group').filter(r => r[2] === u[3] || (r[3] || '').split(',').includes(u[0]));
    if (a.includes('-u')) { x.out(u[2] + '\n'); return; }
    x.out(`uid=${u[2]}(${u[0]}) gid=${u[3]}(${groupOf(x.sh, u[3])?.[0] ?? u[3]}) groups=${g.map(r => `${r[2]}(${r[0]})`).join(',')}\n`);
  },
  groups(a, x) { const u = userOf(x.sh, a[0] || x.sh.user); if (!u) throw new Fail(`'${a[0]}': no such user`); x.out((a[0] ? a[0] + ' : ' : '') + table(x.sh, '/etc/group').filter(r => r[2] === u[3] || (r[3] || '').split(',').includes(u[0])).map(r => r[0]).join(' ') + '\n'); },
  sudo(a, x) {
    if (!a.length) throw new Fail('usage: sudo COMMAND');
    const sh = x.sh, was = sh.user, deep = sh.stack.length;
    if (a[0] === '-i' || a[0] === '-s') { enterSession(sh, 'root'); return; }
    sh.user = 'root';
    try { return sh.exec(a, x.in, x.out, x.err, x.tty); } finally { if (sh.stack.length > deep) sh.stack[deep].user = was; else if (sh.stack.length === deep) sh.user = was; }
  },
  su(a, x) {
    const n = a.filter(s => s[0] !== '-')[0] || 'root', sh = x.sh, u = userOf(sh, n);
    if (!u) throw new Fail(`user ${n} does not exist`);
    if (n === 'root' && sh.user !== 'root') throw new Fail('Authentication failure. Nobody knows the root password here. Use sudo su');
    enterSession(sh, n);
    if (a.includes('-') || a.includes('-l')) sh.cwd = sh.get(sh.env.HOME) ? sh.env.HOME : '/';
  },
  exit(a, x) {
    const sh = x.sh, r = sh.sys.rec;
    if (r) { sh.sys.rec = null; sh.write(r.file, r.text + 'Script done.\n'); x.out(`Script done, output log file is '${r.file}'.\n`); return; }
    const s = sh.stack.pop();
    if (!s) { x.err('There is nowhere to go. It is ice in every direction.\n'); return; }
    if (s.host !== sh.host) x.out(`Connection to ${sh.host} closed.\n`);
    Object.assign(sh, s);
  },
  useradd(a, x) {
    const { f, a: [n] } = opts(a, 'mMs:G:g:c:d:u:r'), sh = x.sh;
    root(x);
    if (!/^[a-z_][\w-]*$/.test(n || '')) throw new Fail(n ? `invalid user name '${n}'` : 'name the new user', 2);
    if (userOf(sh, n)) throw new Fail(`user '${n}' already exists`, 9);
    const p = table(sh, '/etc/passwd'), g = table(sh, '/etc/group'), id = f.u || String(Math.max(1000, ...p.map(r => +r[2]), ...g.map(r => +r[2])) + 1);
    for (const w of (f.G || '').split(',').filter(Boolean)) { const r = g.find(q => q[0] === w); if (!r) throw new Fail(`group '${w}' does not exist`, 6); r[3] = [r[3], n].filter(Boolean).join(','); }
    setTable(sh, '/etc/passwd', [...p, [n, 'x', id, id, f.c || '', f.d || '/home/' + n, f.s || '/bin/sh']]);
    setTable(sh, '/etc/group', [...g, [n, 'x', id, '']]);
    if (f.m) sh.mkdirs(f.d || '/home/' + n).o = n;
  },
  usermod(a, x) {
    const { f, a: [n] } = opts(a, 'aG:s:l:c:d:L U'), sh = x.sh;
    root(x);
    const p = table(sh, '/etc/passwd'), g = table(sh, '/etc/group'), u = p.find(r => r[0] === n);
    if (!u) throw new Fail(n ? `user '${n}' does not exist` : 'name the user', 6);
    if (f.G) {
      const w = f.G.split(',');
      for (const k of w) if (!g.some(r => r[0] === k)) throw new Fail(`group '${k}' does not exist`, 6);
      for (const r of g) { const m = (r[3] || '').split(',').filter(Boolean); r[3] = (w.includes(r[0]) ? [...new Set([...m, n])] : f.a ? m : m.filter(q => q !== n)).join(','); }
      setTable(sh, '/etc/group', g);
    }
    if (f.s) u[6] = f.s;
    if (f.c) u[4] = f.c;
    if (f.l) u[0] = f.l;
    setTable(sh, '/etc/passwd', p);
  },
  userdel(a, x) {
    const { f, a: [n] } = opts(a, 'rf'), sh = x.sh;
    root(x);
    if (!userOf(sh, n)) throw new Fail(n ? `user '${n}' does not exist` : 'name the user', 6);
    if (n === 'root' || n === 'penguin') throw new Fail(`user ${n} is currently used by process 1`, 8);
    setTable(sh, '/etc/passwd', table(sh, '/etc/passwd').filter(r => r[0] !== n));
    setTable(sh, '/etc/group', table(sh, '/etc/group').filter(r => r[0] !== n).map(r => [...r.slice(0, 3), (r[3] || '').split(',').filter(m => m !== n).join(',')]));
    if (f.r && sh.get('/home/' + n)) sh.drop('/home/' + n);
  },
  groupadd(a, x) {
    const { f, a: [n] } = opts(a, 'g:rf'), sh = x.sh, g = table(sh, '/etc/group');
    root(x);
    if (!/^[a-z_][\w-]*$/.test(n || '')) throw new Fail(n ? `'${n}' is not a valid group name` : 'name the new group', 3);
    if (groupOf(sh, n)) throw new Fail(`group '${n}' already exists`, 9);
    setTable(sh, '/etc/group', [...g, [n, 'x', f.g || String(Math.max(1000, ...g.map(r => +r[2])) + 1), '']]);
  },
  groupdel(a, x) {
    root(x);
    const g = groupOf(x.sh, a[0]);
    if (!g) throw new Fail(a[0] ? `group '${a[0]}' does not exist` : 'name the group', 6);
    if (table(x.sh, '/etc/passwd').some(r => r[3] === g[2])) throw new Fail(`cannot remove the primary group of a user`, 8);
    setTable(x.sh, '/etc/group', table(x.sh, '/etc/group').filter(r => r[0] !== a[0]));
  },
  passwd(a, x) {
    const n = a.filter(s => s[0] !== '-')[0] || x.sh.user;
    if (n !== x.sh.user) root(x);
    if (!userOf(x.sh, n)) throw new Fail(`user '${n}' does not exist`);
    x.sh.sys.pass.add(n);
    x.out(`New password: ********\nRetype new password: ********\npasswd: password updated successfully\n(A real system waits for you to type the password. It is typed for you here.)\n`);
  },
  chown: (a, x) => own(a, x, true),
  chgrp: (a, x) => own(a, x, false),

  // ---- another computer ----
  ssh(a, x) {
    a = a.flatMap((s, i) => /^-[pil]$/.test(s) || /^-[pil]$/.test(a[i - 1] || '') || s[0] === '-' && i === 0 ? [] : [s]);
    const u = target(a[0], 'ssh'), sh = x.sh, r = remote(sh);
    r.mkdirs('/home/' + u);
    enterSession(sh, u, { host: 'ship', root: r.root });
    sh.cwd = u === 'root' ? '/root' : '/home/' + u;
    if (a.length > 1) { const c = sh.runList(a.slice(1).join(' '), (fd, s) => (fd === 1 ? x.out : x.err)(s), false); Object.assign(sh, sh.stack.pop()); return c; }
    x.out('Welcome aboard ship. Type exit to come back.\n');
  },
  scp(a, x) {
    const { f, a: ps } = opts(a, 'rP:i:pC'), sh = x.sh;
    if (ps.length < 2) throw new Fail('usage: scp FILE user@host:PATH');
    const to = ps.pop(), R = s => { const m = /^([^\/:]+):(.*)$/.exec(s); if (!m) return [sh, s]; const u = target(m[1], 'scp'), r = remote(sh), h = u === 'root' ? '/root' : '/home/' + u; r.mkdirs(h); r.cwd = h; return [r, m[2].replace(/^~\/?/, '') || '.']; };
    for (const p of ps) {
      const [A, q] = R(p), [B, w] = R(to), n = A.get(q);
      if (!n) throw new Fail(`${q}: No such file or directory`);
      if (n.t === 'd' && !f.r) throw new Fail(`${q}: not a regular file. Add -r for directories`);
      const t = into(B, A.abs(q), w), c = clone(n);
      B.add(t, c);
      x.out(`${base(A.abs(q))}    100%  ${size(n)}     1.2MB/s   00:00\n`);
    }
  },

  // ---- small tools ----
  less: pager, more: pager,
  nano: editor('nano'), vi: editor('vi'), vim: editor('vi'),
  date(a, x) {
    const d = new Date(), p = (n, w = 2) => String(n).padStart(w, '0'), D = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()], M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d.getMonth()];
    const Y = d.getFullYear(), m = p(d.getMonth() + 1), dd = p(d.getDate()), H = p(d.getHours()), I = p(d.getHours() % 12 || 12), N = p(d.getMinutes()), S = p(d.getSeconds());
    const f = a.find(s => s[0] === '+');
    if (!f && a.some(s => s[0] === '%')) throw new Fail(`invalid date '${a[0]}'. A format starts with a plus: date +${a[0]}`);
    const k = { Y, m, d: dd, H, I, M: N, S, y: p(Y % 100), F: `${Y}-${m}-${dd}`, D: `${m}/${dd}/${p(Y % 100)}`, T: `${H}:${N}:${S}`, R: `${H}:${N}`, a: D.slice(0, 3), A: D, b: M.slice(0, 3), B: M, e: String(d.getDate()).padStart(2), p: d.getHours() < 12 ? 'AM' : 'PM', s: Math.floor(d / 1000), u: d.getDay() || 7, n: '\n', '%': '%' };
    x.out((f ? f.slice(1).replace(/%(.)/g, (q, c) => k[c] ?? q) : `${k.a} ${k.b} ${k.e} ${k.T} ${Y}`) + '\n');
  },
  cal(a, x) {
    const now = new Date(), n = a.filter(s => /^\d+$/.test(s)).map(Number), y = n[n.length - 1] ?? now.getFullYear();
    const one = m => { const s = new Date(y, m, 1).getDay(), c = new Date(y, m + 1, 0).getDate(), t = `${CAL[m]} ${y}`, d = [...Array(s).fill('  '), ...Array.from({ length: c }, (_, i) => String(i + 1).padStart(2))]; let o = ' '.repeat(Math.floor((20 - t.length) / 2)) + t + '\nSu Mo Tu We Th Fr Sa\n'; for (let i = 0; i < d.length; i += 7) o += d.slice(i, i + 7).join(' ') + '\n'; return o; };
    if (n.length > 1 && (n[0] < 1 || n[0] > 12)) throw new Fail(`${n[0]} is not a month: use 1 to 12`);
    x.out(n.length === 1 || a.includes('-y') ? CAL.map((_, m) => one(m)).join('\n') : one(n.length ? n[0] - 1 : now.getMonth()));
  },
  bc(a, x) {
    const l = a.includes('-l'), fs = a.filter(s => s[0] !== '-');
    if (!fs.length && x.in === null) throw new Fail("opens a calculator you type into. Here, pipe the sum in: echo '2 + 3' | bc");
    bc(inputs(fs, x).map(i => i.d).join('\n'), l ? 15 : 0, x.out);
  },
  alias(a, x) {
    const t = x.sh.sys.alias, show = n => x.out(`alias ${n}='${t[n]}'\n`);
    if (!a.length) Object.keys(t).sort().forEach(show);
    for (const s of a) { const [n, v] = s.split(/=(.*)/s); if (v !== undefined) { if (/[|&;<>]/.test(v)) throw new Fail('aliases with pipes are not available in this practice shell'); t[n] = v; } else if (n in t) show(n); else { x.err(`bash: alias: ${n}: not found\n`); x.code = 1; } }
  },
  unalias: (a, x) => { for (const n of a) { if (!(n in x.sh.sys.alias)) throw new Fail(`${n}: not found`); delete x.sh.sys.alias[n]; } },
  script(a, x) {
    const { f, a: [p] } = opts(a, 'aqc:'), file = p || 'typescript', head = `Script started on ${new Date().toDateString()}\n`;
    if (f.c) { let o = ''; x.sh.runList(f.c, (fd, s) => { o += s; x.out(s); }, false); x.sh.write(file, head + o + 'Script done.\n'); return; }
    if (x.sh.sys.rec) throw new Fail('already recording. Type exit to stop');
    x.sh.write(file, '');
    x.sh.sys.rec = { file, text: head };
    x.out(`Script started, output log file is '${file}'. Type exit to stop recording.\n`);
  },
  split(a, x) {
    a = a.flatMap(s => /^-\d+$/.test(s) ? ['-l', s.slice(1)] : [s]);
    const { f, a: [p = '-', pre = 'x'] } = opts(a, 'l:b:da:', { lines: 'l', bytes: 'b' }), d = inputs([p], x)[0]?.d;
    if (d === undefined) return 1;
    const n = +(f.b || f.l || 1000), parts = [];
    if (!(n > 0)) throw new Fail(`invalid number of lines: '${f.l}'`);
    if (f.b) for (let i = 0; i < d.length; i += n) parts.push(d.slice(i, i + n)); else { const l = d.split(/(?<=\n)/).filter(Boolean); for (let i = 0; i < l.length; i += n) parts.push(l.slice(i, i + n).join('')); }
    if (parts.length > 600) throw new Fail('that makes too many files for this practice shell');
    parts.forEach((s, i) => x.sh.write(pre + (f.d ? String(i).padStart(2, '0') : String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26)), s));
  },
  shuf(a, x) {
    const { f, a: ps } = opts(a, 'n:ei:r'), r = /^(\d+)-(\d+)$/.exec(f.i || '');
    if (r && r[2] - r[1] > 10000) throw new Fail('that range is too big for this practice shell');
    const l = f.e ? ps : r ? Array.from({ length: r[2] - r[1] + 1 }, (_, i) => String(+r[1] + i)) : allLines(ps, x);
    for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; }
    x.out(unlines(f.n ? l.slice(0, +f.n) : l));
  },
  cmp(a, x) {
    const { f, a: ps } = opts(a, 'sl');
    if (ps.length !== 2) throw new Fail('usage: cmp FILE1 FILE2', 2);
    const [p, q] = ps.map(n => { try { return x.sh.read(n); } catch (e) { e.code = 2; throw e; } });
    if (p === q) return 0;
    let i = 0;
    while (i < p.length && i < q.length && p[i] === q[i]) i++;
    if (!f.s) { if (i === p.length || i === q.length) x.err(`cmp: EOF on ${i === p.length ? ps[0] : ps[1]} after byte ${i}, ${(p.length < q.length ? p : q).endsWith('\n') ? `line ${p.slice(0, i).split('\n').length - 1}` : `in line ${p.slice(0, i).split('\n').length}`}\n`); else x.out(`${ps[0]} ${ps[1]} differ: byte ${i + 1}, line ${p.slice(0, i).split('\n').length}\n`); }
    return 1;
  },
  fold(a, x) {
    a = a.flatMap(s => /^-\d+$/.test(s) ? ['-w', s.slice(1)] : [s]);
    const { f, a: ps } = opts(a, 'w:sb', { width: 'w' }), w = +(f.w || 80);
    if (!(w > 0)) throw new Fail(`invalid number of columns: '${f.w}'`);
    x.out(unlines(allLines(ps, x).flatMap(l => { const o = []; while (l.length > w) { const k = f.s ? l.lastIndexOf(' ', w - 1) + 1 || w : w; o.push(l.slice(0, k)); l = l.slice(k); } return [...o, l]; })));
  },
  truncate(a, x) {
    const { f, a: ps } = opts(a, 's:c', { size: 's' }), m = /^([-+]?)(\d+)([KMG]?)B?$/i.exec(f.s || '');
    if (!m) throw new Fail(f.s ? `Invalid number: '${f.s}'` : "you must specify '--size' (-s)");
    if (!ps.length) throw new Fail('missing file operand');
    for (const p of ps) {
      if (!x.sh.get(p)) { if (f.c) continue; x.sh.write(p, ''); }
      const n = x.sh.get(p);
      if (n.t === 'd') throw new Fail(`cannot open '${p}' for writing: Is a directory`);
      const k = m[2] * { '': 1, K: 1024, M: 1048576, G: 1073741824 }[m[3].toUpperCase()], t = Math.max(0, m[1] === '+' ? size(n) + k : m[1] === '-' ? size(n) - k : k), d = n.d;
      x.sh.write(p, t <= d.length ? d.slice(0, t) : t < 65536 ? d.padEnd(t, '\0') : d);
      if (t > x.sh.get(p).d.length) x.sh.get(p).sz = t;
    }
  },
  updatedb: (a, x) => { root(x); x.sh.sys.db = everything(x.sh); },
  locate(a, x) {
    const { f, a: [p] } = opts(a, 'icn:'), sh = x.sh;
    if (!p) throw new Fail('no pattern to search for specified');
    const r = /[*?[]/.test(p) ? globRe(p.replace(/\*/g, '\u0001')).source.replace(/\u0001/g, '.*') : null, re = r && new RegExp(r, f.i ? 'i' : ''), l = (sh.sys.db ||= everything(sh)).filter(q => re ? re.test(q) : f.i ? q.toLowerCase().includes(p.toLowerCase()) : q.includes(p));
    x.out(f.c ? l.length + '\n' : unlines(l.slice(0, +f.n || undefined)));
    return l.length ? 0 : 1;
  },

  // ---- archives ----
  gzip: gz, gunzip: gz, zcat: gz,
  zip(a, x) {
    const { f, a: [z, ...ps] } = opts(a, 'rqj'), n = /\.\w+$/.test(z || '') ? z : z + '.zip';
    if (!ps.length) throw new Fail('usage: zip [-r] ARCHIVE.zip FILE...', 16);
    const old = x.sh.get(n) ? JSON.parse(x.sh.read(n).slice(ZIP.length)) : [], e = pack(x.sh, ps, x, f.r);
    if (!e.length) throw new Fail(`Nothing to do! (${n})`, 12);
    if (!f.q) x.out(e.map(([p]) => `  adding: ${p} (stored 0%)\n`).join(''));
    x.sh.write(n, ZIP + JSON.stringify([...old.filter(o => !e.some(q => q[0] === o[0])), ...e]));
  },
  unzip(a, x) {
    const { f, a: [z, ...ps] } = opts(a, 'lqod:n'), n = z && !x.sh.get(z) && x.sh.get(z + '.zip') ? z + '.zip' : z;
    if (!z) throw new Fail('usage: unzip [-l] ARCHIVE.zip', 10);
    const d = x.sh.read(n);
    if (!d.startsWith(ZIP)) throw new Fail(`${n} is not a zip archive`, 9);
    const e = JSON.parse(d.slice(ZIP.length)).filter(q => !ps.length || ps.includes(q[0]));
    if (!f.q || f.l) x.out(`Archive:  ${n}\n`);
    if (f.l) { x.out('  Length   Name\n---------  ----\n' + e.map(q => String(q[2].length).padStart(9) + '  ' + q[0] + '\n').join('') + '---------  ----\n' + String(e.reduce((s, q) => s + q[2].length, 0)).padStart(9) + `  ${e.length} files\n`); return; }
    for (const [p, t, b, m] of e) {
      const to = (f.d ? f.d + '/' : '') + p;
      if (t === 'd') { x.sh.mkdirs(x.sh.abs(to)); continue; }
      if (x.sh.get(to) && !f.o) { x.err(`${to} already exists; use -o to replace it\n`); x.code = 1; continue; }
      x.sh.mkdirs(dirOf(x.sh.abs(to)));
      x.sh.add(x.sh.abs(to), file(b, m));
      if (!f.q) x.out(` extracting: ${to}\n`);
    }
  },

  // ---- downloads, packages, services ----
  curl(a, x) {
    const { f, a: [u] } = opts(a, 'sLo:OfSiX:H:d:kI', { silent: 's', output: 'o' });
    if (!u) throw new Fail('usage: curl [-o FILE] URL', 2);
    if (f.I) { page(u); x.out('HTTP/1.1 200 OK\nContent-Type: text/plain\n'); return; }
    const d = page(u);
    if (f.o || f.O) x.sh.write(f.o || base(u), d); else x.out(d);
  },
  wget(a, x) {
    const { f, a: [u] } = opts(a, 'qO:cP:');
    if (!u) throw new Fail('missing URL');
    const d = page(u), n = f.O || (f.P ? f.P + '/' : '') + base(u);
    if (n === '-') { x.out(d); return; }
    x.sh.write(n, d);
    if (!f.q) x.out(`Connecting to ${/^(?:\w+:\/\/)?([^\/]+)/.exec(u)[1]}... connected.\nHTTP request sent, awaiting response... 200 OK\n'${n}' saved [${d.length}/${d.length}]\n`);
  },
  apt: packages, 'apt-get': packages, yum: packages, dnf: packages,
  rpm(a, x) { if (!/^-q/.test(a[0] || '')) throw new Fail('try: rpm -qa'); const p = [...x.sh.sys.pkgs].sort(); if (a[0].includes('a')) { x.out(p.map(n => n + '-1.0.x86_64\n').join('')); return; } if (!p.includes(a[1])) { x.out(`package ${a[1]} is not installed\n`); return 1; } x.out(a[1] + '-1.0.x86_64\n'); },
  dpkg(a, x) {
    if (!/^-[ls]$/.test(a[0] || '')) throw new Fail('try: dpkg -l');
    const p = [...x.sh.sys.pkgs].sort().filter(n => !a[1] || globRe(a[1]).test(n));
    if (!p.length) { x.err(`dpkg-query: no packages found matching ${a[1]}\n`); return 1; }
    x.out(p.map(n => `ii  ${n.padEnd(12)} 1.0  amd64  ${PKGS[n] || 'part of the base system'}\n`).join(''));
  },
  systemctl(a, x) {
    const s = x.sh.sys, [cmd = 'list-units', ...n] = a.filter(v => v[0] !== '-');
    if (cmd === 'list-units' || cmd === 'list-unit-files') { const all = a.includes('--all') || a.includes('-a'); x.out('UNIT               ACTIVE\n' + Object.keys(s.services).sort().filter(k => all || s.services[k] === 'active').map(k => (k + '.service').padEnd(19) + s.services[k] + '\n').join('')); return; }
    if (cmd === 'daemon-reload') return root(x);
    if (!n.length) throw new Fail(`name a service, for example: systemctl ${cmd} radio`);
    if (!/^(start|stop|restart|reload|status|enable|disable|is-active|is-enabled)$/.test(cmd)) throw new Fail(`Unknown command verb ${cmd}.`);
    for (let k of n) {
      k = k.replace(/\.service$/, '');
      if (!(k in s.services)) throw new Fail(`Unit ${k}.service could not be found.`, 5);
      if (cmd === 'status') { x.out(`${k}.service\n   Loaded: loaded (${s.enabled.has(k) ? 'enabled' : 'disabled'})\n   Active: ${s.services[k]}${s.services[k] === 'active' ? ' (running)' : ' (dead)'}\n`); x.code = s.services[k] === 'active' ? 0 : 3; }
      else if (cmd === 'is-active') { x.out(s.services[k] + '\n'); x.code = s.services[k] === 'active' ? 0 : 3; }
      else if (cmd === 'is-enabled') x.out(s.enabled.has(k) ? 'enabled\n' : 'disabled\n');
      else { root(x); if (cmd === 'enable') s.enabled.add(k); else if (cmd === 'disable') s.enabled.delete(k); else s.services[k] = cmd === 'stop' ? 'inactive' : 'active'; if (cmd === 'enable' && a.includes('--now')) s.services[k] = 'active'; }
    }
  },

  // ---- machine information ----
  hostname: (a, x) => { x.out(x.sh.host + '\n'); },
  arch: (a, x) => { x.out('x86_64\n'); },
  uname: (a, x) => { const h = x.sh.host; x.out(a.includes('-a') ? `Linux ${h} 6.8.0-ice #1 SMP x86_64 GNU/Linux\n` : a.includes('-r') ? '6.8.0-ice\n' : a.includes('-m') ? 'x86_64\n' : a.includes('-n') ? h + '\n' : 'Linux\n'); },
  lscpu: (a, x) => { x.out('Architecture:          x86_64\nCPU(s):                4\nThread(s) per core:    2\nCore(s) per socket:    2\nModel name:            Icicle i4 @ 2.40GHz\n'); },
  lsblk: (a, x) => { x.out('NAME     SIZE TYPE MOUNTPOINT\nsda       50G disk\n|-sda1    40G part /\n`-sda2    10G part /backup\nsdb        8G disk\n'); },
  free: (a, x) => { x.out(a.includes('-h') ? '         total   used   free\nMem:      7.7G   2.1G   5.6G\nSwap:     2.0G     0B   2.0G\n' : a.includes('-m') ? '         total   used   free\nMem:      7900   2100   5800\nSwap:     2048      0   2048\n' : '         total     used     free\nMem:   8089600  2150400  5939200\nSwap:  2097152        0  2097152\n'); },
  top(a, x) { const P = [...x.sh.procs].sort((p, q) => q.cpu - p.cpu), c = P.reduce((s, p) => s + p.cpu, 0); x.out(`top - up 42 days, 1 user\nTasks: ${P.length} total\n%Cpu(s): ${Math.min(100, c).toFixed(1)} used\nMiB Mem: 7900 total, 5800 free, 2100 used\n\n    PID USER     %CPU %MEM COMMAND\n` + P.map(p => `${String(p.pid).padStart(7)} ${p.user.padEnd(8)} ${p.cpu.toFixed(1).padStart(4)} ${(p.pid % 7 / 2).toFixed(1).padStart(4)} ${p.cmd}\n`).join('') + '(The real top keeps refreshing until you press q.)\n'); },

  // ---- jobs ----
  jobs: (a, x) => { const j = x.sh.sys.jobs; x.out(j.map((k, i) => `[${k.n}]${i === j.length - 1 ? '+' : '-'}  ${k.st.padEnd(9)} ${a.includes('-l') ? k.pid + ' ' : ''}${k.cmd}${k.st === 'Running' ? ' &' : ''}\n`).join('')); },
  bg(a, x) { const j = jobOf(a, x); if (j.st === 'Running') throw new Fail(`job ${j.n} already in background`); j.st = 'Running'; x.sh.sys.last = 'bg'; x.out(`[${j.n}]+ ${j.cmd} &\n`); },
  fg(a, x) { const j = jobOf(a, x), s = x.sh; s.sys.jobs = s.sys.jobs.filter(k => k !== j); s.procs = s.procs.filter(p => p.pid !== j.pid); s.sys.last = 'fg'; x.out(`${j.cmd}\n(You watch it until it finishes.)\n`); },
  nohup(a, x) { if (!a.length) throw new Fail('missing operand'); if (x.tty) { x.err("nohup: ignoring input and appending output to 'nohup.out'\n"); return x.sh.exec(a, x.in, s => x.sh.write('nohup.out', s, true), s => x.sh.write('nohup.out', s, true), false); } return x.sh.exec(a, x.in, x.out, x.err, false); },

  // ---- network ----
  ifconfig: (a, x) => { x.out(`eth0: flags=4163<UP,BROADCAST,RUNNING>  mtu 1500\n        inet ${HOSTS[x.sh.host]}  netmask 255.255.255.0  broadcast 192.168.7.255\n\nlo: flags=73<UP,LOOPBACK,RUNNING>  mtu 65536\n        inet 127.0.0.1  netmask 255.0.0.0\n`); },
  ip(a, x) { if (!/^a/.test(a[0] || '')) throw new Fail('try: ip addr'); x.out(`1: lo: <LOOPBACK,UP>\n    inet 127.0.0.1/8 scope host lo\n2: eth0: <BROADCAST,UP>\n    inet ${HOSTS[x.sh.host]}/24 scope global eth0\n`); },
  ping(a, x) {
    const { f, a: [h] } = opts(a, 'c:i:W:'), n = Math.min(+(f.c || 4), 20);
    if (!h) throw new Fail('usage: ping [-c COUNT] HOST', 2);
    const ip = hostIp(h);
    x.out(`PING ${h} (${ip}) 56(84) bytes of data.\n` + Array.from({ length: n }, (_, i) => `64 bytes from ${ip}: icmp_seq=${i + 1} ttl=57 time=${11 + i * 3 % 5}.${i + 2} ms\n`).join('') + `\n--- ${h} ping statistics ---\n${n} packets transmitted, ${n} received, 0% packet loss\n${f.c ? '' : '(The real ping goes on until you press Ctrl+C.)\n'}`);
  },
  telnet(a, x) {
    if (a.length < 2) throw new Fail('usage: telnet HOST PORT');
    const ip = hostIp(a[0]), p = +a[1], up = /^127|7\.2$/.test(ip) ? x.sh.sys.ports.some(q => q.port === p) : [22, 80, 443].includes(p);
    x.out(`Trying ${ip}...\n`);
    if (!up) { x.err('telnet: Unable to connect to remote host: Connection refused\n'); return 1; }
    x.sh.sys.last = `telnet ${ip} ${p}`;
    x.out(`Connected to ${a[0]}.\nConnection closed. (The port is open.)\n`);
  },
  netstat: (a, x) => { x.out('Proto Local Address      Foreign Address    State    PID/Program\n' + x.sh.sys.ports.map(p => `tcp   ${('0.0.0.0:' + p.port).padEnd(18)} 0.0.0.0:*          LISTEN   ${p.pid}/${p.prog}\n`).join('')); },
  traceroute(a, x) { const h = a.filter(s => s[0] !== '-')[0]; if (!h) throw new Fail('usage: traceroute HOST'); const ip = hostIp(h); x.out(`traceroute to ${h} (${ip}), 30 hops max\n 1  igloo-router (192.168.7.1)  1.2 ms\n 2  satellite (198.51.100.4)  240.8 ms\n 3  mainland (198.51.100.9)  251.3 ms\n 4  ${h} (${ip})  255.0 ms\n`); },
  'firewall-cmd'(a, x) {
    const s = x.sh.sys;
    root(x);
    if (!a.length) throw new Fail('try: firewall-cmd --list-all');
    for (const o of a) {
      const [k, v] = o.split('=');
      if (k === '--list-all') x.out(`public (active)\n  interfaces: eth0\n  services: ssh\n  ports: ${[...s.fw].join(' ')}\n`);
      else if (k === '--list-ports') x.out([...s.fw].join(' ') + '\n');
      else if (k === '--state') x.out('running\n');
      else if (k === '--reload') x.out('success\n');
      else if (k === '--add-port' || k === '--remove-port') { if (!/^\d+(-\d+)?\/(tcp|udp)$/.test(v || '')) throw new Fail(`INVALID_PORT: ${v || ''}. Write it as 8080/tcp`, 102); s.fw[k === '--add-port' ? 'add' : 'delete'](v); x.out('success\n'); }
      else if (k !== '--permanent' && k !== '--zone') throw new Fail(`unrecognized arguments: ${o}`, 2);
    }
  },

  // ---- power and schedules ----
  reboot: power('reboot'), shutdown: power('shutdown'), poweroff: power('poweroff'),
  at(a, x) {
    const s = x.sh.sys;
    if (a[0] === '-l') return CMDS.atq([], x);
    if (!a.length) throw new Fail('Garbled time. Example: echo ./feed.sh | at 18:00');
    if (!/^(\d{1,2}(:?\d{2})?\s*([ap]m)?|noon|midnight|teatime|now)\b/i.test(a.join(' '))) throw new Fail(`Garbled time: ${a.join(' ')}`);
    if (x.in === null) throw new Fail('waits for you to type commands. Here, pipe them in: echo ./feed.sh | at ' + a.join(' '));
    s.at.push({ n: (s.at.at(-1)?.n || 0) + 1, when: a.join(' '), cmd: x.in.trim() });
    x.out(`job ${s.at.at(-1).n} at ${a.join(' ')}\n`);
  },
  atq: (a, x) => { x.out(x.sh.sys.at.map(j => `${j.n}\t${j.when}\t${x.sh.user}\n`).join('')); },
  atrm: (a, x) => { for (const n of a) { if (!x.sh.sys.at.some(j => j.n === +n)) throw new Fail(`Cannot find jobid ${n}`); x.sh.sys.at = x.sh.sys.at.filter(j => j.n !== +n); } },
  crontab(a, x) {
    const s = x.sh.sys, set = t => { for (const l of lines(t)) if (l.trim() && !/^\s*(#|\w+=)/.test(l) && !/^\s*(@\w+\s+\S|(([\d*,\/-]|[A-Za-z]{3})+\s+){5}\S)/.test(l)) throw new Fail(`bad line: "${l}". It needs five time fields, then a command`); s.cron = t; };
    if (a[0] === '-l') { if (!s.cron) throw new Fail(`no crontab for ${x.sh.user}`); x.out(s.cron); }
    else if (a[0] === '-r') s.cron = '';
    else if (a[0] === '-e') screen(x, 'nano', 'crontab', s.cron || '# minute hour day month weekday command\n', set);
    else if (a[0] === '-' || !a.length && x.in !== null) { if (x.in === null) throw new Fail('no input. Pipe a line in with |'); set(x.in); }
    else if (a[0]) set(x.sh.read(a[0]));
    else throw new Fail('usage: crontab -l, crontab -e, or crontab FILE');
  },
  cowsay: (a, x) => { const t = a.join(' ') || 'moo'; x.out(` ${'_'.repeat(t.length + 2)}\n< ${t} >\n ${'-'.repeat(t.length + 2)}\n    \\  ^__^\n     \\ (oo)\\_______\n       (__)\\       )\\/\\\n           ||----w |\n`); },
});
const CAL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const everything = sh => { const l = [], at = { get: (p, f) => sh.get(p, f) }; walk(at, '/', p => { if (p !== '/') l.push(p); }); return l; };
function jobOf(a, x) { const j = x.sh.sys.jobs, k = a[0] ? j.find(q => q.n === +a[0].replace('%', '')) : j[j.length - 1]; if (!k) throw new Fail(`${a[0] || 'current'}: no such job`); return k; }
function own(a, x, user) {
  const rec = a.includes('-R'), [who, ...ps] = a.filter(s => s[0] !== '-');
  if (!ps.length) throw new Fail('missing operand');
  const [u, g] = user ? who.split(/[:.]/) : ['', who];
  if (u && !userOf(x.sh, u)) throw new Fail(`invalid user: '${who}'`);
  if (g && !groupOf(x.sh, g)) throw new Fail(`invalid group: '${g}'`);
  root(x);
  for (const p of ps) { if (!x.sh.get(p)) throw new Fail(`cannot access '${p}': No such file or directory`); const set = n => { if (u) n.o = u; if (g) n.g = g; }; if (rec) walk(x.sh, p, (q, n) => set(n)); else set(x.sh.get(p)); }
}

const M = (name, sum, use, flags, ex, what) => { MAN[name] = [sum, use, flags, ex, what]; };
M('less', 'read a long file page by page', 'less FILE', [['Space', 'next page'], ['b', 'back one page'], ['/word', 'search, then n for the next match'], ['q', 'quit']], 'less station.log', 'opens the file to scroll and search');
M('more', 'read a file page by page (the older, simpler less)', 'more FILE', [['Space', 'next page'], ['q', 'quit']], 'more diary.txt', 'opens the file one page at a time');
M('nano', 'edit a file, the easy way', 'nano FILE', [['Ctrl+O', 'save'], ['Ctrl+X', 'exit']], 'nano notes.txt', 'opens notes.txt for typing');
M('vi', 'edit a file, the way found on every server', 'vi FILE', [['i', 'start typing (insert mode)'], ['Esc', 'stop typing (normal mode)'], [':wq', 'save and quit'], [':q!', 'quit without saving'], ['dd', 'delete a line'], ['x', 'delete a character'], ['u', 'undo'], ['/word', 'search']], 'vi notes.txt', 'opens notes.txt; press i to type');
M('clear', 'clean the screen', 'clear', [], 'clear', 'empties the screen, same as Ctrl+L');
M('split', 'cut a file into smaller files', 'split -l COUNT FILE [PREFIX]', [['-l COUNT', 'lines in each piece'], ['-b SIZE', 'bytes in each piece']], 'split -l 3 diary.txt', 'makes xaa, xab, xac and so on');
M('egrep', 'grep with extended patterns, same as grep -E', "egrep 'A|B' FILE", [], "egrep 'seal|gull' sightings.txt", 'lines with seal or gull');
M('shuf', 'put lines in random order', 'shuf [-n COUNT] FILE', [['-n COUNT', 'only this many lines']], 'shuf -n 1 names.txt', 'picks a random name');
M('cmp', 'check whether two files are identical', 'cmp FILE1 FILE2', [], 'cmp a.txt b.txt', 'silent if equal, else shows the first difference');
M('locate', 'find files fast, using a list made earlier', 'locate NAME', [], 'locate map.txt', 'prints every path that contains map.txt');
M('updatedb', 'refresh the list that locate uses', 'sudo updatedb', [], 'sudo updatedb', 'makes new files visible to locate');
M('bc', 'calculator', "echo 'SUM' | bc", [['scale=2', 'keep two decimals'], ['-l', 'many decimals']], "echo 'scale=2; 10/3' | bc", 'prints 3.33');
M('cal', 'show a calendar', 'cal [[MONTH] YEAR]', [], 'cal 12 2026', 'prints December 2026');
M('uptime', 'show how long the computer has been on', 'uptime', [], 'uptime', 'also shows how busy it is');
M('script', 'record the terminal in a file', 'script [FILE]', [['exit', 'stop recording']], 'script session.txt', 'saves all you see until you type exit');
M('alias', 'make a short name for a long command', "alias NAME='COMMAND'", [], "alias l='ls -ltr'", 'now l runs ls -ltr');
M('gzip', 'compress one file', 'gzip [-k] FILE', [['-k', 'keep the original'], ['-d', 'decompress']], 'gzip -k log.txt', 'makes log.txt.gz');
M('gunzip', 'decompress a .gz file', 'gunzip FILE.gz', [['-k', 'keep the .gz file']], 'gunzip log.txt.gz', 'brings back log.txt');
M('zip', 'pack files into a zip', 'zip [-r] ARCHIVE.zip FILE...', [['-r', 'include directories']], 'zip pics.zip a.jpg b.jpg', 'packs two files');
M('unzip', 'unpack a zip', 'unzip [-l] ARCHIVE.zip', [['-l', 'only list what is inside'], ['-d DIR', 'unpack into DIR']], 'unzip -l pics.zip', 'lists the files');
M('wget', 'download a file', 'wget [-O NAME] URL', [['-O NAME', 'save under another name']], 'wget http://ice.example/fish.txt', 'saves fish.txt');
M('curl', 'fetch a web address and print it', 'curl [-o FILE] URL', [['-o FILE', 'save to a file'], ['-s', 'no progress display']], 'curl http://numbersapi.com/random', 'prints a random fact');
M('apt', 'install software (Debian, Ubuntu)', 'sudo apt install PACKAGE', [['search WORD', 'look for packages'], ['remove', 'uninstall'], ['update', 'refresh the package list'], ['list --installed', 'what is installed']], 'sudo apt install tree', 'installs tree');
M('yum', 'install software (older Red Hat, CentOS)', 'sudo yum install PACKAGE', [['list available', 'what can be installed']], 'sudo yum install httpd', 'installs a web server');
M('dnf', 'install software (Fedora, newer Red Hat)', 'sudo dnf install PACKAGE', [['list installed', 'what is installed'], ['list available', 'what can be installed']], 'dnf list installed', 'lists installed packages');
M('rpm', 'ask about packages on Red Hat systems', 'rpm -qa', [['-qa', 'list all packages'], ['-q NAME', 'is NAME installed?']], 'rpm -qa | grep nginx', 'checks for nginx');
M('dpkg', 'ask about packages on Debian and Ubuntu', 'dpkg -l [NAME]', [['-l', 'list packages']], 'dpkg -l | grep nginx', 'checks for nginx');
M('systemctl', 'control services', 'systemctl COMMAND SERVICE', [['start, stop', 'now (needs sudo)'], ['restart', 'stop, then start'], ['enable', 'start at every boot'], ['status', 'is it running?'], ['list-units --all', 'every service']], 'sudo systemctl start nginx', 'starts the web server');
M('printenv', 'print environment variables', 'printenv [NAME]', [], 'printenv HOME', 'prints your home directory');
M('source', 'run a file in this shell', 'source FILE', [], 'source ~/.bashrc', 'loads your settings again');
M('fold', 'break long lines', 'fold -w WIDTH [FILE]', [['-w WIDTH', 'characters per line'], ['-s', 'break at spaces']], 'echo ABC | fold -w1', 'one letter per line');
M('truncate', 'set the size of a file', 'truncate -s SIZE FILE', [['-s 0', 'empty the file'], ['-s 100M', 'make it 100 MiB']], 'truncate -s 0 big.log', 'empties a log without deleting it');
M('su', 'become another user', 'su [-] USER', [['-', "also go to that user's home and settings"]], 'su pip', 'you are pip until you type exit');
M('exit', 'leave: a user, a server or the terminal', 'exit', [], 'exit', 'goes back to where you were');
M('sudo', 'run one command as administrator', 'sudo COMMAND', [], 'sudo apt update', 'runs apt as root');
M('ssh', 'log in to another computer', 'ssh USER@HOST [COMMAND]', [['exit', 'come back']], 'ssh pip@ship', 'opens a terminal on ship');
M('scp', 'copy files to or from another computer', 'scp FILE USER@HOST:PATH', [['-r', 'copy directories']], 'scp map.txt pip@ship:/tmp/', 'puts map.txt in /tmp on ship');
M('chown', 'change who owns a file', 'sudo chown USER[:GROUP] FILE', [['-R', 'include everything inside directories']], 'sudo chown root notes.txt', 'root now owns the file');
M('chgrp', 'change the group of a file', 'sudo chgrp GROUP FILE', [['-R', 'include everything inside directories']], 'sudo chgrp crew map.txt', 'the crew group now has it');
M('free', 'show free memory', 'free [-h]', [['-h', 'sizes people can read'], ['-m', 'in megabytes']], 'free -h', 'total, used and free memory');
M('top', 'watch the busiest processes', 'top', [['q', 'quit (on a real system)']], 'top', 'CPU and memory use by process');
M('hostname', 'print the name of this computer', 'hostname', [], 'hostname', 'prints floe');
M('lscpu', 'describe the processor', 'lscpu', [], 'lscpu', 'cores, threads and model');
M('arch', 'print the processor type', 'arch', [], 'arch', 'prints x86_64');
M('lsblk', 'list disks and partitions', 'lsblk', [], 'lsblk', 'shows every disk and its size');
M('uname', 'print the system name and kernel', 'uname [-a]', [['-a', 'everything'], ['-r', 'kernel version']], 'uname -a', 'one line about the system');
M('jobs', 'list jobs started from this terminal', 'jobs [-l]', [['-l', 'show PIDs']], 'jobs', 'shows running and stopped jobs');
M('bg', 'continue a stopped job in the background', 'bg [%NUMBER]', [], 'bg %1', 'job 1 runs on while you type');
M('fg', 'bring a job to the foreground', 'fg [%NUMBER]', [], 'fg %1', 'job 1 has the terminal again');
M('nohup', 'keep a program running after you log out', 'nohup COMMAND &', [], 'nohup ./dig.sh > /dev/null &', 'runs on, even if the terminal closes');
M('sleep', 'wait', 'sleep SECONDS', [['5m', 'minutes'], ['1h', 'hours']], 'sleep 5', 'does nothing for five seconds (skipped in this game)');
M('ifconfig', "show this computer's network addresses", 'ifconfig', [['ip addr', 'the newer command for the same']], 'ifconfig', 'look for inet');
M('ping', 'check that a computer answers', 'ping [-c COUNT] HOST', [['-c COUNT', 'stop after COUNT tries']], 'ping -c 3 ship', 'three tries');
M('telnet', 'check that a port is open', 'telnet HOST PORT', [], 'telnet ship 22', 'Connected means open');
M('netstat', 'list network connections and open ports', 'netstat -putan', [['-t, -u', 'TCP, UDP'], ['-a', 'all'], ['-n', 'numbers, not names'], ['-p', 'which program']], 'netstat -putan | grep 80', 'who is using port 80?');
M('traceroute', 'show each stop on the way to a computer', 'traceroute HOST', [], 'traceroute www.google.com', 'lists the hops');
M('reboot', 'restart the computer', 'sudo reboot', [], 'sudo reboot', 'everyone is logged out');
M('shutdown', 'turn the computer off', 'sudo shutdown [now]', [['now', 'at once'], ['-r', 'restart instead'], ['-c', 'cancel']], 'sudo shutdown now', 'powers off');
M('useradd', 'create a user', 'sudo useradd [-m] NAME', [['-m', 'make a home directory'], ['-s SHELL', 'set the login shell'], ['-G GROUPS', 'extra groups']], 'sudo useradd -m tuva', 'creates tuva with a home');
M('usermod', 'change a user', 'sudo usermod OPTIONS NAME', [['-aG GROUP', 'add to a group (never forget the a)'], ['-s SHELL', 'change the login shell']], 'sudo usermod -aG crew pip', 'adds pip to crew');
M('userdel', 'delete a user', 'sudo userdel [-r] NAME', [['-r', 'delete the home directory too']], 'sudo userdel bo', 'removes bo');
M('groupadd', 'create a group', 'sudo groupadd NAME', [], 'sudo groupadd crew', 'creates crew');
M('groupdel', 'delete a group', 'sudo groupdel NAME', [], 'sudo groupdel crew', 'removes crew');
M('passwd', 'change a password', 'passwd [USER]', [], 'sudo passwd pip', 'sets a new password for pip');
M('id', "show a user's numbers and groups", 'id [USER]', [], 'id pip', 'prints uid, gid and groups');
M('at', 'run a command once, later', "echo 'COMMAND' | at TIME", [['atq', 'list what is waiting'], ['atrm N', 'cancel number N']], 'echo ./feed.sh | at 18:00', 'runs feed.sh at six');
M('crontab', 'run commands again and again on a schedule', 'crontab -l | -e | FILE', [['-l', 'list'], ['-e', 'edit'], ['-r', 'remove all'], ['0 8 * * *', 'minute, hour, day, month, weekday']], 'crontab -l', 'shows your schedule');
M('firewall-cmd', 'control the firewall (Red Hat, Fedora)', 'sudo firewall-cmd OPTION', [['--list-all', 'show the rules'], ['--add-port=80/tcp', 'open a port'], ['--permanent', 'keep it after a reboot']], 'sudo firewall-cmd --list-all', 'shows what is open');
