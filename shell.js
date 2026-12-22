// A small simulated Linux shell. Nothing here touches the real computer:
// files live in a tree of plain objects, and commands are JavaScript functions.
const HOME = '/home/penguin';

class Fail extends Error {
  constructor(msg, code = 1) { super(msg); this.code = code; }
}

const dir = () => ({ t: 'd', c: new Map(), m: 0o755, at: 0 });
const file = (d = '', m = 0o644) => ({ t: 'f', d, m, at: 0 });
const lines = d => { const l = d.split('\n'); if (l[l.length - 1] === '') l.pop(); return l; };
const unlines = l => l.length ? l.join('\n') + '\n' : '';
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const base = p => p.replace(/\/+$/, '').split('/').pop() || '/';
const dirOf = p => { const q = p.replace(/\/+$/, ''); const i = q.lastIndexOf('/'); return i < 0 ? '.' : q.slice(0, i) || '/'; };
const join = (a, b) => a.endsWith('/') ? a + b : a + '/' + b;

// ---------- text helpers ----------
function globRe(p, flags = '') {
  let r = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '\\' && i + 1 < p.length) r += '\\' + p[++i].replace(/[a-z0-9]/i, m => '\0' + m);
    else if (c === '*') r += '[^/]*';
    else if (c === '?') r += '[^/]';
    else if (c === '[' && p.indexOf(']', i + 2) > 0) {
      const e = p.indexOf(']', i + 2);
      r += '[' + p.slice(i + 1, e).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']';
      i = e;
    } else r += c.replace(/[.+^${}()|[\]\\\/]/g, '\\$&');
  }
  return new RegExp('^' + r.replace(/\\\0/g, '') + '$', flags);
}

// grep/sed patterns -> JavaScript regular expressions
function toRe(p, ext, flags = '') {
  let r = '';
  const cls = { alpha: 'a-zA-Z', digit: '0-9', alnum: 'a-zA-Z0-9', upper: 'A-Z', lower: 'a-z', space: '\\s', punct: '!-\\/:-@\\[-`{-~' };
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '[') {
      let e = i + 1;
      if (p[e] === '^') e++;
      if (p[e] === ']') e++;
      while (e < p.length && p[e] !== ']') { if (p.startsWith('[:', e)) e = p.indexOf(':]', e) + 1; e++; }
      if (e >= p.length) throw new Fail('Unmatched [ in pattern', 2);
      let b = p.slice(i + 1, e), neg = '';
      if (b[0] === '^') { neg = '^'; b = b.slice(1); }
      b = b.replace(/\\/g, '\\\\').replace(/^\]/, '\\]').replace(/\[:(\w+):\]/g, (m, n) => '\0' + n + '\0')
        .replace(/\[/g, '\\[').replace(/\0(\w+)\0/g, (m, n) => cls[n] || '');
      r += '[' + neg + b + ']';
      i = e;
    } else if (c === '\\') {
      const n = p[++i];
      if (n === undefined) throw new Fail('Trailing backslash', 2);
      if (n === '<' || n === '>') r += '\\b';
      else if (!ext && '+?|(){}'.includes(n)) r += n;
      else r += /[a-z0-9]/i.test(n) && !/[wWsSbB1-9nt]/.test(n) ? n : '\\' + n;
    } else if (!ext && '+?|(){}'.includes(c)) r += '\\' + c;
    else if (!ext && c === '*' && (r === '' || r === '^')) r += '\\*';
    else r += c;
  }
  try { return new RegExp(r, flags); } catch { throw new Fail(`Invalid regular expression: '${p}'`, 2); }
}

const unesc = s => s.replace(/\\(n|t|r|\\|0|"|a)/g, (m, c) => ({ n: '\n', t: '\t', r: '\r', '\\': '\\', 0: '\0', '"': '"', a: '' })[c]);
const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const shortNum = n => Number.isInteger(n) ? String(n) : String(+n.toPrecision(6));

function fmt(f, args) {
  let i = 0;
  const s = f.replace(/%(-?)(0?)(\d*)(?:\.(\d+))?([sdifgxoc%])/g, (m, left, zero, w, prec, k) => {
    if (k === '%') return '%';
    const v = args[i++] ?? '';
    let r;
    if (k === 's') r = prec !== undefined ? String(v).slice(0, +prec) : typeof v === 'number' ? shortNum(v) : String(v);
    else if (k === 'c') r = String(v)[0] || '';
    else if (k === 'f') r = num(v).toFixed(prec ?? 6);
    else if (k === 'g') r = shortNum(num(v));
    else if (k === 'x') r = Math.trunc(num(v)).toString(16);
    else if (k === 'o') r = Math.trunc(num(v)).toString(8);
    else r = String(Math.trunc(num(v)));
    if (left) return r.padEnd(+w);
    return r.padStart(+w, zero && k !== 's' ? '0' : ' ');
  });
  return [s, i];
}

const human = n => n < 1024 ? String(n) : n < 1048576 ? (n / 1024 < 10 ? (Math.ceil(n / 102.4) / 10).toFixed(1) : Math.ceil(n / 1024)) + 'K' : (Math.ceil(n / 104857.6) / 10).toFixed(1) + 'M';
const modeStr = n => ({ d: 'd', l: 'l', f: '-' })[n.t] + [6, 3, 0].map(s => ['r', 'w', 'x'].map((c, i) => (n.t === 'l' ? 7 : n.m >> s) & (4 >> i) ? c : '-').join('')).join('');

// Split options from operands. spec: letters, "x:" takes a value.
function opts(args, spec, long = {}) {
  const f = {}, a = [];
  const takes = c => spec[spec.indexOf(c) + 1] === ':';
  for (let i = 0; i < args.length; i++) {
    const s = args[i];
    if (s === '--') { a.push(...args.slice(i + 1)); break; }
    if (s.startsWith('--')) {
      const [n, v] = s.slice(2).split(/=(.*)/s);
      const k = long[n];
      if (!k) throw new Fail(`unrecognized option '${s}'`, 2);
      f[k] = takes(k) ? v ?? args[++i] : true;
    } else if (s[0] === '-' && s.length > 1) {
      for (let j = 1; j < s.length; j++) {
        const c = s[j];
        if (c === ':' || !spec.includes(c)) throw new Fail(`invalid option -- '${c}'`, 2);
        if (takes(c)) {
          const v = s.slice(j + 1) || args[++i];
          if (v === undefined) throw new Fail(`option requires an argument -- '${c}'`, 2);
          f[c] = v;
          break;
        }
        f[c] = true;
      }
    } else a.push(s);
  }
  return { f, a };
}

// ---------- parsing ----------
function closeParen(s, i) { // i is just after "$("
  for (let d = 1; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') i++;
    else if (c === "'" || c === '"') { const e = endQuote(s, i); i = e; }
    else if (c === '(') d++;
    else if (c === ')' && !--d) return i;
  }
  throw new Fail('syntax error: missing )', 2);
}
function endQuote(s, i) {
  const q = s[i];
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '\\' && q === '"') j++;
    else if (q === '"' && s.startsWith('$(', j)) j = closeParen(s, j + 2);
    else if (s[j] === q) return j;
  }
  throw new Fail(`syntax error: missing closing ${q}`, 2);
}

function lex(s) {
  const t = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\n') { const p = t[t.length - 1]; if (p && !/^(;|\||\|&|&&|\|\|)$/.test(p.op)) t.push({ op: ';' }); i++; continue; }
    if (/\s/.test(s[i])) { i++; continue; }
    if (s[i] === '#') { while (i < s.length && s[i] !== '\n') i++; continue; }
    const op = /^(2>&1|1>&2|>&2|&>>|&>|2>>|2>|1>|>>|<<<|<<|>|<|&&|\|\||\|&|\||;|&|\(|\))/.exec(s.slice(i));
    if (op) { t.push({ op: op[0] }); i += op[0].length; continue; }
    const b = i;
    while (i < s.length && !/[\s|&;<>()]/.test(s[i])) {
      if (s[i] === '\\') i += 2;
      else if (s[i] === "'" || s[i] === '"') i = endQuote(s, i) + 1;
      else if (s.startsWith('$(', i)) i = closeParen(s, i + 2) + 1;
      else if (s[i] === '`') { const e = s.indexOf('`', i + 1); if (e < 0) throw new Fail('syntax error: missing `', 2); i = e + 1; }
      else i++;
    }
    t.push({ w: s.slice(b, i) });
  }
  return t;
}

function parse(s) {
  const t = lex(s), list = [];
  let i = 0, join = ';';
  const bad = () => { throw new Fail(`syntax error near unexpected token '${t[i] ? t[i].op || t[i].w : 'newline'}'`, 2); };
  while (i < t.length) {
    const pipe = [];
    for (;;) {
      const c = { words: [], re: [] };
      while (i < t.length) {
        const k = t[i];
        if (k.w !== undefined) { c.words.push(k.w); i++; }
        else if (/^(2>&1|1>&2|>&2)$/.test(k.op)) { c.re.push([k.op]); i++; }
        else if (k.op === '<<') throw new Fail('here-documents (<<) are not available in this practice shell', 2);
        else if (/[<>]/.test(k.op)) { i++; if (!t[i] || t[i].w === undefined) bad(); c.re.push([k.op, t[i++].w]); }
        else break;
      }
      if (!c.words.length && !c.re.length) bad();
      if (/^(for|while|until|if|case|function)$/.test(c.words[0])) throw new Fail(`'${c.words[0]}' blocks are not available in this practice shell. Try pipes, xargs or find -exec`, 2);
      pipe.push(c);
      if (t[i] && (t[i].op === '|' || t[i].op === '|&')) { if (t[i].op === '|&') c.re.push(['2>&1']); i++; if (i >= t.length) bad(); continue; }
      break;
    }
    list.push({ join, pipe });
    if (i < t.length) {
      if (t[i].op === '&') { list[list.length - 1].bg = true; t[i] = { op: ';' }; }
      if (!/^(;|&&|\|\|)$/.test(t[i].op)) bad();
      join = t[i++].op;
      while (join === ';' && t[i] && t[i].op === ';') i++;
      if (join !== ';' && i >= t.length) bad();
    }
  }
  return list;
}

function braces(w) {
  for (let i = 0; i < w.length; i++) {
    if (w[i] === '\\') { i++; continue; }
    if (w[i] === "'" || w[i] === '"') { i = endQuote(w, i); continue; }
    if (w.startsWith('$(', i)) { i = closeParen(w, i + 2); continue; }
    if (w[i] === '$' && w[i + 1] === '{') { i = w.indexOf('}', i); if (i < 0) return [w]; continue; }
    if (w[i] !== '{') continue;
    let d = 0, e = i, cut = [i];
    for (; e < w.length; e++) {
      if (w[e] === '\\') { e++; continue; }
      if (w[e] === "'" || w[e] === '"') { e = endQuote(w, e); continue; }
      if (w[e] === '{') d++;
      else if (w[e] === '}' && !--d) break;
      else if (w[e] === ',' && d === 1) cut.push(e);
    }
    if (e >= w.length) return [w];
    const pre = w.slice(0, i), post = w.slice(e + 1), body = w.slice(i + 1, e);
    const r = /^(-?\d+)\.\.(-?\d+)$/.exec(body) || /^([a-z])\.\.([a-z])$/i.exec(body);
    let items;
    if (r) {
      const isN = /\d/.test(r[1]), a = isN ? +r[1] : r[1].charCodeAt(0), b = isN ? +r[2] : r[2].charCodeAt(0);
      if (Math.abs(a - b) > 5000) throw new Fail('that range is too big for this practice shell');
      const pad = isN && /^0\d/.test(r[1]) ? r[1].length : 0;
      items = Array.from({ length: Math.abs(a - b) + 1 }, (_, k) => a + (b < a ? -k : k)).map(n => isN ? String(n).padStart(pad, '0') : String.fromCharCode(n));
    } else if (cut.length > 1) {
      cut.push(e);
      items = cut.slice(1).map((c, k) => w.slice(cut[k] + 1, c));
    } else continue;
    return items.flatMap(x => braces(pre + x + post));
  }
  return [w];
}

// ---------- the shell ----------
class Shell {
  constructor(files = {}, procs, sys) {
    this.user = 'penguin';
    this.host = 'floe';
    this.stack = [];
    this.sys = initSys(sys);
    this.root = dir();
    this.cwd = HOME;
    this.old = HOME;
    this.code = 0;
    this.depth = 0;
    this.args = [];
    this.hist = [];
    this.env = { HOME, USER: 'penguin', SHELL: '/bin/bash', PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'en_US.UTF-8' };
    this.exported = new Set(Object.keys(this.env));
    this.clock = 0;
    for (const d of ['/bin', '/etc', '/tmp', '/usr/bin', '/var/log', '/dev', '/root', HOME]) this.mkdirs(d);
    this.put('/etc/hostname', 'floe\n');
    this.put('/etc/passwd', 'root:x:0:0:root:/root:/bin/bash\npenguin:x:1000:1000:Penguin:/home/penguin:/bin/bash\n');
    this.put('/etc/group', 'root:x:0:\npenguin:x:1000:\n');
    this.procs = procs || [{ pid: 1, user: 'root', cpu: 0, cmd: 'init' }, { pid: 212, user: 'penguin', cpu: 0.1, cmd: 'bash' }];
    for (const [p, v] of Object.entries(files)) {
      const abs = this.abs(p);
      if (p.endsWith('/')) this.mkdirs(abs);
      else { this.mkdirs(dirOf(abs)); const [d, m] = Array.isArray(v) ? v : [v]; this.put(abs, d, m); }
    }
  }

  mkdirs(abs) {
    let n = this.root;
    for (const p of abs.split('/').filter(Boolean)) {
      if (!n.c.has(p)) n.c.set(p, dir());
      n = n.c.get(p);
      if (n.t === 'l') n = this.get(abs.slice(0, abs.indexOf(p) + p.length));
      if (!n || n.t !== 'd') throw new Fail('Not a directory');
    }
    return n;
  }
  put(abs, d, m) { this.get(dirOf(abs)).c.set(base(abs), file(d, m)); }

  abs(p) {
    const o = [];
    for (const s of (p[0] === '/' ? p : this.cwd + '/' + p).split('/')) {
      if (s === '..') o.pop(); else if (s && s !== '.') o.push(s);
    }
    return '/' + o.join('/');
  }
  // Look a path up. follow=false stops at a symbolic link in the last position.
  get(p, follow = true, depth = 0) {
    if (depth > 12) return null;
    let n = this.root, at = '';
    const parts = this.abs(p).split('/').filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      if (n.t !== 'd') return null;
      const c = n.c.get(parts[i]);
      if (!c) return null;
      const here = at + '/' + parts[i];
      if (c.t === 'l' && (follow || i < parts.length - 1)) {
        const to = c.to[0] === '/' ? c.to : (at || '/') + '/' + c.to;
        n = this.get(to, true, depth + 1);
        if (!n) return null;
      } else n = c;
      at = here;
    }
    return n;
  }
  read(p) {
    if (this.abs(p) === '/dev/null') return '';
    const n = this.get(p);
    if (!n) throw new Fail(`${p}: No such file or directory`);
    if (n.t === 'd') throw new Fail(`${p}: Is a directory`);
    if (!(n.m & 0o400)) throw new Fail(`${p}: Permission denied`);
    return n.d;
  }
  write(p, d, append) {
    if (this.abs(p) === '/dev/null') return;
    const n = this.get(p);
    if (n) {
      if (n.t === 'd') throw new Fail(`${p}: Is a directory`);
      if (!(n.m & 0o200) || this.locked(p)) throw new Fail(`${p}: Permission denied`);
      n.d = append ? n.d + d : d;
      delete n.sz;
      n.at = ++this.clock;
      return;
    }
    this.add(p, file(d));
  }
  // Only root may change system files.
  locked(p) { return this.user !== 'root' && /^\/(etc|root|bin|usr|var)(\/|$)/.test(this.abs(p)); }
  add(p, node) {
    if (this.locked(p)) throw new Fail(`${p}: Permission denied`);
    if (this.user !== 'penguin') node.o = node.g = this.user;
    const par = this.get(dirOf(this.abs(p)));
    if (!par || (p.endsWith('/') && node.t === 'f')) throw new Fail(`${p}: No such file or directory`);
    if (par.t !== 'd') throw new Fail(`${p}: Not a directory`);
    node.at = ++this.clock;
    par.c.set(base(this.abs(p)), node);
  }
  drop(p) { this.get(dirOf(this.abs(p))).c.delete(base(this.abs(p))); }
  tilde(p) { const h = this.env.HOME; return p === h ? '~' : p.startsWith(h + '/') ? '~' + p.slice(h.length) : p; }

  // ---- expansion ----
  capture(src) {
    let o = '';
    const cwd = this.cwd;
    this.runList(src, (fd, s) => { if (fd === 1) o += s; else this.termErr(s); }, false);
    this.cwd = cwd;
    return o.replace(/\n+$/, '');
  }
  getVar(n) {
    if (n === '?') return String(this.code);
    if (n === '#') return String(this.args.length);
    if (n === '@' || n === '*') return this.args.join(' ');
    if (n === '$') return '212';
    if (n === '0') return 'bash';
    if (/^\d$/.test(n)) return this.args[n - 1] ?? '';
    if (n === 'PWD') return this.cwd;
    if (n === 'OLDPWD') return this.old;
    return this.env[n] ?? '';
  }
  arith(e) {
    e = e.replace(/\$?\b([A-Za-z_]\w*)\b/g, (m, n) => num(this.getVar(n))).replace(/\$(\d|#)/g, (m, n) => num(this.getVar(n)));
    const t = e.match(/\d+|\*\*|[-+*\/%()]/g) || [];
    let i = 0;
    const prim = () => { const k = t[i++]; if (k === '(') { const v = sum(); i++; return v; } if (k === '-') return -prim(); if (!/^\d+$/.test(k || '')) throw new Fail('arithmetic syntax error'); return +k; };
    const pow = () => { const a = prim(); if (t[i] === '**') { i++; return Math.pow(a, pow()); } return a; };
    const mul = () => { let a = pow(); while (/^[*\/%]$/.test(t[i])) { const o = t[i++], b = pow(); if (o !== '*' && !b) throw new Fail('division by 0'); a = o === '*' ? a * b : o === '/' ? Math.trunc(a / b) : a % b; } return a; };
    const sum = () => { let a = mul(); while (/^[-+]$/.test(t[i])) a = t[i++] === '+' ? a + mul() : a - mul(); return a; };
    return String(sum());
  }
  // word -> list of fields; each field is {s: text, g: glob pattern, q: was quoted}
  expandWord(w, split = true) {
    const out = [];
    let cur = null;
    const lit = s => { cur = cur || { s: '', g: '' }; cur.s += s; cur.g += s.replace(/[\\*?[\]]/g, '\\$&'); };
    const raw = s => { cur = cur || { s: '', g: '' }; cur.s += s; cur.g += s; };
    const val = (v, quoted) => {
      if (quoted || !split) return lit(v);
      v.split(/(\s+)/).forEach(p => { if (/^\s+$/.test(p)) { if (cur) out.push(cur); cur = null; } else if (p) raw(p); });
    };
    const dollar = (i, end, quoted) => { // returns the index after the expansion
      if (w.startsWith('$((', i)) { const e = closeParen(w, i + 2); val(this.arith(w.slice(i + 3, e - 1)), quoted); return e + 1; }
      if (w[i + 1] === '(') { const e = closeParen(w, i + 2); val(this.capture(w.slice(i + 2, e)), quoted); return e + 1; }
      const m = /^\$(?:\{(\w+|[?#@*])\}|([A-Za-z_]\w*|[?#@*$\d]))/.exec(w.slice(i, end));
      if (!m) { if (w[i + 1] === '{') throw new Fail('this ${...} form is not available in this practice shell'); lit('$'); return i + 1; }
      val(this.getVar(m[1] || m[2]), quoted);
      return i + m[0].length;
    };
    let i = 0;
    if (/^~(\/|$)/.test(w)) { lit(this.env.HOME); i = 1; }
    const set = /^\w+=(?=~(\/|$))/.exec(w);
    if (set) { lit(set[0] + this.env.HOME); i = set[0].length + 1; }
    while (i < w.length) {
      const c = w[i];
      if (c === '\\') { lit(w[i + 1] ?? ''); i += 2; }
      else if (c === "'") { const e = endQuote(w, i); lit(w.slice(i + 1, e)); i = e + 1; }
      else if (c === '"') {
        const e = endQuote(w, i);
        lit('');
        for (i++; i < e;) {
          if (w[i] === '\\' && '"\\$`'.includes(w[i + 1])) { lit(w[i + 1]); i += 2; }
          else if (w[i] === '$') i = dollar(i, e, true);
          else lit(w[i++]);
        }
        i = e + 1;
      } else if (c === '`') { const e = w.indexOf('`', i + 1); val(this.capture(w.slice(i + 1, e)), false); i = e + 1; }
      else if (c === '$') i = dollar(i, w.length, false);
      else { raw(c); i++; }
    }
    if (cur) out.push(cur);
    return out;
  }
  expand(w) {
    return braces(w).flatMap(b => this.expandWord(b).flatMap(f => {
      if (!/(^|[^\\])(\\\\)*[*?[]/.test(f.g)) return [f.s];
      const m = this.glob(f.g);
      return m.length ? m : [f.s];
    }));
  }
  glob(g) {
    let at = [g[0] === '/' ? '/' : ''];
    const parts = g.split('/').filter(Boolean);
    parts.forEach((p, k) => {
      at = at.flatMap(a => {
        const n = this.get(a || '.');
        if (!n || n.t !== 'd') return [];
        if (!/[*?[]/.test(p.replace(/\\./g, ''))) { const s = p.replace(/\\(.)/g, '$1'); return s === '..' || s === '.' || n.c.has(s) ? [a + s + (k < parts.length - 1 ? '/' : '')] : []; }
        const re = globRe(p);
        return [...n.c.keys()].filter(x => re.test(x) && (x[0] !== '.' || p[0] === '.')).sort(cmp)
          .filter(x => k === parts.length - 1 || this.get(join(a || '.', x))?.t === 'd').map(x => a + x + (k < parts.length - 1 ? '/' : ''));
      });
    });
    return g.endsWith('/') ? at.filter(a => this.get(a)?.t === 'd').map(a => a + '/') : at;
  }

  // ---- running ----
  // Returns {out, err, code, log:[[fd,text],...]} for one typed line.
  run(src) {
    const r = { out: '', err: '', code: 0, log: [] };
    const emit = (fd, s) => { if (!s) return; if (this.sys.rec) this.sys.rec.text += s; r[fd === 1 ? 'out' : 'err'] += s; r.log.push([fd, s]); };
    this.termErr = s => emit(2, s);
    this.steps = 0;
    this.depth = 0;
    this.lastLine = src.trim();
    if (this.sys.rec) this.sys.rec.text += `${this.user}@${this.host}:${this.tilde(this.cwd)}$ ${src}\n`;
    r.code = this.runList(src, emit, true);
    return r;
  }
  runList(src, emit, tty) {
    if (++this.depth > 20) { this.depth--; emit(2, 'bash: too many nested commands\n'); return this.code = 1; }
    try {
      for (const { join, pipe, bg } of parse(src)) {
        if (join === '&&' && this.code) continue;
        if (join === '||' && !this.code) continue;
        let input = null;
        pipe.forEach((c, i) => {
          const last = i === pipe.length - 1;
          let next = '';
          this.simple(c, input, (fd, s) => { if (fd === 1 && !last) next += s; else emit(fd, s); }, tty && last);
          input = next;
        });
        if (bg) this.background(pipe, emit);
      }
    } catch (e) {
      if (!(e instanceof Fail)) { console.error(e); e = new Fail('this practice shell could not run that command'); }
      emit(2, `bash: ${e.message}\n`);
      this.code = e.code || 1;
    }
    this.depth--;
    return this.code;
  }
  // A command ended with &. Scripts and waits stay listed as running; anything else is already done.
  background(pipe, emit) {
    const cmd = pipe.map(c => [...c.words, ...c.re.map(r => r.join(' '))].join(' ')).join(' | '), j = this.sys.jobs;
    const pid = Math.max(5000, ...this.procs.map(p => p.pid)) + 1, n = Math.max(0, ...j.map(k => k.n)) + 1;
    emit(1, `[${n}] ${pid}\n`);
    if (this.code || !/^(sleep|nohup|bash|sh|\S*\/)/.test(cmd)) return;
    j.push({ n, pid, cmd, st: 'Running' });
    this.procs.push({ pid, user: this.user, cpu: 0.2, cmd: cmd.replace(/^nohup /, '').replace(/ *[<>].*/, '') });
  }
  simple(c, input, emit, tty) {
    if (++this.steps > 5000) throw new Fail('stopped: that ran too many commands');
    let words = [...c.words];
    const assign = [];
    while (words.length && /^[A-Za-z_]\w*=/.test(words[0])) {
      const [n, v] = words.shift().split(/=(.*)/s);
      assign.push([n, this.expandWord(v, false).map(f => f.s).join('')]);
    }
    for (const seen = new Set(); Object.hasOwn(this.sys.alias, words[0]) && !seen.has(words[0]);) { seen.add(words[0]); words = [...lex(this.sys.alias[words[0]]).map(t => t.w), ...words.slice(1)]; }
    const argv = words.flatMap(w => this.expand(w));
    const file = (p, app) => { if (!app) this.write(p, ''); else if (!this.get(p)) this.write(p, ''); return s => this.write(p, s, true); };
    let o = s => emit(1, s), e = s => emit(2, s);
    try {
      for (const [op, w] of c.re) {
        if (op === '2>&1') { e = o; continue; }
        if (op === '1>&2' || op === '>&2') { o = e; tty = false; continue; }
        const t = this.expand(w);
        if (t.length !== 1) throw new Fail(`${w}: ambiguous redirect`);
        if (op === '<') { input = this.read(t[0]); continue; }
        if (op === '<<<') { input = t[0] + '\n'; continue; }
        const f = file(t[0], op.endsWith('>>'));
        if (op[0] === '2') e = f;
        else if (op[0] === '&') { o = e = f; tty = false; }
        else { o = f; tty = false; }
      }
    } catch (x) {
      if (!(x instanceof Fail)) throw x;
      emit(2, `bash: ${x.message}\n`);
      return this.code = 1;
    }
    if (!argv.length) { for (const [n, v] of assign) this.env[n] = v; return this.code = 0; }
    const saved = { ...this.env };
    for (const [n, v] of assign) this.env[n] = v;
    this.code = this.exec(argv, input, o, e, tty);
    if (assign.length) this.env = saved;
    return this.code;
  }
  exec(argv, input, out, err, tty) {
    const [name, ...args] = argv;
    const x = { sh: this, in: input, out, err: s => { err(s); }, tty, code: 0, name };
    if (name.includes('/')) {
      const n = this.get(name);
      const b = base(name);
      if (!n && /^\/(usr\/)?bin\//.test(name) && CMDS[b]) return this.exec([b, ...args], input, out, err, tty);
      if (!n) { err(`bash: ${name}: No such file or directory\n`); return 127; }
      if (n.t === 'd') { err(`bash: ${name}: Is a directory\n`); return 126; }
      if (!(n.m & 0o100)) { err(`bash: ${name}: Permission denied\n`); return 126; }
      return this.script(n.d, args, out, err, tty);
    }
    if (!Object.hasOwn(CMDS, name)) {
      err(NOPE[name] ? `${name}: ${NOPE[name]}\n` : `${name}: command not found\n`);
      return 127;
    }
    try { return CMDS[name](args, x) ?? x.code; } catch (e) {
      if (!(e instanceof Fail)) throw e;
      err(`${name}: ${e.message}\n`);
      return e.code;
    }
  }
  script(src, args, out, err, tty) {
    const old = this.args, cwd = this.cwd;
    this.args = args;
    const c = this.runList(src, (fd, s) => (fd === 1 ? out : err)(s), tty);
    this.args = old;
    this.cwd = cwd;
    return c;
  }

  // Tab completion for the text before the cursor.
  complete(text) {
    const w = /(?:[^\s|&;<>()\\]|\\.)*$/.exec(text)[0], before = text.slice(0, text.length - w.length);
    const first = /(^|[|&;(])\s*$/.test(before) && !w.includes('/');
    let list;
    if (first) list = Object.keys(CMDS).filter(c => c.startsWith(w)).map(c => c + ' ');
    else if (/\b(man|which)\s+$/.test(before)) list = Object.keys(CMDS).filter(c => c.startsWith(w)).map(c => c + ' ');
    else {
      const i = w.lastIndexOf('/') + 1, d = w.slice(0, i), p = w.slice(i).replace(/\\(.)/g, '$1');
      const n = this.get(d.replace(/^~/, HOME).replace(/\\(.)/g, '$1') || '.');
      list = !n || n.t !== 'd' ? [] : [...n.c.keys()].filter(k => k.startsWith(p) && (k[0] !== '.' || p[0] === '.')).sort(cmp)
        .map(k => d + k.replace(/[\s'"\\$&;|()*?<>]/g, '\\$&') + (this.get(join(d.replace(/^~/, HOME) || '.', k))?.t === 'd' ? '/' : ' '));
    }
    if (!list.length) return { text, list };
    let pre = list[0];
    for (const s of list) while (!s.startsWith(pre)) pre = pre.slice(0, -1);
    return { text: before + (pre.length > w.length ? pre : w), list };
  }
}

const NOPE = Object.fromEntries([
  ...['emacs', 'htop'].map(n => [n, 'not available in this practice shell. Try ' + (n === 'htop' ? 'top' : 'nano or vi')]),
  ...['pip', 'npm', 'git', 'docker', 'python', 'python3'].map(n => [n, 'not installed in this practice shell']),
]);

// ---------- commands ----------
function inputs(files, x) { // read every named file, or standard input
  if (!files.length) files = ['-'];
  const r = [];
  for (const f of files) {
    if (f === '-') {
      if (x.in === null) throw new Fail('no input. Name a file, or pipe something in with |');
      r.push({ n: '-', d: x.in });
      continue;
    }
    try { r.push({ n: f, d: x.sh.read(f) }); } catch (e) { if (!(e instanceof Fail)) throw e; x.err(`${x.name}: ${e.message}\n`); x.code = 1; }
  }
  return r;
}
const allLines = (files, x) => inputs(files, x).flatMap(i => lines(i.d));
function walk(sh, p, fn, depth = 0) { // parents before children
  const n = sh.get(p, false);
  fn(p, n, depth);
  if (n && n.t === 'd') for (const k of [...n.c.keys()].sort(cmp)) walk(sh, join(p, k), fn, depth + 1);
}
const size = n => n.t === 'f' ? n.sz ?? n.d.length : n.t === 'l' ? n.to.length : 4096;
const clone = n => n.t === 'd' ? { ...n, c: new Map([...n.c].map(([k, v]) => [k, clone(v)])) } : { ...n };
const into = (sh, src, dst) => sh.get(dst)?.t === 'd' ? join(dst, base(src)) : dst;

const CMDS = {
  true: () => 0,
  false: () => 1,
  ':': () => 0,
  clear: (a, x) => { x.sh.onclear?.(); },
  sleep: () => 0,
  pwd: (a, x) => { x.out(x.sh.cwd + '\n'); },
  uptime: (a, x) => { x.out(' 09:41:00 up 42 days,  3:07,  1 user,  load average: 0.08, 0.03, 0.01\n'); },
  echo(a, x) {
    let n = false, e = false;
    while (/^-[neE]+$/.test(a[0] || '')) { if (a[0].includes('n')) n = true; if (a[0].includes('e')) e = true; a = a.slice(1); }
    const s = a.join(' ');
    x.out((e ? unesc(s) : s) + (n ? '' : '\n'));
  },
  printf(a, x) {
    if (!a.length) throw new Fail('usage: printf FORMAT [ARGUMENTS]', 2);
    const f = unesc(a[0]);
    let rest = a.slice(1), o = '';
    do { const [s, n] = fmt(f, rest); o += s; if (!n) break; rest = rest.slice(n); } while (rest.length);
    x.out(o);
  },
  cd(a, x) {
    const sh = x.sh, p = !a.length ? sh.env.HOME : a[0] === '-' ? sh.old : a[0], n = sh.get(p);
    if (a.length > 1) throw new Fail('too many arguments');
    if (!n) throw new Fail(`${p}: No such file or directory`);
    if (n.t !== 'd') throw new Fail(`${p}: Not a directory`);
    if (!(n.m & 0o100)) throw new Fail(`${p}: Permission denied`);
    sh.old = sh.cwd;
    sh.cwd = sh.abs(p);
    if (a[0] === '-') x.out(sh.cwd + '\n');
  },
  ls(a, x) {
    const sh = x.sh, { f, a: ps } = opts(a, 'laA1hrtSRdFgoi', { all: 'a', 'human-readable': 'h', reverse: 'r', recursive: 'R', color: 'F0' });
    const row = (name, n) => {
      const s = f.F && n.t === 'd' ? '/' : f.F && n.t === 'f' && n.m & 0o100 ? '*' : '';
      if (!f.l) return name + s;
      const t = new Date(2025, 5, 1, 9, 0 + n.at * 7), p = v => String(v).padStart(2, '0');
      const when = `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][t.getMonth()]} ${String(t.getDate()).padStart(2)} ${p(t.getHours())}:${p(t.getMinutes())}`;
      const links = n.t === 'd' ? 2 + [...n.c.values()].filter(c => c.t === 'd').length : 1;
      return [modeStr(n), links, (n.o || 'penguin').padEnd(7), (n.g || 'penguin').padEnd(7), [(f.h ? human : String)(size(n))], when, name + s + (n.t === 'l' ? ' -> ' + n.to : '')];
    };
    const show = list => {
      list.sort((p, q) => (f.t ? q[1].at - p[1].at : 0) || (f.S ? size(q[1]) - size(p[1]) : 0) || cmp(p[0], q[0]));
      if (f.r) list.reverse();
      const rows = list.map(([k, n]) => row(k, n));
      if (f.l) {
        const w = Math.max(0, ...rows.map(r => String(r[4]).length)), l = Math.max(0, ...rows.map(r => String(r[1]).length));
        x.out(rows.map(r => [r[0], String(r[1]).padStart(l), r[2], r[3], String(r[4]).padStart(w), r[5], r[6]].join(' ') + '\n').join(''));
      } else if (rows.length) x.out(rows.map(r => x.tty && !f[1] && /\s/.test(r) ? `'${r}'` : r).join(x.tty && !f[1] ? '  ' : '\n') + '\n');
    };
    const files = [], dirs = [];
    for (const p of ps.length ? ps : ['.']) {
      const n = f.l && !p.endsWith('/') ? (sh.get(p, false)?.t === 'l' ? sh.get(p, false) : sh.get(p)) : sh.get(p);
      if (!n) { x.err(`ls: cannot access '${p}': No such file or directory\n`); x.code = 2; } else if (n.t === 'd' && !f.d) dirs.push(p); else files.push([p, n]);
    }
    if (files.length) show(files);
    const many = files.length + dirs.length > 1 || f.R || ps.length > 1;
    let gap = files.length > 0;
    const one = p => {
      const n = sh.get(p);
      if (!(n.m & 0o400)) { x.err(`ls: cannot open directory '${p}': Permission denied\n`); x.code = 2; return; }
      if (gap) x.out('\n');
      gap = true;
      if (many) x.out(p + ':\n');
      let list = [...n.c].filter(([k]) => f.a || f.A || k[0] !== '.');
      if (f.l) x.out(`total ${list.reduce((s, [, c]) => s + (c.t === 'l' || !size(c) ? 0 : Math.ceil(size(c) / 4096) * 4), 0) + (f.a ? 8 : 0)}\n`);
      if (f.a) list = [['.', n], ['..', sh.get(join(p, '..'))], ...list];
      show(list);
      if (f.R) for (const [k, c] of [...n.c].sort((p, q) => cmp(p[0], q[0]))) if (c.t === 'd' && (f.a || f.A || k[0] !== '.')) one(join(p, k));
    };
    dirs.sort(cmp).forEach(one);
  },
  cat(a, x) {
    const { f, a: ps } = opts(a, 'nbAEs', { number: 'n' });
    let i = 0;
    for (const { d } of inputs(ps, x)) x.out(!f.n && !f.b && !f.E ? d : lines(d).map(l => (f.b ? (l ? String(++i).padStart(6) + '\t' : '') : f.n ? String(++i).padStart(6) + '\t' : '') + l + (f.E ? '$' : '') + '\n').join(''));
  },
  tac: (a, x) => { for (const { d } of inputs(a, x)) x.out(unlines(lines(d).reverse())); },
  rev: (a, x) => { x.out(unlines(allLines(a, x).map(l => [...l].reverse().join('')))); },
  nl: (a, x) => { let i = 0; x.out(unlines(allLines(a, x).map(l => l ? String(++i).padStart(6) + '\t' + l : '       '))); },
  touch(a, x) {
    const { a: ps } = opts(a, 'acm');
    if (!ps.length) throw new Fail('missing file operand');
    for (const p of ps) { const n = x.sh.get(p); if (n) n.at = ++x.sh.clock; else try { x.sh.add(p, file()); } catch (e) { x.err(`touch: cannot touch '${p}': No such file or directory\n`); x.code = 1; } }
  },
  mkdir(a, x) {
    const { f, a: ps } = opts(a, 'pvm:', { parents: 'p', verbose: 'v' });
    if (!ps.length) throw new Fail('missing operand');
    for (const p of ps) {
      const why = x.sh.get(p) ? (f.p && x.sh.get(p).t === 'd' ? 0 : 'File exists') : !f.p && !x.sh.get(dirOf(x.sh.abs(p))) ? 'No such file or directory' : '';
      if (why === 0) continue;
      if (why) { x.err(`mkdir: cannot create directory '${p}': ${why}\n`); x.code = 1; continue; }
      x.sh.mkdirs(x.sh.abs(p));
      if (f.v) x.out(`mkdir: created directory '${p}'\n`);
    }
  },
  rmdir(a, x) {
    const { a: ps } = opts(a, 'p');
    if (!ps.length) throw new Fail('missing operand');
    for (const p of ps) {
      const n = x.sh.get(p);
      const why = !n ? 'No such file or directory' : n.t !== 'd' ? 'Not a directory' : n.c.size ? 'Directory not empty' : '';
      if (why) { x.err(`rmdir: failed to remove '${p}': ${why}\n`); x.code = 1; } else x.sh.drop(p);
    }
  },
  rm(a, x) {
    const { f, a: ps } = opts(a, 'rRfvid', { recursive: 'r', force: 'f', verbose: 'v' });
    if (!ps.length && !f.f) throw new Fail('missing operand');
    for (const p of ps) {
      const n = x.sh.get(p, false), abs = x.sh.abs(p);
      if (!n) { if (!f.f) { x.err(`rm: cannot remove '${p}': No such file or directory\n`); x.code = 1; } continue; }
      if (n.t === 'd' && !f.r && !f.R) { x.err(`rm: cannot remove '${p}': Is a directory\n`); x.code = 1; continue; }
      if (abs === '/') { x.err("rm: it is dangerous to operate recursively on '/'\n"); x.code = 1; continue; }
      if (x.sh.cwd === abs || x.sh.cwd.startsWith(abs + '/')) { x.err(`rm: refusing to remove the directory you are standing in: '${p}'\n`); x.code = 1; continue; }
      x.sh.drop(p);
      if (f.v) x.out(`removed '${p}'\n`);
    }
  },
  cp(a, x) {
    const { f, a: ps } = opts(a, 'rRavfipnu', { recursive: 'r', archive: 'a', verbose: 'v' }), sh = x.sh;
    if (ps.length < 2) throw new Fail(ps.length ? `missing destination file operand after '${ps[0]}'` : 'missing file operand');
    const dst = ps.pop();
    if (ps.length > 1 && sh.get(dst)?.t !== 'd') throw new Fail(`target '${dst}': No such directory`);
    for (const p of ps) {
      const n = sh.get(p);
      if (!n) { x.err(`cp: cannot stat '${p}': No such file or directory\n`); x.code = 1; continue; }
      if (n.t === 'd' && !(f.r || f.R || f.a)) { x.err(`cp: -r not specified; omitting directory '${p}'\n`); x.code = 1; continue; }
      const to = into(sh, sh.abs(p), dst), old = sh.get(to);
      if (sh.abs(to) === sh.abs(p)) { x.err(`cp: '${p}' and '${to}' are the same file\n`); x.code = 1; continue; }
      if (n.t === 'd' && sh.abs(to).startsWith(sh.abs(p) + '/')) { x.err(`cp: cannot copy a directory, '${p}', into itself\n`); x.code = 1; continue; }
      if (f.n && old) continue;
      if (n.t === 'f' && dst.endsWith('/') && !sh.get(dst)) { x.err(`cp: cannot create regular file '${dst}': Not a directory\n`); x.code = 1; continue; }
      if (n.t === 'f' && old) sh.write(to, sh.read(p));
      else {
        const merge = (s, d) => { for (const [k, v] of s.c) { const e = d.c.get(k); if (v.t === 'd' && e?.t === 'd') merge(v, e); else d.c.set(k, clone(v)); } };
        if (n.t === 'd' && old?.t === 'd') merge(n, old); else sh.add(to.replace(/\/$/, ''), clone(n));
      }
      if (f.v) x.out(`'${p}' -> '${to}'\n`);
    }
  },
  mv(a, x) {
    const { f, a: ps } = opts(a, 'vfinu', { verbose: 'v' }), sh = x.sh;
    if (ps.length < 2) throw new Fail(ps.length ? `missing destination file operand after '${ps[0]}'` : 'missing file operand');
    const dst = ps.pop();
    if (ps.length > 1 && sh.get(dst)?.t !== 'd') throw new Fail(`target '${dst}': No such directory`);
    for (const p of ps) {
      const n = sh.get(p, false);
      if (!n) { x.err(`mv: cannot stat '${p}': No such file or directory\n`); x.code = 1; continue; }
      const to = into(sh, sh.abs(p), dst), A = sh.abs(p), B = sh.abs(to);
      if (A === B) { x.err(`mv: '${p}' and '${to}' are the same file\n`); x.code = 1; continue; }
      if (B.startsWith(A + '/')) { x.err(`mv: cannot move '${p}' to a subdirectory of itself\n`); x.code = 1; continue; }
      if (f.n && sh.get(to)) continue;
      if (n.t !== 'd' && dst.endsWith('/') && !sh.get(dst)) { x.err(`mv: cannot move '${p}' to '${dst}': Not a directory\n`); x.code = 1; continue; }
      const at = n.at;
      try { sh.add(B, n); } catch (e) { x.err(`mv: cannot move '${p}' to '${to}': No such file or directory\n`); x.code = 1; continue; }
      n.at = at;
      sh.drop(p);
      if (sh.cwd === A || sh.cwd.startsWith(A + '/')) sh.cwd = B + sh.cwd.slice(A.length);
      if (f.v) x.out(`renamed '${p}' -> '${to}'\n`);
    }
  },
  ln(a, x) {
    const { f, a: ps } = opts(a, 'sfvn', { symbolic: 's' }), sh = x.sh;
    if (!ps.length) throw new Fail('missing file operand');
    const src = ps[0], to = into(sh, src, ps[1] ?? '.');
    if (sh.get(to, false)) { if (f.f) sh.drop(to); else throw new Fail(`failed to create ${f.s ? 'symbolic' : 'hard'} link '${to}': File exists`); }
    if (f.s) sh.add(to, { t: 'l', to: src, m: 0o777 });
    else { const n = sh.get(src); if (!n) throw new Fail(`failed to access '${src}': No such file or directory`); if (n.t === 'd') throw new Fail(`${src}: hard link not allowed for directory`); sh.add(to, n); }
  },
  readlink: (a, x) => { const p = a.filter(s => s[0] !== '-')[0] || '', n = x.sh.get(p, false); if (n?.t !== 'l') return 1; x.out((a[0] === '-f' ? x.sh.abs(n.to) : n.to) + '\n'); },
  realpath: (a, x) => { for (const p of a) { if (!x.sh.get(p)) throw new Fail(`${p}: No such file or directory`); x.out(x.sh.abs(p) + '\n'); } },
  basename: (a, x) => { if (!a.length) throw new Fail('missing operand'); let b = base(a[0]); if (a[1] && b.endsWith(a[1]) && b !== a[1]) b = b.slice(0, -a[1].length); x.out(b + '\n'); },
  dirname: (a, x) => { if (!a.length) throw new Fail('missing operand'); x.out(a.map(p => dirOf(p) + '\n').join('')); },
  file(a, x) {
    for (const p of a) { const n = x.sh.get(p, false); x.out(`${p}: ${!n ? `cannot open '${p}' (No such file or directory)` : n.t === 'd' ? 'directory' : n.t === 'l' ? 'symbolic link to ' + n.to : !n.d ? 'empty' : n.d.startsWith(TAR) ? 'POSIX tar archive' : n.d.startsWith('#!') ? 'Bourne-Again shell script, ASCII text executable' : 'ASCII text'}\n`); }
  },
  stat(a, x) {
    const { f, a: ps } = opts(a, 'c:', { format: 'c' });
    for (const p of ps) {
      const n = x.sh.get(p, false);
      if (!n) throw new Fail(`cannot statx '${p}': No such file or directory`);
      const o = (n.m & 0o777).toString(8), k = { a: o, A: modeStr(n), s: size(n), n: p, U: n.o || 'penguin', G: n.g || 'penguin' };
      x.out(f.c ? f.c.replace(/%(.)/g, (m, c) => k[c] ?? m) + '\n' : `  File: ${p}\n  Size: ${size(n)}\nAccess: (0${o}/${modeStr(n)})  Uid: ( 1000/ penguin)\n`);
    }
  },
  head(a, x) { return ends(a, x, false); },
  tail(a, x) { return ends(a, x, true); },
  wc(a, x) {
    const { f, a: ps } = opts(a, 'lwcmL', { lines: 'l', words: 'w', bytes: 'c', chars: 'm' });
    const keys = ['l', 'w', 'c'].filter(k => f[k] || (k === 'c' && f.m)), ks = keys.length ? keys : ['l', 'w', 'c'];
    const rows = inputs(ps, x).map(({ n, d }) => [{ l: d.split('\n').length - 1, w: (d.match(/\S+/g) || []).length, c: d.length }, n]);
    if (rows.length > 1) rows.push([rows.reduce((s, [r]) => ({ l: s.l + r.l, w: s.w + r.w, c: s.c + r.c }), { l: 0, w: 0, c: 0 }), 'total']);
    const std = !ps.length || ps.includes('-');
    const w = rows.length === 1 && ks.length === 1 ? 1 : std ? 7 : String(Math.max(0, ...rows.map(r => r[0].c))).length;
    for (const [r, n] of rows) x.out(ks.map(k => String(r[k]).padStart(w)).join(' ') + (ps.length ? ' ' + n : '') + '\n');
  },
  sort(a, x) {
    const { f, a: ps } = opts(a, 'nrubfhsk:t:o:V', { numeric: 'n', 'numeric-sort': 'n', reverse: 'r', unique: 'u', key: 'k', 'field-separator': 't', 'ignore-case': 'f' });
    let l = allLines(ps, x), n = f.n || f.V, rv = f.r, key = s => s;
    if (f.k) {
      const m = /^(\d+)(?:\.\d+)?([a-z]*)(?:,(\d+)([a-z]*))?$/.exec(f.k);
      if (!m) throw new Fail(`invalid key '${f.k}'`, 2);
      if (/n/.test(m[2] + (m[4] || ''))) n = true;
      if (/r/.test(m[2] + (m[4] || ''))) rv = true;
      const sep = f.t ? unesc(f.t) : null;
      key = s => (sep ? s.split(sep) : s.match(/\s*\S+/g) || []).slice(m[1] - 1, m[3] ? +m[3] : undefined).join(sep ?? '');
    }
    const hv = s => num(s) * ({ K: 1024, M: 1048576, G: 1073741824 }[/[KMG]/.exec(s)?.[0]] || 1);
    const c = (p, q) => { p = key(p); q = key(q); if (f.h) return hv(p) - hv(q); if (n) return num(p) - num(q); if (f.f) { p = p.toUpperCase(); q = q.toUpperCase(); } if (f.b) { p = p.trimStart(); q = q.trimStart(); } return cmp(p, q); };
    l.sort((p, q) => (rv ? -1 : 1) * c(p, q) || (f.u || f.s ? 0 : (f.r ? -1 : 1) * cmp(p, q)));
    if (f.u) l = l.filter((s, i) => !i || c(l[i - 1], s));
    if (f.o) x.sh.write(f.o, unlines(l)); else x.out(unlines(l));
  },
  uniq(a, x) {
    const { f, a: ps } = opts(a, 'cdui', { count: 'c', repeated: 'd', unique: 'u' }), g = [];
    for (const s of allLines(ps.slice(0, 1), x)) { const p = g[g.length - 1]; if (p && (f.i ? p[0].toLowerCase() === s.toLowerCase() : p[0] === s)) p[1]++; else g.push([s, 1]); }
    x.out(unlines(g.filter(([, n]) => (!f.d || n > 1) && (!f.u || n === 1)).map(([s, n]) => f.c ? String(n).padStart(7) + ' ' + s : s)));
  },
  grep(a, x) { return grep(a, x, false); },
  egrep(a, x) { return grep(a, x, true); },
  cut(a, x) {
    const { f, a: ps } = opts(a, 'd:f:c:b:s', { delimiter: 'd', fields: 'f', characters: 'c' }), spec = f.f || f.c || f.b;
    if (!spec) throw new Fail('you must specify a list of bytes, characters, or fields');
    if (f.d !== undefined && f.d.length !== 1) throw new Fail('the delimiter must be a single character');
    const rs = spec.split(',').map(r => { const m = /^(\d*)(-?)(\d*)$/.exec(r); if (!m || !r || r === '-') throw new Fail(`invalid field value '${r}'`); return [+m[1] || 1, m[2] ? +m[3] || Infinity : +m[1]]; });
    const keep = i => rs.some(([p, q]) => i + 1 >= p && i + 1 <= q), d = f.d ?? '\t';
    x.out(unlines(allLines(ps, x).filter(l => !f.s || l.includes(d)).map(l => !f.f ? [...l].filter((c, i) => keep(i)).join('') : l.includes(d) ? l.split(d).filter((c, i) => keep(i)).join(d) : l)));
  },
  tr(a, x) {
    const { f, a: s } = opts(a, 'dscC', { delete: 'd', 'squeeze-repeats': 's' });
    if (!s.length) throw new Fail('missing operand');
    if (x.in === null) throw new Fail('no input. tr only reads from a pipe or <');
    const set = t => { t = unesc(t).replace(/\[:(\w+):\]/g, (m, n) => ({ upper: 'A-Z', lower: 'a-z', digit: '0-9', alpha: 'A-Za-z', alnum: 'A-Za-z0-9', space: ' \t\n\r', punct: '!-/:-@[-`{-~' })[n] || ''); return t.replace(/(.)-(.)/gs, (m, p, q) => { let r = ''; for (let i = p.charCodeAt(0); i <= q.charCodeAt(0); i++) r += String.fromCharCode(i); return r; }); };
    const A = set(s[0]), B = s[1] !== undefined ? set(s[1]) : '', has = c => A.includes(c) !== !!(f.c || f.C);
    if (!f.d && !f.s && s.length < 2) throw new Fail(`missing operand after '${s[0]}'`);
    let o = '', last = '';
    for (const c of x.in) {
      if (f.d && has(c)) continue;
      const r = !f.d && B && has(c) ? (f.c || f.C ? B[B.length - 1] : B[Math.min(A.indexOf(c), B.length - 1)]) : c;
      if (f.s && r === last && (B ? B.includes(r) : has(r))) continue;
      o += r;
      last = r;
    }
    x.out(o);
  },
  sed(a, x) { return sed(a, x); },
  awk(a, x) { return awk(a, x); },
  tee(a, x) {
    const { f, a: ps } = opts(a, 'a', { append: 'a' });
    if (x.in === null) throw new Fail('no input. Pipe something in with |');
    for (const p of ps) x.sh.write(p, x.in, f.a);
    x.out(x.in);
  },
  seq(a, x) {
    const { f, a: n } = opts(a.map(s => /^-\d/.test(s) ? '\0' + s : s), 's:w'), v = n.map(s => +s.replace('\0', ''));
    if (!v.length || v.some(isNaN)) throw new Fail('usage: seq [FIRST [STEP]] LAST');
    const [p, st, q] = v.length === 1 ? [1, 1, v[0]] : v.length === 2 ? [v[0], 1, v[1]] : v, r = [];
    if (!st || Math.abs((q - p) / st) > 10000) throw new Fail('that range is too big for this practice shell');
    for (let i = p; st > 0 ? i <= q : i >= q; i += st) r.push(i);
    if (r.length) x.out(r.join(f.s ?? '\n') + '\n');
  },
  paste(a, x) {
    const { f, a: ps } = opts(a, 'sd:', { delimiters: 'd', serial: 's' }), d = unesc(f.d ?? '\t'), c = inputs(ps, x).map(i => lines(i.d));
    x.out(unlines(f.s ? c.map(l => l.join(d)) : Array.from({ length: Math.max(0, ...c.map(l => l.length)) }, (_, i) => c.map(l => l[i] ?? '').join(d))));
  },
  diff(a, x) {
    const { f, a: ps } = opts(a, 'uqrwi');
    if (ps.length !== 2) throw new Fail('usage: diff FILE1 FILE2', 2);
    const [A, B] = ps.map(p => lines(x.sh.read(p)));
    const L = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    if (L[0][0] === A.length && A.length === B.length) return 0;
    if (f.q) { x.out(`Files ${ps[0]} and ${ps[1]} differ\n`); return 1; }
    const rg = (p, q) => q - p > 1 ? `${p + 1},${q}` : `${q > p ? p + 1 : p}`;
    let i = 0, j = 0, u = f.u ? `--- ${ps[0]}\n+++ ${ps[1]}\n@@ -1,${A.length} +1,${B.length} @@\n` : '';
    while (i < A.length || j < B.length) {
      if (i < A.length && j < B.length && A[i] === B[j]) { if (f.u) u += ' ' + A[i] + '\n'; i++; j++; continue; }
      const p = i, q = j;
      while ((i < A.length || j < B.length) && !(i < A.length && j < B.length && A[i] === B[j])) { if (j >= B.length || (i < A.length && L[i + 1][j] >= L[i][j + 1])) i++; else j++; }
      const m = A.slice(p, i), n = B.slice(q, j);
      if (f.u) u += m.map(s => '-' + s + '\n').join('') + n.map(s => '+' + s + '\n').join('');
      else u += rg(p, i) + (m.length ? (n.length ? 'c' : 'd') : 'a') + rg(q, j) + '\n' + m.map(s => '< ' + s + '\n').join('') + (m.length && n.length ? '---\n' : '') + n.map(s => '> ' + s + '\n').join('');
    }
    x.out(u);
    return 1;
  },
  chmod(a, x) {
    const rec = a.some(s => /^-R$/.test(s)), [mode, ...ps] = a.filter(s => s !== '-R' && s !== '-v');
    if (!ps.length) throw new Fail(mode ? `missing operand after '${mode}'` : 'missing operand');
    if (!/^[0-7]{3,4}$/.test(mode) && !/^([ugoa]*[-+=][rwxX]*)(,[ugoa]*[-+=][rwxX]*)*$/.test(mode)) throw new Fail(`invalid mode: '${mode}'`);
    const set = n => {
      if (/^\d/.test(mode)) { n.m = parseInt(mode, 8) & 0o777; return; }
      for (const m of mode.split(',')) {
        const [, who, op, r] = /^([ugoa]*)([-+=])(.*)$/.exec(m), w = !who || who.includes('a') ? 'ugo' : who;
        const b = (r.includes('r') ? 4 : 0) | (r.includes('w') ? 2 : 0) | (r.includes('x') || (r.includes('X') && n.t === 'd') ? 1 : 0);
        for (const c of w) { const s = { u: 6, g: 3, o: 0 }[c]; const v = !who && c !== 'u' ? b & 5 : b; n.m = op === '+' ? n.m | v << s : op === '-' ? n.m & ~(v << s) : n.m & ~(7 << s) | v << s; }
      }
    };
    for (const p of ps) { if (!x.sh.get(p)) { x.err(`chmod: cannot access '${p}': No such file or directory\n`); x.code = 1; } else if (rec) walk(x.sh, p, (q, n) => n.t !== 'l' && set(n)); else set(x.sh.get(p)); }
  },
  find(a, x) { return find(a, x); },
  xargs(a, x) {
    let n = 0, I = null, z = false, i = 0;
    for (; i < a.length && a[i][0] === '-'; i++) {
      if (a[i] === '-0') z = true;
      else if (a[i] === '-r' || a[i] === '-t') continue;
      else if (a[i].startsWith('-n')) n = +(a[i].slice(2) || a[++i]);
      else if (a[i].startsWith('-I')) I = a[i].slice(2) || a[++i];
      else throw new Fail(`invalid option '${a[i]}'`);
    }
    if (x.in === null) throw new Fail('no input. Pipe a list in with |');
    const cmd = a.slice(i).length ? a.slice(i) : ['echo'];
    const items = z ? x.in.split('\0').filter(Boolean) : I ? lines(x.in).map(s => s.trim()).filter(Boolean) : (x.in.match(/(?:"[^"]*"|'[^']*'|\\.|[^\s"'])+/g) || []).map(s => s.replace(/"([^"]*)"|'([^']*)'|\\(.)/g, (m, p, q, r) => p ?? q ?? r));
    const go = v => { if (++x.sh.steps > 5000) throw new Fail('stopped: too many commands'); if (x.sh.exec(v, '', x.out, x.err, false)) x.code = 123; };
    if (I) items.forEach(s => go(cmd.map(c => c.split(I).join(s))));
    else if (n) for (let k = 0; k < items.length; k += n) go([...cmd, ...items.slice(k, k + n)]);
    else if (items.length || !a.includes('-r')) go([...cmd, ...items]);
  },
  du(a, x) {
    const { f, a: ps } = opts(a, 'shacbkd:', { summarize: 's', 'human-readable': 'h', all: 'a', 'max-depth': 'd' });
    const kb = n => f.b ? size(n) : Math.ceil(size(n) / 4096) * 4, show = n => f.b ? n : f.h ? human(n * 1024) : n;
    const go = (p, d) => {
      const n = x.sh.get(p, false);
      let s = kb(n);
      if (n.t === 'd') for (const k of [...n.c.keys()].sort(cmp)) s += go(join(p, k), d + 1);
      if (!d || (!f.s && (n.t === 'd' || f.a) && (f.d === undefined || d <= +f.d))) x.out(show(s) + '\t' + p + '\n');
      return s;
    };
    for (const p of ps.length ? ps : ['.']) { if (!x.sh.get(p, false)) { x.err(`du: cannot access '${p}': No such file or directory\n`); x.code = 1; } else go(p, 0); }
  },
  df: (a, x) => { x.out(a.includes('-h') ? 'Filesystem      Size  Used Avail Use% Mounted on\n/dev/ice1        40G   12G   28G  30% /\n' : 'Filesystem     1K-blocks     Used Available Use% Mounted on\n/dev/ice1       41943040 12582912  29360128  30% /\n'); },
  ps(a, x) {
    const all = a.some(s => /^-?a?u?x$|^-?aux$|^-e|^-A|^-ef$/.test(s)), P = x.sh.procs;
    if (a.includes('-ef')) x.out('UID          PID CMD\n' + P.map(p => p.user.padEnd(8) + String(p.pid).padStart(8) + ' ' + p.cmd + '\n').join(''));
    else if (a.some(s => s.includes('u'))) x.out('USER         PID %CPU COMMAND\n' + P.map(p => p.user.padEnd(8) + String(p.pid).padStart(8) + ' ' + p.cpu.toFixed(1).padStart(4) + ' ' + p.cmd + '\n').join(''));
    else x.out('    PID CMD\n' + P.filter(p => all || p.cmd === 'bash').map(p => String(p.pid).padStart(7) + ' ' + p.cmd + '\n').join(''));
  },
  pgrep(a, x) {
    const { f, a: [n] } = opts(a, 'lfa');
    if (!n) throw new Fail('no matching criteria specified', 2);
    const m = x.sh.procs.filter(p => toRe(n, true).test(p.cmd));
    x.out(m.map(p => p.pid + (f.l || f.a ? ' ' + p.cmd : '') + '\n').join(''));
    return m.length ? 0 : 1;
  },
  kill(a, x) {
    if (a[0] === '-l') { x.out(' 1) SIGHUP   2) SIGINT   9) SIGKILL  15) SIGTERM\n'); return; }
    if (a[0] === '-s') a = a.slice(2);
    const ids = a.filter(s => !/^-(\d+|[A-Z]+)$/.test(s));
    if (!ids.length) throw new Fail('usage: kill [-SIGNAL] PID');
    for (let i of ids) {
      if (i[0] === '%') i = String(x.sh.sys.jobs.find(j => j.n === +i.slice(1))?.pid ?? i);
      const p = x.sh.procs.find(p => p.pid === +i);
      const why = !/^\d+$/.test(i) ? 'arguments must be process or job IDs' : !p ? 'No such process' : p.user !== x.sh.user && x.sh.user !== 'root' ? 'Operation not permitted' : p.cmd === 'bash' ? 'that is the shell you are using' : '';
      if (why) { x.err(`kill: (${i}) - ${why}\n`); x.code = 1; } else { x.sh.procs = x.sh.procs.filter(q => q !== p); x.sh.sys.jobs = x.sh.sys.jobs.filter(j => j.pid !== p.pid); }
    }
  },
  pkill(a, x) {
    const n = a.filter(s => s[0] !== '-')[0];
    if (!n) throw new Fail('no matching criteria specified', 2);
    const r = toRe(n, true), hit = x.sh.procs.filter(p => (p.user === x.sh.user || x.sh.user === 'root') && p.cmd !== 'bash' && r.test(p.cmd));
    x.sh.procs = x.sh.procs.filter(p => !hit.includes(p));
    x.sh.sys.jobs = x.sh.sys.jobs.filter(j => !hit.some(p => p.pid === j.pid));
    return hit.length ? 0 : 1;
  },
  killall(a, x) { if (CMDS.pkill(a.map(s => s[0] === '-' ? s : '^' + s), x)) throw new Fail(`${a[a.length - 1]}: no process found`); },
  export(a, x) {
    if (!a.length || a[0] === '-p') { for (const n of [...x.sh.exported].sort(cmp)) x.out(`declare -x ${n}="${x.sh.env[n] ?? ''}"\n`); return; }
    for (const s of a) { const [n, v] = s.split(/=(.*)/s); if (!/^[A-Za-z_]\w*$/.test(n)) throw new Fail(`'${s}': not a valid identifier`); if (v !== undefined) x.sh.env[n] = v; x.sh.exported.add(n); }
  },
  unset: (a, x) => { for (const n of a) { delete x.sh.env[n]; x.sh.exported.delete(n); } },
  env: (a, x) => { x.out([...x.sh.exported].filter(n => n in x.sh.env).map(n => `${n}=${x.sh.env[n]}\n`).join('') + `PWD=${x.sh.cwd}\n`); },
  printenv: (a, x) => { if (!a.length) return CMDS.env(a, x); if (!x.sh.exported.has(a[0])) return 1; x.out(x.sh.env[a[0]] + '\n'); },
  bash(a, x) {
    if (a[0] === '-c') return x.sh.script(a[1] || '', a.slice(3), x.out, x.err, x.tty);
    if (!a.length) { if (x.in !== null) return x.sh.script(x.in, [], x.out, x.err, x.tty); return 0; }
    return x.sh.script(x.sh.read(a[0]), a.slice(1), x.out, x.err, x.tty);
  },
  which: (a, x) => { for (const n of a) if (Object.hasOwn(CMDS, n)) x.out('/usr/bin/' + n + '\n'); else x.code = 1; },
  type: (a, x) => { for (const n of a) if (Object.hasOwn(CMDS, n)) x.out(`${n} is ${/^(cd|echo|pwd|export|type|history|kill|true|false)$/.test(n) ? 'a shell builtin' : '/usr/bin/' + n}\n`); else { x.err(`bash: type: ${n}: not found\n`); x.code = 1; } },
  history: (a, x) => { x.out(x.sh.hist.map((s, i) => String(i + 1).padStart(5) + '  ' + s + '\n').join('')); },
  test(a, x) {
    let t = [...a], neg = false;
    if (t[0] === '!') { neg = true; t.shift(); }
    const n = p => x.sh.get(p);
    const v = t.length === 1 ? !!t[0] : t.length === 2 ? { '-e': p => !!n(p), '-f': p => n(p)?.t === 'f', '-d': p => n(p)?.t === 'd', '-L': p => x.sh.get(p, false)?.t === 'l', '-x': p => !!(n(p)?.m & 0o100), '-r': p => !!(n(p)?.m & 0o400), '-w': p => !!(n(p)?.m & 0o200), '-s': p => !!n(p)?.d, '-z': s => !s, '-n': s => !!s }[t[0]]?.(t[1])
      : t.length === 3 ? { '=': (p, q) => p === q, '==': (p, q) => p === q, '!=': (p, q) => p !== q, '-eq': (p, q) => +p === +q, '-ne': (p, q) => +p !== +q, '-lt': (p, q) => +p < +q, '-le': (p, q) => +p <= +q, '-gt': (p, q) => +p > +q, '-ge': (p, q) => +p >= +q }[t[1]]?.(t[0], t[2]) : t.length ? undefined : false;
    if (v === undefined) throw new Fail('this test is not available in this practice shell', 2);
    return v !== neg ? 0 : 1;
  },
  '[': (a, x) => { if (a[a.length - 1] !== ']') throw new Fail("missing ']'", 2); return CMDS.test(a.slice(0, -1), x); },
  tar(a, x) { return tar(a, x); },
  man(a, x) {
    if (!a.length) { x.out('What manual page do you want? For example: man ls\n'); return 1; }
    const m = MAN[a[a.length - 1]];
    if (!m) { x.err(`No manual entry for ${a[a.length - 1]}. Type help to see what is covered.\n`); return 16; }
    x.out(`${a[a.length - 1]} - ${m[0]}\n\nUsage:    ${m[1]}\n${m[2].map(o => '  ' + o[0].padEnd(12) + o[1] + '\n').join('')}\nExample:  ${m[3]}\n          ${m[4]}\n`);
  },
  help(a, x) {
    if (a.length) return CMDS.man(a, x);
    x.out('Commands with a manual page (type "man" and a name):\n' + Object.keys(MAN).sort(cmp).reduce((s, n, i) => s + n.padEnd(14) + (i % 5 === 4 ? '\n' : ''), '') + '\n\nGame commands: hint, answer, reset, next\nKeys: Tab completes names, Up and Down recall commands, Ctrl+L clears the screen.\n');
  },
};
CMDS['.'] = CMDS.source = (a, x) => { if (!a.length) throw new Fail('filename argument required', 2); return x.sh.runList(x.sh.read(a[0]), (fd, s) => (fd === 1 ? x.out : x.err)(s), x.tty); };
CMDS.sh = CMDS.bash;

function ends(a, x, tail) {
  a = a.flatMap((s, i) => /^-\d+$/.test(s) && !/^-[nc]$/.test(a[i - 1]) ? ['-n', s.slice(1)] : [s]);
  const { f, a: ps } = opts(a, 'n:c:qvf', { lines: 'n', bytes: 'c', quiet: 'q' });
  if (f.f) throw new Fail('following a file (-f) would wait forever here. Leave out -f');
  const v = f.c ?? f.n ?? '10';
  if (!/^[-+]?\d+$/.test(v)) throw new Fail(`invalid number of ${f.c ? 'bytes' : 'lines'}: '${v}'`);
  const k = Math.abs(+v), rel = v[0];
  const pick = l => tail ? (rel === '+' ? l.slice(Math.max(0, k - 1)) : k ? l.slice(-k) : l.slice(0, 0)) : rel === '-' ? l.slice(0, Math.max(0, l.length - k)) : l.slice(0, k);
  inputs(ps, x).forEach(({ n, d }, i, all) => {
    if ((all.length > 1 && !f.q) || f.v) x.out(`${i ? '\n' : ''}==> ${n === '-' ? 'standard input' : n} <==\n`);
    if (f.c !== undefined) x.out(pick(d));
    else { const p = d.split(/(?<=\n)/).filter(Boolean); x.out(pick(p).join('')); }
  });
}

function grep(a, x, ext) {
  const { f, a: ps } = opts(a.filter(s => !s.startsWith('--color')).flatMap(s => /^-\d+$/.test(s) ? ['-C', s.slice(1)] : /^--(include|exclude)=/.test(s) ? ['-Z', s.slice(2)] : [s]), 'ivcnrRlLowEFPGqhHxsA:B:C:e:m:Z:', { 'ignore-case': 'i', 'invert-match': 'v', count: 'c', 'line-number': 'n', recursive: 'r', 'files-with-matches': 'l', 'only-matching': 'o', 'word-regexp': 'w', 'extended-regexp': 'E', 'fixed-strings': 'F', quiet: 'q' });
  const pat = f.e ?? ps.shift();
  if (pat === undefined) throw new Fail('usage: grep [OPTIONS] PATTERN [FILE]', 2);
  let src = pat.split('\n').map(p => f.F ? p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : toRe(p, ext || f.E || f.P).source).join('|');
  if (f.w) src = `(?<!\\w)(?:${src})(?!\\w)`;
  if (f.x) src = `^(?:${src})$`;
  const re = new RegExp(src, f.i ? 'gi' : 'g');
  let files = [], names = false;
  if (f.r || f.R) {
    names = true;
    const inc = f.Z && globRe(f.Z.split('=')[1]);
    for (const p of ps.length ? ps : ['.']) {
      if (!x.sh.get(p)) { x.err(`grep: ${p}: No such file or directory\n`); x.code = 2; continue; }
      walk(x.sh, p, (q, n) => { if (n.t === 'f' && (!inc || inc.test(base(q)) === f.Z.startsWith('inc'))) files.push(ps.length ? q : q.slice(2)); });
    }
    files = files.length ? inputs(files, x) : [];
  } else {
    names = ps.length > 1;
    const ok = ps.filter(p => { if (x.sh.get(p)?.t === 'd') { x.err(`grep: ${p}: Is a directory\n`); x.code = 2; return false; } return true; });
    if (!ps.length || ok.length) files = inputs(ok, x);
  }
  if (f.h) names = false;
  if (f.H) names = true;
  let any = false;
  const B = +(f.B ?? f.C ?? 0), A = +(f.A ?? f.C ?? 0), ctx = A || B;
  let group = false;
  for (const { n, d } of files) {
    const l = lines(d), nm = n === '-' ? '(standard input)' : n;
    let hit = l.map((s, i) => { re.lastIndex = 0; return re.test(s) !== !!f.v ? i : -1; }).filter(i => i >= 0);
    if (f.m) hit = hit.slice(0, +f.m);
    if (hit.length) any = true;
    if (f.q) continue;
    if (f.l || f.L) { if (!!hit.length === !f.L) x.out(nm + '\n'); continue; }
    if (f.c) { x.out((names ? nm + ':' : '') + hit.length + '\n'); continue; }
    const tag = (i, c) => (names ? nm + c : '') + (f.n ? i + 1 + c : '');
    if (f.o) { if (!f.v) for (const i of hit) for (const m of l[i].match(re) || []) if (m) x.out(tag(i, ':') + m + '\n'); continue; }
    const set = new Set(hit), show = new Set();
    for (const i of hit) for (let k = Math.max(0, i - B); k <= Math.min(l.length - 1, i + A); k++) show.add(k);
    let prev = -1;
    for (const i of [...show].sort((p, q) => p - q)) {
      if (ctx && (prev >= 0 ? i > prev + 1 : group)) x.out('--\n');
      x.out(tag(i, set.has(i) ? ':' : '-') + l[i] + '\n');
      prev = i;
      group = true;
    }
  }
  return any ? (x.code === 2 ? 2 : 0) : x.code ? 2 : 1;
}

function sed(a, x) {
  const n = [], ps = [], src = [];
  let ext = false, ip = null;
  for (let i = 0; i < a.length; i++) {
    const s = a[i];
    if (s === '-e' || s === '--expression') src.push(a[++i] ?? '');
    else if (/^-i/.test(s)) ip = s.slice(2);
    else if (s === '--in-place') ip = '';
    else if (/^-[nEr]+$/.test(s) || s === '-ni') { if (s.includes('n')) n.push(1); if (/[Er]/.test(s)) ext = true; if (s.includes('i')) ip = ''; }
    else if (s[0] === '-' && s.length > 1) throw new Fail(`invalid option -- '${s.slice(1)}'`);
    else ps.push(s);
  }
  if (!src.length) { if (!ps.length) throw new Fail('usage: sed [-n] [-i] SCRIPT [FILE]'); src.push(ps.shift()); }
  const p = src.join('\n'), cmds = [];
  let i = 0;
  const err = m => { throw new Fail(`-e expression #1, char ${i}: ${m}`); };
  const until = d => { let r = ''; for (; i < p.length && p[i] !== d; i++) { if (p[i] === '\\' && p[i + 1] === d) { r += d; i++; } else if (p[i] === '\\') { r += p[i] + (p[++i] ?? ''); } else r += p[i]; } if (i >= p.length) err("unterminated `s' or address"); i++; return r; };
  const addr = () => {
    if (p[i] === '$') { i++; return { last: true }; }
    if (p[i] === '/') { i++; const r = until('/'); const I = p[i] === 'I' ? (i++, 'i') : ''; return { re: toRe(r, ext, I) }; }
    const m = /^(\d+)(~(\d+))?/.exec(p.slice(i));
    if (m) { i += m[0].length; return m[2] ? { from: +m[1], step: +m[3] } : { n: +m[1] }; }
    if (p[i] === '+') { const q = /^\+(\d+)/.exec(p.slice(i)); if (q) { i += q[0].length; return { plus: +q[1] }; } }
    return null;
  };
  const block = nested => {
    const list = [];
    for (;;) {
      while (/[\s;]/.test(p[i] || '')) i++;
      if (i >= p.length) { if (nested) err("unmatched `{'"); return list; }
      if (p[i] === '}') { if (!nested) err("unexpected `}'"); i++; return list; }
      const c = { a: addr() };
      if (c.a && p[i] === ',') { i++; c.b = addr(); if (!c.b) err("unexpected `,'"); }
      while (p[i] === ' ') i++;
      if (p[i] === '!') { c.not = true; i++; }
      c.k = p[i++];
      if (c.k === '{') c.list = block(true);
      else if (c.k === 's') {
        const d = p[i++];
        if (!d) err("unterminated `s' command");
        const r = until(d);
        c.to = until(d);
        const fl = /^[gpiI0-9]*/.exec(p.slice(i))[0];
        i += fl.length;
        c.re = toRe(r, ext, 'g' + (/i/i.test(fl) ? 'i' : ''));
        c.g = fl.includes('g');
        c.p = fl.includes('p');
        c.nth = +(/\d+/.exec(fl)?.[0] || 1);
      } else if (c.k === 'y') { const d = p[i++]; c.from = until(d); c.to = until(d); }
      else if ('aic'.includes(c.k)) { const e = p.indexOf('\n', i); c.text = p.slice(i, e < 0 ? undefined : e).replace(/^\s*\\?\s*/, ''); i = e < 0 ? p.length : e; }
      else if (!c.k) err('missing command');
      else if (!'dpq='.includes(c.k)) err(`unknown command: \`${c.k}'`);
      if (!'aic{'.includes(c.k) && !/^\s*(;|\}|\n|$)/.test(p.slice(i))) err(c.k === 's' ? "unknown option to `s'" : 'extra characters after command');
      list.push(c);
    }
  };
  cmds.push(...block(false));
  const rep = (c, m) => { let up = ''; return c.to.replace(/\\(.)|&|[^\\&]+/gs, (t, e) => { let r = t; if (t === '&') r = m[0]; else if (e) { if (/\d/.test(e)) r = +e ? m[e] ?? '' : m[0]; else if (e === 'n') r = '\n'; else if (e === 't') r = '\t'; else if (/[ULE]/.test(e)) { up = e === 'E' ? '' : e; return ''; } else if (/[ul]/.test(e)) { up = e; return ''; } else r = e; } if (up === 'U') return r.toUpperCase(); if (up === 'L') return r.toLowerCase(); if (up && r) { r = (up === 'u' ? r[0].toUpperCase() : r[0].toLowerCase()) + r.slice(1); up = ''; } return r; }); };
  const process = l => {
    const st = new Map();
    let o = '';
    for (let k = 0; k < l.length; k++) {
      let s = l[k], del = false, quit = false, after = '';
      const at = q => q.last ? k === l.length - 1 : q.re ? q.re.test(s) : q.step !== undefined ? (q.step ? k + 1 >= q.from && (k + 1 - q.from) % q.step === 0 : k + 1 === q.from) : q.n === k + 1;
      const on = c => {
        if (!c.a) return true;
        if (!c.b) return at(c.a);
        if (st.has(c)) { const e = st.get(c); if (e === true ? at(c.b) || (c.b.n && k + 1 >= c.b.n) : k >= e) st.delete(c); return true; }
        if (!at(c.a)) return false;
        if (c.b.plus !== undefined) { if (c.b.plus) st.set(c, k + c.b.plus); } else if (!(c.b.n <= k + 1) && !(c.b.last && k === l.length - 1)) st.set(c, true);
        return true;
      };
      const go = list => {
        for (const c of list) {
          if (on(c) === !!c.not) continue;
          if (c.k === '{') { if (go(c.list)) return true; }
          else if (c.k === 'd') { del = true; return true; }
          else if (c.k === 'p') o += s + '\n';
          else if (c.k === '=') o += k + 1 + '\n';
          else if (c.k === 'q') { quit = true; return true; }
          else if (c.k === 'a') after += c.text + '\n';
          else if (c.k === 'i') o += c.text + '\n';
          else if (c.k === 'c') { if (!c.b || !st.has(c)) o += c.text + '\n'; del = true; return true; }
          else if (c.k === 'y') s = [...s].map(h => c.to[c.from.indexOf(h)] ?? h).join('');
          else { let q = 0, did = false; s = s.replace(c.re, (...m) => { q++; if (c.g ? q < c.nth : q !== c.nth) return m[0]; did = true; return rep(c, m); }); if (did && c.p) o += s + '\n'; }
        }
      };
      go(cmds);
      if (!del && !n.length) o += s + '\n';
      o += after;
      if (quit) break;
    }
    return o;
  };
  if (ip !== null) {
    if (!ps.length) throw new Fail('no input files');
    for (const { n: name, d } of inputs(ps, x)) { if (ip) x.sh.write(name + ip, d); x.sh.write(name, process(lines(d))); }
  } else x.out(process(allLines(ps, x)));
}

// A compact awk: patterns, BEGIN/END, print, printf, if, for, while, arrays, common functions.
function awk(a, x) {
  const V = Object.assign(Object.create(null), { FS: ' ', OFS: ' ', ORS: '\n', NR: 0, NF: 0, FNR: 0, FILENAME: '' }), arr = Object.create(null);
  let i = 0;
  for (; i < a.length && a[i][0] === '-' && a[i].length > 1; i++) {
    if (a[i].startsWith('-F')) V.FS = unesc(a[i].slice(2) || a[++i] || ' ');
    else if (a[i].startsWith('-v')) { const [n, v] = (a[i].slice(2) || a[++i] || '').split(/=(.*)/s); V[n] = unesc(v ?? ''); }
    else throw new Fail(`option ${a[i]} is not available`, 2);
  }
  const src = a[i++];
  if (src === undefined) throw new Fail("usage: awk 'PROGRAM' [FILE]", 2);
  const T = [];
  const bad = () => { throw new Fail(`syntax error in program near '${T[p]?.v ?? 'end'}'`, 2); };
  for (let s = src, prev = null; s;) {
    let m;
    if ((m = /^(?:[ \t\r]+|#[^\n]*|\\\n)/.exec(s))) { s = s.slice(m[0].length); continue; }
    const value = prev && (/^(num|str|id)$/.test(prev.k) || prev.v === ')' || prev.v === ']' || prev.v === '$');
    if ((m = /^"((?:\\.|[^"\\])*)"/s.exec(s))) prev = { k: 'str', v: unesc(m[1]) };
    else if (!value && (m = /^\/((?:\\.|\[[^\]]*\]|[^\/\\])+)\//.exec(s))) prev = { k: 're', v: m[1].replace(/\\\//g, '/') };
    else if ((m = /^(\d+\.?\d*|\.\d+)/.exec(s))) prev = { k: 'num', v: +m[0] };
    else if ((m = /^[A-Za-z_]\w*/.exec(s))) prev = { k: /^(BEGIN|END|print|printf|if|else|for|while|in|next|delete|exit)$/.test(m[0]) ? 'key' : 'id', v: m[0], call: s[m[0].length] === '(' };
    else if ((m = /^(\+\+|--|\+=|-=|\*=|\/=|%=|==|!=|<=|>=|&&|\|\||!~|[-+*\/%^!<>=~?:,;(){}[\]$\n])/.exec(s))) prev = { k: 'op', v: m[0] };
    else throw new Fail(`syntax error in program at '${s.slice(0, 8)}'`, 2);
    T.push(prev);
    s = s.slice(m[0].length);
  }
  let p = 0;
  const is = v => T[p] && (T[p].k === 'op' || T[p].k === 'key') && T[p].v === v, eat = v => is(v) && (p++, true), need = v => eat(v) || bad();
  const str = v => typeof v === 'number' ? shortNum(v) : v ?? '', truth = v => typeof v === 'number' ? v !== 0 : isNum(v) ? +v !== 0 : !!v;
  const isNum = v => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !isNaN(v)) || v === undefined;
  let F = [''];
  const splitF = s => { F = [s, ...(V.FS === ' ' ? s.trim().split(/\s+/).filter(Boolean) : s === '' ? [] : V.FS.length === 1 ? s.split(V.FS) : s.split(toRe(V.FS, true)))]; V.NF = F.length - 1; };
  const setF = (n, v) => { if (!n) return splitF(str(v)); while (F.length <= n) F.push(''); F[n] = str(v); V.NF = F.length - 1; F[0] = F.slice(1).join(V.OFS); };
  const lv = () => { // variable, array element or field
    const t = T[p];
    if (eat('$')) { const e = is('(') || is('$') || T[p]?.k !== 'op' ? prim() : is('-') || is('++') || is('--') ? unary() : bad(); return { get: () => F[num(e())] ?? '', set: v => setF(num(e()), v) }; }
    p++;
    if (eat('[')) { const k = [expr()]; while (eat(',')) k.push(expr()); need(']'); const key = () => k.map(e => str(e())).join('\x1c'); arr[t.v] ??= new Map(); return { get: () => arr[t.v].get(key()), set: v => arr[t.v].set(key(), v) }; }
    return { get: () => V[t.v], set: v => { V[t.v] = v; } };
  };
  const reOf = e => e.re || (v => toRe(str(v), true))(e());
  const FN = {
    length: g => () => g[0] ? str(g[0]()).length : F[0].length, toupper: g => () => str(g[0]()).toUpperCase(), tolower: g => () => str(g[0]()).toLowerCase(),
    substr: g => () => { const s = str(g[0]()), b = Math.round(num(g[1]())), n = g[2] ? Math.round(num(g[2]())) : Infinity; return s.slice(Math.max(0, b - 1), Math.max(0, b - 1 + n)); },
    index: g => () => str(g[0]()).indexOf(str(g[1]())) + 1, int: g => () => Math.trunc(num(g[0]())), sqrt: g => () => Math.sqrt(num(g[0]())),
    sprintf: g => () => { const v = g.map(e => e()); return fmt(str(v[0]), v.slice(1))[0]; },
  };
  const prim = () => {
    const t = T[p];
    if (!t) bad();
    if (t.k === 'num' || t.k === 'str') { p++; return () => t.v; }
    if (t.k === 're') { p++; const r = toRe(t.v, true), e = () => r.test(F[0]) ? 1 : 0; e.re = r; return e; }
    if (eat('(')) { const e = expr(); need(')'); return () => e(); }
    if (is('++') || is('--')) { p++; const l = lv(), d = t.v === '++' ? 1 : -1; return () => { const v = num(l.get()) + d; l.set(v); return v; }; }
    if (t.k === 'id' && (t.call || t.v === 'length')) {
      p++;
      const g = [];
      const first = T[p + 1];
      if (eat('(')) {
        if (t.v === 'length' && first?.k === 'id' && arr[first.v] && T[p + 1]?.v === ')') { p += 2; return () => arr[first.v].size; }
        if (t.v === 'split') { const s = expr(); need(','); const n = T[p++].v; arr[n] ??= new Map(); const d = eat(',') ? expr() : null; need(')'); return () => { const q = str(s()), f = d ? d.re || str(d()) : V.FS, r = f === ' ' ? q.trim().split(/\s+/).filter(Boolean) : q.split(f); arr[n].clear(); r.forEach((v, k) => arr[n].set(String(k + 1), v)); return r.length; }; }
        if (t.v === 'gsub' || t.v === 'sub') { const r = expr(); need(','); const to = expr(), l = eat(',') ? lv() : { get: () => F[0], set: v => splitF(v) }; need(')'); return () => { let c = 0; const s = str(l.get()).replace(new RegExp(reOf(r).source, t.v === 'gsub' ? 'g' : ''), m => { c++; return str(to()).replace(/\\?&/g, q => q === '&' ? m : '&'); }); if (c) l.set(s); return c; }; }
        if (!is(')')) do g.push(expr()); while (eat(','));
        need(')');
      }
      if (!Object.hasOwn(FN, t.v)) throw new Fail(`function ${t.v} is not available`, 2);
      return FN[t.v](g);
    }
    if (t.k === 'id' || is('$')) {
      const l = lv(), o = T[p];
      if (is('++') || is('--')) { p++; return () => { const v = num(l.get()); l.set(v + (o.v === '++' ? 1 : -1)); return v; }; }
      if (o?.k === 'op' && /^[-+*\/%]?=$/.test(o.v)) { p++; const e = expr(); return () => { let v = e(); if (o.v !== '=') { const q = num(l.get()), w = num(v); v = { '+': q + w, '-': q - w, '*': q * w, '/': q / w, '%': q % w }[o.v[0]]; } l.set(v); return v; }; }
      return () => l.get();
    }
    return bad();
  };
  const pow = () => { const b = prim(); if (eat('^')) { const e = unary(); return () => Math.pow(num(b()), num(e())); } return b; };
  const unary = () => { if (eat('!')) { const e = unary(); return () => truth(e()) ? 0 : 1; } if (eat('-')) { const e = unary(); return () => -num(e()); } if (eat('+')) { const e = unary(); return () => num(e()); } return pow(); };
  const bin = (next, ops) => () => { let l = next(); while (T[p]?.k === 'op' && ops[T[p].v]) { const f = ops[T[p++].v], q = l, r = next(); l = f(q, r); } return l; };
  const mul = bin(unary, { '*': (q, r) => () => num(q()) * num(r()), '/': (q, r) => () => { const d = num(r()); if (!d) throw new Fail('division by zero', 2); return num(q()) / d; }, '%': (q, r) => () => num(q()) % num(r()) });
  const add = bin(mul, { '+': (q, r) => () => num(q()) + num(r()), '-': (q, r) => () => num(q()) - num(r()) });
  const cat = () => { let l = add(); while (T[p] && (/^(num|str|id)$/.test(T[p].k) || is('(') || is('$') || is('!') && 0)) { const q = l, r = add(); l = () => str(q()) + str(r()); } return l; };
  const C = f => (q, r) => () => { const u = q(), v = r(); return (isNum(u) && isNum(v) ? f(num(u), num(v)) : f(str(u), str(v))) ? 1 : 0; };
  const rel = bin(cat, { '<': C((u, v) => u < v), '>': C((u, v) => u > v), '<=': C((u, v) => u <= v), '>=': C((u, v) => u >= v), '==': C((u, v) => u === v), '!=': C((u, v) => u !== v) });
  const match = bin(rel, { '~': (q, r) => () => reOf(r).test(str(q())) ? 1 : 0, '!~': (q, r) => () => reOf(r).test(str(q())) ? 0 : 1 });
  const inn = () => { const l = match(); if (is('in')) { p++; const n = T[p++].v; arr[n] ??= new Map(); return () => arr[n].has(str(l())) ? 1 : 0; } return l; };
  const and = bin(inn, { '&&': (q, r) => () => truth(q()) && truth(r()) ? 1 : 0 });
  const or = bin(and, { '||': (q, r) => () => truth(q()) || truth(r()) ? 1 : 0 });
  function expr() { const c = or(); if (eat('?')) { const q = expr(); need(':'); const r = expr(); return () => truth(c()) ? q() : r(); } return c; }
  const NEXT = {}, EXIT = {};
  let steps = 0;
  const tick = () => { if (++steps > 200000) throw new Fail('stopped: the program ran too long', 2); };
  const skip = () => { while (eat(';') || eat('\n')); };
  const stmt = () => {
    skip();
    if (eat('{')) { const l = []; for (skip(); !eat('}'); skip()) { if (p >= T.length) bad(); l.push(stmt()); } return () => l.forEach(s => s()); }
    if (eat('if')) { need('('); const c = expr(); need(')'); const q = stmt(), k = p; skip(); let r = null; if (eat('else')) r = stmt(); else p = k; return () => truth(c()) ? q() : r?.(); }
    if (eat('while')) { need('('); const c = expr(); need(')'); const b = stmt(); return () => { while (truth(c())) { tick(); b(); } }; }
    if (eat('for')) {
      need('(');
      if (T[p]?.k === 'id' && T[p + 1]?.v === 'in') { const n = T[p].v, r = T[p + 2].v; p += 3; need(')'); arr[r] ??= new Map(); const b = stmt(); return () => { for (const k of [...arr[r].keys()]) { V[n] = k; b(); } }; }
      const q = is(';') ? () => 0 : expr(); need(';'); const c = is(';') ? () => 1 : expr(); need(';'); const u = is(')') ? () => 0 : expr(); need(')');
      const b = stmt();
      return () => { for (q(); truth(c()); u()) { tick(); b(); } };
    }
    if (eat('next')) return () => { throw NEXT; };
    if (eat('exit')) { if (T[p] && !is(';') && !is('}') && !is('\n')) expr(); return () => { throw EXIT; }; }
    if (eat('delete')) { const n = T[p++].v; arr[n] ??= new Map(); if (eat('[')) { const e = expr(); need(']'); return () => arr[n].delete(str(e())); } return () => arr[n].clear(); }
    if (is('print') || is('printf')) {
      const f = T[p++].v === 'printf', g = [];
      if (T[p] && !is(';') && !is('}') && !is('\n')) {
        // print ("a", "b") is allowed as well as print "a", "b"
        const k = p; let par = false;
        if (eat('(')) { let d = 1, comma = false, e = p; for (; e < T.length && d; e++) { if (T[e].k !== 'op') continue; if (T[e].v === '(') d++; else if (T[e].v === ')') d--; else if (T[e].v === ',' && d === 1) comma = true; } par = comma && (!T[e] || /^[;}\n]$/.test(T[e].v)); if (!par) p = k; }
        do { while (eat('\n')); g.push(expr()); } while (eat(','));
        if (par) need(')');
      }
      if (f) return () => { const v = g.map(e => e()); x.out(fmt(str(v[0]), v.slice(1))[0]); };
      return () => x.out((g.length ? g.map(e => str(e())).join(V.OFS) : F[0]) + V.ORS);
    }
    const e = expr();
    return () => { e(); };
  };
  const rules = [];
  for (skip(); p < T.length; skip()) {
    const r = {};
    if (eat('BEGIN')) r.when = 'b'; else if (eat('END')) r.when = 'e'; else if (!is('{')) { r.pat = expr(); if (eat(',')) r.to = expr(); }
    r.act = is('{') ? stmt() : r.when ? bad() : () => x.out(F[0] + V.ORS);
    rules.push(r);
  }
  const guard = f => { try { f(); return true; } catch (e) { if (e === NEXT) return true; if (e === EXIT) return false; throw e; } };
  let go = rules.filter(r => r.when === 'b').every(r => guard(r.act));
  const body = rules.filter(r => !r.when), end = rules.filter(r => r.when === 'e');
  if (go && (body.length || end.length)) {
    outer: for (const { n, d } of inputs(a.slice(i), x)) {
      V.FILENAME = n; V.FNR = 0;
      for (const l of lines(d)) {
        V.NR++; V.FNR++;
        splitF(l);
        if (!guard(() => { for (const r of body) { let on = r.on || !r.pat || truth(r.pat()); if (r.to && on) r.on = !truth(r.to()); if (on) r.act(); } })) break outer;
      }
    }
  }
  end.every(r => guard(r.act));
}

function find(a, x) {
  const ps = [];
  let i = 0;
  while (i < a.length && !/^[-!(]/.test(a[i])) ps.push(a[i++]);
  let max = Infinity, min = 0, acted = false;
  const T = a.slice(i), val = () => { const v = T[++k]; if (v === undefined) throw new Fail(`missing argument to '${T[k - 1]}'`); return v; };
  let k = 0;
  const batch = [];
  const one = () => {
    const t = T[k];
    let f;
    if (t === '!' || t === '-not') { k++; if (k >= T.length) throw new Fail(`expected an expression after '${t}'`); const g = one(); return (...p) => !g(...p); }
    if (t === '(') { k++; const g = or(); if (T[k] !== ')') throw new Fail("missing ')'"); k++; return g; }
    if (t === '-name' || t === '-iname') { const r = globRe(val().replace(/\//g, '\\/'), t === '-iname' ? 'i' : ''); f = p => r.test(base(p)); }
    else if (t === '-path') { const r = new RegExp(globRe(val()).source.replace(/\[\^\/\]/g, '.')); f = p => r.test(p); }
    else if (t === '-type') { const v = val(); if (!/^[fdl]$/.test(v)) throw new Fail(`Unknown argument to -type: ${v}`); f = (p, n) => n.t === v; }
    else if (t === '-empty') f = (p, n) => n.t === 'd' ? !n.c.size : n.t === 'f' && !n.d;
    else if (t === '-size') { const m = /^([-+]?)(\d+)([ckMGb]?)$/.exec(val()); if (!m) throw new Fail('invalid argument to -size'); const u = { c: 1, k: 1024, M: 1048576, G: 1073741824, b: 512, '': 512 }[m[3]]; f = (p, n) => { const s = Math.ceil(size(n) / u); return m[1] === '+' ? s > +m[2] : m[1] === '-' ? s < +m[2] : s === +m[2]; }; }
    else if (t === '-perm') { const v = val(), all = v[0] === '-' || v[0] === '/', b = parseInt(v.replace(/^[-\/]/, ''), 8); f = (p, n) => v[0] === '/' ? !!(n.m & b) : all ? (n.m & b) === b : (n.m & 0o777) === b; }
    else if (t === '-maxdepth') { max = +val(); f = () => true; }
    else if (t === '-mindepth') { min = +val(); f = () => true; }
    else if (t === '-print') { acted = true; f = p => { x.out(p + '\n'); return true; }; }
    else if (t === '-print0') { acted = true; f = p => { x.out(p + '\0'); return true; }; }
    else if (t === '-delete') { acted = true; f = (p, n) => { if (n.t === 'd' && n.c.size) { x.err(`find: cannot delete '${p}': Directory not empty\n`); x.code = 1; return false; } if (p !== '.') x.sh.drop(p); return true; }; f.deep = true; deep = true; }
    else if (t === '-exec') {
      acted = true;
      const c = [];
      while (++k < T.length && T[k] !== ';' && !(T[k] === '+' && c[c.length - 1] === '{}')) c.push(T[k]);
      if (k >= T.length) throw new Fail("missing argument to '-exec' (end it with \\; or +)");
      if (T[k] === '+') { const b = { c: c.slice(0, -1), l: [] }; batch.push(b); f = p => { b.l.push(p); return true; }; }
      else f = p => !x.sh.exec(c.map(s => s.split('{}').join(p)), '', x.out, x.err, false);
    } else throw new Fail(/^-/.test(t || '') ? `unknown predicate '${t}'` : `paths must precede expression: '${t}'`);
    k++;
    return f;
  };
  let deep = false;
  const and = () => { let l = one(); while (k < T.length && T[k] !== '-o' && T[k] !== ')') { if (T[k] === '-a') k++; const q = l, r = one(); l = (...p) => q(...p) && r(...p); } return l; };
  function or() { let l = and(); while (T[k] === '-o') { k++; const q = l, r = and(); l = (...p) => q(...p) || r(...p); } return l; }
  const test = T.length ? or() : () => true;
  for (const p of ps.length ? ps : ['.']) {
    if (!x.sh.get(p)) { x.err(`find: '${p}': No such file or directory\n`); x.code = 1; continue; }
    const all = [];
    walk(x.sh, p, (q, n, d) => { if (d <= max && d >= min) all.push([q, n]); });
    if (deep) all.reverse();
    for (const [q, n] of all) if (test(q, n) && !acted) x.out(q + '\n');
  }
  for (const b of batch) if (b.l.length) x.sh.exec([...b.c, ...b.l], '', x.out, x.err, false);
}

const TAR = '\x1f[tar]';
function tar(a, x) {
  if (!a.length) throw new Fail('You must specify one of the -c, -x or -t options', 2);
  const sh = x.sh, args = [...a];
  if (args[0][0] !== '-') args[0] = '-' + args[0];
  const { f, a: ps } = opts(args, 'cxtzjJvpf:C:', { create: 'c', extract: 'x', list: 't', file: 'f', gzip: 'z', verbose: 'v' });
  if (!f.f) throw new Fail('name the archive with -f, for example: tar -tf fish.tar', 2);
  if (!f.c && !f.x && !f.t) throw new Fail('You must specify one of the -c, -x or -t options', 2);
  if (f.c) {
    if (!ps.length) throw new Fail('Cowardly refusing to create an empty archive', 2);
    const e = [];
    for (const p of ps) {
      if (!sh.get(p)) { x.err(`tar: ${p}: Cannot stat: No such file or directory\n`); x.code = 2; continue; }
      walk(sh, p.replace(/(.)\/$/, '$1'), (q, n) => { if (sh.abs(q) === sh.abs(f.f)) return; e.push([n.t === 'd' ? q.replace(/\/?$/, '/') : q, n.t, n.t === 'l' ? n.to : n.d, n.m]); if (f.v) x.out(e[e.length - 1][0] + '\n'); });
    }
    sh.write(f.f, TAR + JSON.stringify(e));
    return;
  }
  const d = sh.read(f.f).replace(GZ, '');
  if (!d.startsWith(TAR)) throw new Fail('This does not look like a tar archive', 2);
  const at = f.C ? f.C + '/' : '';
  if (f.C && sh.get(f.C)?.t !== 'd') throw new Fail(`${f.C}: Cannot open: No such file or directory`, 2);
  for (const [p, t, body, m] of JSON.parse(d.slice(TAR.length))) {
    if (ps.length && !ps.some(q => p === q || p.startsWith(q.replace(/\/?$/, '/')))) continue;
    if (f.t || f.v) x.out(p + '\n');
    if (f.t) continue;
    const to = at + p.replace(/^\/+/, '');
    if (t === 'd') sh.mkdirs(sh.abs(to)).m = m;
    else { sh.mkdirs(dirOf(sh.abs(to))); sh.add(sh.abs(to), t === 'l' ? { t: 'l', to: body, m } : file(body, m)); }
  }
}

// name: [summary, usage, [[flag, meaning]], example, what the example does]
const MAN = {
  awk: ['pick columns and do sums, line by line', "awk [-F SEP] 'PROGRAM' [FILE]", [['-F SEP', 'split columns on SEP instead of spaces'], ['$1, $2', 'the first and second column ($0 is the whole line)'], ['NR, NF', 'line number, number of columns'], ['END {...}', 'run once after the last line']], "awk '{ print $2 }' list.txt", 'prints the second column of every line'],
  basename: ['strip the folders from a path', 'basename PATH [SUFFIX]', [], 'basename /tmp/fish.txt .txt', 'prints fish'],
  bash: ['run a script', 'bash FILE', [['-c TEXT', 'run TEXT as a command']], 'bash setup.sh', 'runs the commands inside setup.sh'],
  cat: ['print whole files, one after another', 'cat [FILE]...', [['-n', 'number the lines']], 'cat a.txt b.txt', 'prints a.txt, then b.txt'],
  cd: ['move to another directory', 'cd [DIRECTORY]', [['..', 'the directory above'], ['~', 'your home directory (same as plain cd)'], ['-', 'the directory you were in before']], 'cd ../logs', 'goes up one level, then into logs'],
  chmod: ['change who may read, write or run a file', 'chmod MODE FILE...', [['+x', 'allow running'], ['u, g, o', 'owner, group, others: chmod o-r FILE'], ['600', 'owner reads and writes, nobody else (4 read, 2 write, 1 run)'], ['-R', 'include everything inside directories']], 'chmod +x run.sh', 'lets you start ./run.sh'],
  cp: ['copy files', 'cp [-r] SOURCE... DESTINATION', [['-r', 'copy directories and everything inside'], ['-v', 'say what is copied']], 'cp notes.txt backup.txt', 'makes a second copy named backup.txt'],
  cut: ['keep some columns of each line', 'cut -d SEP -f LIST [FILE]', [['-d SEP', 'the character between columns (default is Tab)'], ['-f LIST', 'columns to keep: 2 or 1,3 or 2-'], ['-c LIST', 'keep character positions instead']], 'cut -d , -f 2 crew.csv', 'prints the second comma-separated column'],
  date: ['print the date and time', 'date [+FORMAT]', [['+%F', 'date as year-month-day'], ['+%H:%M', 'hours and minutes']], 'date +%F', "prints today's date"],
  df: ['show free space on each disk', 'df [-h]', [['-h', 'sizes people can read']], 'df -h', 'shows how full the disks are'],
  diff: ['show how two files differ', 'diff FILE1 FILE2', [['-u', 'unified style, as in patches'], ['<', 'line only in the first file'], ['>', 'line only in the second file']], 'diff old.txt new.txt', 'lists the changed lines'],
  dirname: ['keep only the folders of a path', 'dirname PATH', [], 'dirname /tmp/a/b.txt', 'prints /tmp/a'],
  du: ['show how much space files take', 'du [-sh] [PATH]...', [['-s', 'one total for each path'], ['-h', 'sizes people can read'], ['-a', 'list files too']], 'du -sh logs', 'prints the total size of logs'],
  echo: ['print text', 'echo [TEXT]...', [['-n', 'no newline at the end'], ['-e', 'understand \\n and \\t']], 'echo hello $USER', 'prints hello and your user name'],
  env: ['list environment variables', 'env', [], 'env | grep HOME', 'finds the HOME variable'],
  export: ['set a variable that programs can see', 'export NAME=VALUE', [], 'export LANG=C', 'sets LANG for this shell and its programs'],
  file: ['say what kind of file something is', 'file PATH...', [], 'file mystery', 'might print: mystery: ASCII text'],
  find: ['search for files by name, type or size', 'find [WHERE] [TESTS] [ACTION]', [['-name PAT', "name matches, for example '*.log' (quote it)"], ['-type f', 'files only (d for directories)'], ['-size +1k', 'bigger than 1 KiB'], ['-empty', 'nothing inside'], ['-delete', 'delete what was found'], ['-exec C {} \\;', 'run command C on each match']], "find . -name '*.log'", 'lists every .log file below here'],
  grep: ['print the lines that match a pattern', 'grep [OPTIONS] PATTERN [FILE]...', [['-i', 'ignore upper and lower case'], ['-v', 'lines that do not match'], ['-c', 'count matching lines'], ['-n', 'show line numbers'], ['-r', 'search all files in a directory'], ['-l', 'only list file names'], ['-o', 'only the matching part'], ['-E', 'extended patterns: + ? | ( )']], 'grep -i error app.log', 'prints lines containing error, ERROR, Error'],
  head: ['print the start of a file', 'head [-n COUNT] [FILE]', [['-n COUNT', 'how many lines (default 10)']], 'head -n 3 log.txt', 'prints the first three lines'],
  history: ['list the commands you typed', 'history', [], 'history | grep cp', 'finds earlier cp commands'],
  kill: ['ask a process to stop', 'kill [-SIGNAL] PID...', [['-9', 'force it to stop, with no clean-up']], 'kill 1234', 'stops process number 1234'],
  ln: ['make a link to a file', 'ln -s TARGET NAME', [['-s', 'symbolic link: a pointer to a path'], ['-f', 'replace NAME if it exists']], 'ln -s /var/log logs', 'logs now points to /var/log'],
  ls: ['list files in a directory', 'ls [OPTIONS] [PATH]...', [['-l', 'details: permissions, owner, size, date'], ['-a', 'include hidden files (names starting with .)'], ['-h', 'with -l, sizes people can read'], ['-t', 'newest first'], ['-S', 'largest first'], ['-r', 'reverse the order'], ['-R', 'include subdirectories']], 'ls -la', 'lists everything here, with details'],
  man: ['show the manual page for a command', 'man COMMAND', [], 'man grep', 'explains grep'],
  mkdir: ['make directories', 'mkdir [-p] DIRECTORY...', [['-p', 'make the parents too']], 'mkdir -p a/b/c', 'makes a, a/b and a/b/c'],
  mv: ['move or rename files', 'mv SOURCE... DESTINATION', [['-v', 'say what is moved'], ['-n', 'never replace an existing file']], 'mv draft.txt final.txt', 'renames draft.txt'],
  nl: ['number the lines', 'nl [FILE]', [], 'nl steps.txt', 'prints steps.txt with line numbers'],
  paste: ['join files side by side', 'paste [-d SEP] FILE...', [['-d SEP', 'character to put between columns'], ['-s', 'join all lines into one']], 'seq 3 | paste -s -d +', 'prints 1+2+3'],
  pgrep: ['find process numbers by name', 'pgrep NAME', [['-l', 'show names too']], 'pgrep bash', 'prints the number of each bash process'],
  pkill: ['stop processes by name', 'pkill NAME', [], 'pkill snowblower', 'stops every process named snowblower'],
  printf: ['print text with a format', 'printf FORMAT [VALUE]...', [['%s', 'text'], ['%d', 'whole number'], ['%.2f', 'number with two decimals'], ['\\n', 'newline']], "printf '%s: %d\\n' fish 3", 'prints fish: 3'],
  ps: ['list running processes', 'ps [aux]', [['aux', 'everything, from all users, with details']], 'ps aux', 'lists every process with its PID'],
  pwd: ['print the directory you are in', 'pwd', [], 'pwd', 'prints something like /home/penguin'],
  rev: ['reverse each line', 'rev [FILE]', [], 'echo abc | rev', 'prints cba'],
  rm: ['delete files for good (there is no bin)', 'rm [-r] [-f] FILE...', [['-r', 'delete directories and everything inside'], ['-f', 'no questions, no error if missing']], 'rm old.txt', 'deletes old.txt'],
  rmdir: ['delete empty directories', 'rmdir DIRECTORY...', [], 'rmdir empty', 'deletes the directory if nothing is in it'],
  sed: ['edit text as it streams past', "sed [-n] [-i] 'SCRIPT' [FILE]", [['s/A/B/', 'replace the first A on each line with B'], ['s/A/B/g', 'replace every A'], ["-n '2,4p'", 'print only lines 2 to 4'], ['/A/d', 'delete lines that contain A'], ['-i', 'change the file itself']], "sed 's/cat/dog/g' pets.txt", 'prints pets.txt with every cat turned into dog'],
  seq: ['print a run of numbers', 'seq [FIRST [STEP]] LAST', [], 'seq 1 5', 'prints 1 to 5, one per line'],
  sort: ['sort lines', 'sort [OPTIONS] [FILE]', [['-n', 'by number, so 9 comes before 10'], ['-r', 'reverse'], ['-u', 'drop repeated lines'], ['-k 2', 'sort by the second column'], ['-t SEP', 'the character between columns']], 'sort -rn scores.txt', 'highest number first'],
  stat: ['show size and permissions of a file', 'stat FILE...', [["-c '%a'", 'only the permission number']], 'stat notes.txt', 'prints details about notes.txt'],
  tac: ['print a file from last line to first', 'tac [FILE]', [], 'tac log.txt', 'newest log line first'],
  tail: ['print the end of a file', 'tail [-n COUNT] [FILE]', [['-n COUNT', 'how many lines (default 10)'], ['-n +2', 'everything from line 2 on']], 'tail -n 5 log.txt', 'prints the last five lines'],
  tar: ['pack files into an archive, or unpack one', 'tar -c|-x|-t [-z] -f ARCHIVE [FILE]...', [['-c', 'create'], ['-x', 'extract'], ['-t', 'list what is inside'], ['-z', 'compress with gzip'], ['-f NAME', 'the archive file'], ['-C DIR', 'extract into DIR']], 'tar -czf logs.tar.gz logs', 'packs the logs directory'],
  tee: ['save a pipe to a file and still print it', 'tee [-a] FILE', [['-a', 'add to the end']], 'ls | tee list.txt', 'prints the listing and saves it'],
  touch: ['make an empty file, or update its date', 'touch FILE...', [], 'touch todo.txt', 'makes todo.txt if it is not there'],
  tr: ['swap or delete characters', 'tr SET1 SET2', [['-d SET', 'delete characters'], ['-s SET', 'squeeze repeats into one'], ['a-z', 'a range of characters']], 'echo hi | tr a-z A-Z', 'prints HI'],
  uniq: ['drop repeated lines that sit next to each other', 'uniq [-c] [FILE]', [['-c', 'show how often each line came'], ['-d', 'only lines that repeat']], 'sort names.txt | uniq -c', 'counts each name (sort first!)'],
  wc: ['count lines, words and bytes', 'wc [-lwc] [FILE]', [['-l', 'lines only'], ['-w', 'words only'], ['-c', 'bytes only']], 'wc -l log.txt', 'prints the number of lines'],
  which: ['show where a command lives', 'which COMMAND', [], 'which ls', 'prints /usr/bin/ls'],
  whoami: ['print your user name', 'whoami', [], 'whoami', 'prints penguin'],
  xargs: ['turn input into arguments for a command', 'xargs [-I {}] COMMAND', [['-n COUNT', 'use COUNT items at a time'], ['-I {}', 'run once per line, with {} replaced by it']], 'cat list.txt | xargs rm', 'deletes every file named in list.txt'],
};
