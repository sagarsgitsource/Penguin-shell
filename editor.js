// What a key press does in vi and less. State in, state out, so it can be tested without a page.
//   t text, p cursor, m mode ('n' normal, 'i' insert, ':' or '/' while typing a command),
//   c the command being typed, u undo list, msg bottom line, q true when closing, w true when saving
function viKey(s, key, readOnly) {
  s = { ...s, msg: '', w: false };
  const { t, p } = s, from = t.lastIndexOf('\n', p - 1) + 1, e = t.indexOf('\n', p), to = e < 0 ? t.length : e;
  const edit = (text, pos) => { s.u = [...(s.u || []).slice(-50), [t, p]]; s.t = text; s.p = Math.max(0, Math.min(pos, text.length)); };
  const search = () => {
    if (!s.find) return;
    let i = t.indexOf(s.find, p + 1);
    if (i < 0) i = t.indexOf(s.find);
    if (i < 0) s.msg = 'Pattern not found: ' + s.find; else s.p = i;
  };
  if (s.m === 'i') { if (key === 'Escape') { s.m = 'n'; s.p = Math.max(from, p - 1); } return s; }
  if (s.m === ':' || s.m === '/') {
    if (key === 'Escape') { s.m = 'n'; s.c = ''; }
    else if (key === 'Backspace') { if (s.c) s.c = s.c.slice(0, -1); else s.m = 'n'; }
    else if (key === 'Enter') {
      const c = s.c, m = s.m;
      s.m = 'n';
      s.c = '';
      if (m === '/') { s.find = c || s.find; search(); }
      else if (readOnly) { if (/^q!?$/.test(c)) s.q = true; else s.msg = 'Not available: ' + c; }
      else if (/^(wq|x)!?$/.test(c)) { s.w = true; s.q = true; }
      else if (/^w!?$/.test(c)) { s.w = true; s.msg = 'written'; }
      else if (c === 'q!') s.q = true;
      else if (c === 'q') { if (t !== s.saved) s.msg = 'No write since last change (use :wq to save, :q! to throw away)'; else s.q = true; }
      else if (/^\d+$/.test(c)) s.p = t.split('\n').slice(0, c - 1).join('\n').length + (c > 1 ? 1 : 0);
      else s.msg = 'Not an editor command: ' + c;
      s.p = Math.min(s.p, t.length);
    } else if (key.length === 1) s.c += key;
    return s;
  }
  const pre = s.pre || '';
  s.pre = '';
  if (key === ':' || key === '/') { s.m = key; s.c = ''; return s; }
  const line = d => { const l = t.split('\n'), n = t.slice(0, p).split('\n').length - 1, k = Math.max(0, Math.min(l.length - 1, n + d)); s.p = l.slice(0, k).join('\n').length + (k ? 1 : 0) + Math.min(p - from, l[k].length); };
  if (key === 'n') search();
  else if (key === 'G') s.p = t.replace(/\n$/, '').lastIndexOf('\n') + 1;
  else if (key === 'g') { if (pre === 'g') s.p = 0; else s.pre = 'g'; }
  else if (key === 'j' || key === 'ArrowDown') line(1);
  else if (key === 'k' || key === 'ArrowUp') line(-1);
  else if (readOnly) { if (key === 'q') s.q = true; else if (key === ' ' || key === 'f') line(12); else if (key === 'b') line(-12); }
  else if (key === 'h' || key === 'ArrowLeft') s.p = Math.max(from, p - 1);
  else if (key === 'l' || key === 'ArrowRight') s.p = Math.min(to, p + 1);
  else if (key === '0') s.p = from;
  else if (key === '$') s.p = to;
  else if (key === 'i') s.m = 'i';
  else if (key === 'a') { s.m = 'i'; s.p = Math.min(to, p + 1); }
  else if (key === 'A') { s.m = 'i'; s.p = to; }
  else if (key === 'I') { s.m = 'i'; s.p = from; }
  else if (key === 'o') { edit(t.slice(0, to) + '\n' + t.slice(to), to + 1); s.m = 'i'; }
  else if (key === 'O') { edit(t.slice(0, from) + '\n' + t.slice(from), from); s.m = 'i'; }
  else if (key === 'x') { if (p < to) edit(t.slice(0, p) + t.slice(p + 1), p); }
  else if (key === 'd') { if (pre === 'd') { const r = t.slice(0, from) + t.slice(to + 1); edit(r, Math.min(from, r.length)); } else s.pre = 'd'; }
  else if (key === 'u') { const b = (s.u || []).at(-1); if (b) { s.u = s.u.slice(0, -1); [s.t, s.p] = b; } else s.msg = 'Already at oldest change'; }
  else if (key === 'Z') { if (pre === 'Z') { s.w = true; s.q = true; } else s.pre = 'Z'; }
  return s;
}
