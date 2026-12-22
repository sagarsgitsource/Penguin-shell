// The page: shows a challenge, runs what is typed, and keeps progress.
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const md = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const FISH = on => `<svg viewBox="0 0 38 20" aria-hidden="true"><path fill="${on ? '#ff8a5c' : '#b9d2d1'}" d="M2 10Q14-4 27 9L36 2v16L27 11Q14 24 2 10z"/><circle cx="9" cy="8.500" r="1.700" fill="#0b2a31"/></svg>`;
const FLOE = done => `<svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true"><path fill="#8cc3c8" d="M5 22L12 42 34 50 70 48 92 38 96 20z"/><path fill="${done ? '#fff' : '#d3e9e8'}" d="M5 22L22 9 58 6 88 10 96 20 74 31 30 33z"/></svg>`;
const wing = (c, d) => `<path class="${c}" fill="#12303a" d="${d}"/>`;
$('track').insertAdjacentHTML('afterend', `<div id="pen"><svg viewBox="0 0 76 92" aria-hidden="true"><path fill="#ff8a3c" d="M18 90q2-9 13-8l2 8zM43 90l2-8q11-1 13 8z"/>${wing('dn', 'M15 40Q2 54 6 70q8-4 13-14zM61 40q13 14 9 30-8-4-13-14z')}${wing('up', 'M17 44Q0 34-2 16q12 2 22 18zM59 44q17-10 19-28-12 2-22 18z')}<path fill="#12303a" d="M38 3q22 0 22 25 6 12 6 30 0 28-28 28T10 58q0-18 6-30Q16 3 38 3z"/><path fill="#fff" d="M38 46q20 0 20 18 0 19-20 19T18 64q0-18 20-18z"/><path fill="#fff" d="M38 22q4-9 11-7 7 3 5 13-3 10-16 10T22 28q-2-10 5-13 7-2 11 7z"/><circle cx="30" cy="24" r="3" fill="#12303a"/><circle cx="46" cy="24" r="3" fill="#12303a"/><path fill="#ff8a3c" d="M31 29h14l-7 8z"/><path fill="#d8402a" d="M14 38q24 10 48 0v8q-6 3-12 4l4 16-9 1-3-16Q26 51 14 46z"/></svg></div>`);

const KEY = 'penguin-shell';
let save = { done: {}, cards: {}, cur: LEVELS[0].id };
try { save = Object.assign(save, JSON.parse(localStorage.getItem(KEY))); } catch {}
const review = new Review(save.cards);
const byId = id => LEVELS.find(l => l.id === id);
for (const id of Object.keys(save.cards)) if (!byId(id)) delete save.cards[id];
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch {} };
const touch = matchMedia('(pointer: coarse)').matches;

let ed = null, L, sh, won, help, mode = 'level', queue = [], scheduled = false, at = 0, draft = '', tab = 0;
const solved = () => LEVELS.filter(l => save.done[l.id]);

function say(text, cls = '') {
  if (!text) return;
  const d = document.createElement('div');
  d.className = cls;
  d.textContent = text.replace(/\n$/, '');
  $('log').append(d);
  while ($('log').childElementCount > 400) $('log').firstChild.remove();
}
const down = () => { $('scr').scrollTop = $('scr').scrollHeight; };
const prompt = () => `${sh.user}@${sh.host}:${sh.tilde(sh.cwd)}${sh.user === 'root' ? '#' : '$'} `;
const focus = () => { if (!touch && !ed) $('cmd').focus({ preventScroll: true }); };
function tip(s) { $('tip').hidden = !s; $('tip').innerHTML = s ? md(s) : ''; }

function status() {
  const n = review.due(Date.now()).length, fish = Object.values(save.done).reduce((a, b) => a + b, 0), k = solved().length;
  $('score').textContent = `${k} of ${LEVELS.length} solved, ${fish} fish caught`;
  $('rev').textContent = n ? `Review ${n} from memory` : 'No reviews due';
  $('rev').className = n ? 'go' : '';
  $('rev').disabled = !n;
}
function map() {
  $('tabs').innerHTML = CHAPTERS.map((c, i) => `<button data-c="${i}" aria-current="${i === tab}">${esc(c.name)}<small>${c.levels.filter(l => save.done[l.id]).length}/${c.levels.length}</small></button>`).join('');
  const c = CHAPTERS[tab];
  $('track').innerHTML = c.levels.map((l, i) => `<button data-id="${l.id}" class="${tab === L.c && l.id === L.id ? 'on' : ''}" title="${esc(l.t)}" aria-label="Challenge ${i + 1}: ${esc(l.t)}${save.done[l.id] ? ', solved' : ''}">${FLOE(save.done[l.id])}<span>${i + 1}</span></button>`).join('');
  $('pen').hidden = tab !== L.c;
  $('pen').style.left = `calc(max(16px,3vw) + (100% - 2*max(16px,3vw))*${(L.i + .5) / c.levels.length})`;
}
function sheet() {
  const s = solved();
  $('none').hidden = !!s.length;
  $('all').hidden = !s.length;
  $('mine').innerHTML = s.map(l => `<div><h3>${esc(l.t)}</h3><code>${esc(l.sol)}</code><p>${md(l.learn)}</p></div>`).join('');
}
function ref() {
  const q = $('find').value.trim().toLowerCase();
  const hit = Object.keys(MAN).sort().filter(n => !q || (n + ' ' + MAN[n][0]).toLowerCase().includes(q));
  $('ref').innerHTML = hit.map(n => `<div><button data-man="${n}">${n}</button><p>${esc(MAN[n][0])}</p><code>${esc(MAN[n][3])}</code></div>`).join('') || '<p>No command matches. Try a shorter word.</p>';
}

function open(l, m = 'level') {
  const hop = L && L.id !== l.id;
  mode = m;
  L = m === 'level' ? l : reviewOf(l);
  tab = L.c;
  won = false;
  help = 3;
  scheduled = m === 'review' && review.due(Date.now()).includes(l.id);
  if (m === 'level') { save.cur = l.id; store(); }
  const c = CHAPTERS[L.c];
  $('where').textContent = m === 'level' ? `${c.name}, challenge ${L.i + 1} of ${c.levels.length}` : `From memory${queue.length ? `, ${queue.length} more after this` : ''}`;
  $('name').textContent = m === 'level' ? L.t : 'Which command was it?';
  $('what').innerHTML = md(L.task);
  $('use').innerHTML = m === 'level' ? L.use.map(u => `<button class="cmd" data-man="${u}" title="Open the manual page">man ${u}</button>`).join('') : '';
  $('hint').hidden = m !== 'level';
  $('ans').textContent = m === 'level' ? 'Show the answer' : 'I forgot';
  $('acts').hidden = false;
  $('won').hidden = true;
  tip('');
  fresh();
  $('log').textContent = '';
  if (m === 'level' && L.id === 'hello' && !solved().length) say('Welcome to the ice. Type a command below and press Enter.\nType help to list the commands.', 'g');
  map();
  status();
  $('pen').classList.remove('yay');
  if (hop) { $('pen').classList.remove('hop'); void $('pen').offsetWidth; $('pen').classList.add('hop'); }
  document.querySelector('#tabs [aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  focus();
}
function fresh() {
  const h = sh?.hist || [];
  sh = newShell(L);
  sh.hist = h;
  at = h.length;
  closeEd();
  sh.onedit = openEd;
  sh.onclear = () => { $('log').textContent = ''; };
  $('ps').textContent = prompt();
}
const mark = () => JSON.stringify([...snapshot(sh)].map(([p, n]) => [p, n.t, n.d, n.m]));

function hint() { if (won || mode !== 'level') return; help = Math.min(help, 2); tip(L.hint); }
function answer() {
  if (won) return;
  help = 1;
  tip(mode === 'level' ? `Type this yourself, it helps you remember: \`${L.sol}\`${L.ref || L.seq || L.id === 'less' ? '. ' + L.hint : ''}` : `It was \`${L.sol}\`. Type it now. It will come back in ten minutes.${L.ref || L.seq || L.id === 'less' ? ' ' + L.hint : ''}`);
  if (mode === 'review') { review.grade(L.id, false, Date.now()); scheduled = false; store(); status(); }
  focus();
}
function reset() { fresh(); say('The files are back as they were at the start.', 'g'); down(); focus(); }

function win() {
  won = true;
  const now = Date.now();
  let head, next, extra = '';
  if (mode === 'level') {
    save.done[L.id] = Math.max(save.done[L.id] || 0, help);
    review.learn(L.id, now);
    head = `<div class="fish" role="img" aria-label="${help} of 3 fish">${[1, 2, 3].map(i => FISH(i <= help)).join('')}</div><h3>Solved</h3>`;
    const due = review.due(now).length, n = LEVELS[LEVELS.indexOf(byId(L.id)) + 1];
    if (due >= 3) next = `<button class="go" data-do="review">Review ${due} from memory</button>` + (n ? '<button data-do="next">Next challenge</button>' : '');
    else next = n ? '<button class="go" data-do="next">Next challenge</button>' : '<button class="go" data-do="know">Practice what I know</button>';
    extra = '<button data-do="again">Once more from memory</button>';
  } else {
    if (scheduled) review.grade(L.id, true, now);
    const w = save.cards[L.id].at - now, d = Math.round(w / 864e5);
    head = `<h3>${help === 3 ? 'You remembered' : 'Got it'}</h3><p>Next review in ${d >= 1 ? `${d} day${d > 1 ? 's' : ''}` : `${Math.max(1, Math.round(w / 6e4))} minutes`}.</p>`;
    next = `<button class="go" data-do="next">${queue.length ? 'Next one' : 'Back to the challenges'}</button>`;
  }
  store();
  tip('');
  $('won').innerHTML = `${head}<p>One way to do it:</p><pre>${esc(L.sol)}</pre><p>${md(L.learn)}</p><div class="row">${next}${extra}</div>`;
  $('won').hidden = false;
  $('acts').hidden = true;
  if (innerWidth < 900) $('won').scrollIntoView({ block: 'nearest' });
  say(touch ? 'Solved!' : 'Solved! Press Enter to go on.', 'g');
  $('pen').classList.remove('hop');
  $('pen').classList.add('yay');
  map(); status(); sheet();
}
function next() {
  if (mode === 'review') {
    if (queue.length) return open(byId(queue.shift()), 'review');
    return open(LEVELS.find(l => !save.done[l.id]) || byId(save.cur));
  }
  const n = LEVELS[LEVELS.indexOf(byId(L.id)) + 1];
  if (n) open(n);
}
function startReview(ids) { if (!ids.length) return; queue = ids.slice(0, 10); open(byId(queue.shift()), 'review'); scrollTo({ top: 0 }); }
const DO = { next, review: () => startReview(review.due(Date.now())), again: () => { queue = []; open(byId(L.id), 'review'); }, know: () => startReview(solved().map(l => l.id).sort((a, b) => save.cards[a].at - save.cards[b].at)) };

function enter(line) {
  if (!line.trim()) {
    if (won) return $('won').querySelector('.go').click();
    say(prompt());
    return down();
  }
  say(prompt() + line);
  if (sh.hist[sh.hist.length - 1] !== line) sh.hist.push(line);
  at = sh.hist.length;
  const w = line.trim(), game = { hint, answer, reset, next }[w];
  if (game) { game(); return down(); }
  const before = mark(), r = sh.run(line);
  for (const [fd, s] of r.log) say(s, fd === 2 ? 'e' : '');
  $('ps').textContent = prompt();
  if (!won && !ed) {
    const j = judge(L, r, sh);
    if (j.ok) win();
    else if (r.err) tip('Something went wrong. The message in the terminal says what.');
    else if (j.why && mark() !== before) tip(j.why + ' **Reset files** puts everything back.');
    else if (r.out && L.use.some(u => w.startsWith(u)) && !L.ck) tip('That ran, but it is not the result we want yet.');
    else if (help === 3) tip('');
  }
  down();
}

// ---- full-screen programs: nano, vi and less ----
function openEd(o) {
  const path = o.path, vi = o.kind !== 'nano';
  ed = { ...o, s: { t: o.text, saved: o.text, p: 0, m: vi ? 'n' : 'i', c: '', msg: '' } };
  $('ed').hidden = false;
  $('edt').textContent = `${o.kind === 'less' ? 'less' : o.kind}  ${path}`;
  $('edk').innerHTML = ({ nano: [['Save', '^o', 'Ctrl+O'], ['Exit', '^x', 'Ctrl+X']], vi: [['i', 'i', 'type'], ['Esc', 'Escape', 'stop typing'], [':wq', ':wq', 'save, quit'], [':q!', ':q!', 'quit, no save']], less: [['/', '/', 'search'], ['n', 'n', 'next match'], ['Space', ' ', 'next page'], ['q', 'q', 'quit']] })[o.kind].map(([t, k, d]) => `<button type="button" data-k="${esc(k)}"><b>${esc(t)}</b> ${d}</button>`).join('');
  draw();
  $('edx').focus({ preventScroll: true });
}
function closeEd() { ed = null; $('ed').hidden = true; }
function draw() {
  const { s, kind } = ed, x = $('edx');
  if (x.value !== s.t) x.value = s.t;
  if (kind !== 'nano') {
    x.setSelectionRange(s.p, s.m === 'i' ? s.p : Math.min(s.t.length, s.p + (s.find && s.t.startsWith(s.find, s.p) ? s.find.length : 1)));
    if (s.m !== 'i') x.scrollTop = Math.max(0, (s.t.slice(0, s.p).split('\n').length - 5) * parseFloat(getComputedStyle(x).lineHeight));
  }
  $('edm').textContent = s.msg || (s.m === ':' || s.m === '/' ? s.m + s.c + '_' : kind === 'nano' ? (s.t === s.saved ? '' : 'Modified') : s.m === 'i' ? '-- INSERT --' : kind === 'less' ? 'Type / to search, q to quit' : 'Press i to type');
}
function saveEd() {
  let t = ed.s.t;
  if (t && !t.endsWith('\n')) t += '\n';
  try { ed.save(t); ed.s.t = ed.s.saved = t; ed.s.msg = 'Saved'; return true; } catch (e) { ed.s.msg = e.message; ed.s.q = false; return false; }
}
function doneEd() {
  closeEd();
  $('ps').textContent = prompt();
  if (!won) { const j = judge(L, { out: '', err: '', log: [] }, sh); if (j.ok) win(); else if (j.why) tip(j.why); }
  down();
  $('cmd').focus({ preventScroll: true });
}
function edKey(k) { // returns false when the text box should handle the key itself
  const x = $('edx');
  ed.s.t = x.value;
  if (ed.kind === 'nano') {
    if (ed.ask) { if (/^y$/i.test(k)) { ed.ask = false; if (saveEd()) return doneEd(); } else if (/^n$/i.test(k)) return doneEd(); else if (k === 'Escape') { ed.ask = false; ed.s.msg = ''; } draw(); return; }
    if (k === '^o' || k === '^s') saveEd();
    else if (k === '^x') { if (ed.s.t === ed.s.saved) return doneEd(); ed.ask = true; ed.s.msg = 'Save changes? Press Y for yes, N for no'; $('edk').insertAdjacentHTML('beforeend', '<button type="button" data-k="y">Yes</button><button type="button" data-k="n">No</button>'); }
    else return false;
    return draw();
  }
  if (ed.s.m === 'i') ed.s.p = x.selectionStart;
  if (ed.s.m === 'i' && k !== 'Escape') return false;
  ed.s = viKey(ed.s, k, ed.kind === 'less');
  if (ed.s.w) saveEd();
  if (ed.s.q) return doneEd();
  draw();
}
$('edx').onkeydown = e => {
  if (e.isComposing || /^(Shift|Control|Alt|Meta|Unidentified|Process)$/.test(e.key)) return;
  if (e.ctrlKey || e.metaKey) { const k = e.key.toLowerCase(); if (ed.kind === 'nano' && 'oxs'.includes(k)) { e.preventDefault(); edKey('^' + k); } return; }
  if (edKey(e.key) !== false) e.preventDefault();
};
$('edx').addEventListener('beforeinput', e => { if (ed && (ed.ask || ed.kind !== 'nano' && ed.s.m !== 'i')) { e.preventDefault(); for (const c of e.data || '') if (ed) edKey(c); if (ed && /Break|Paragraph/.test(e.inputType)) edKey('Enter'); } });
$('edx').oninput = () => { ed.s.t = $('edx').value; ed.s.msg = ''; if (ed.kind !== 'nano') ed.s.p = $('edx').selectionStart; draw(); };
$('edx').onclick = () => { if (ed.kind !== 'nano') { ed.s.p = $('edx').selectionStart; draw(); } };
$('edk').onclick = e => { const k = e.target.closest('button')?.dataset.k; if (!k) return; if (k.length > 1 && k[0] === ':') { for (const c of ['Escape', ...k, 'Enter']) if (ed) edKey(c); } else edKey(k); if (ed) $('edx').focus({ preventScroll: true }); };

$('f').onsubmit = e => { e.preventDefault(); const v = $('cmd').value; $('cmd').value = ''; enter(v); };
function tabKey() {
  const i = $('cmd'), p = i.selectionStart, { text, list } = sh.complete(i.value.slice(0, p));
  if (list.length > 1 && text === i.value.slice(0, p)) { say(prompt() + i.value); say(list.map(s => s.trim()).join('  ')); down(); }
  i.value = text + i.value.slice(p);
  i.setSelectionRange(text.length, text.length);
}
function recall(d) {
  if (at === sh.hist.length) draft = $('cmd').value;
  at = Math.max(0, Math.min(sh.hist.length, at + d));
  const v = at === sh.hist.length ? draft : sh.hist[at];
  $('cmd').value = v;
  $('cmd').setSelectionRange(v.length, v.length);
}
$('cmd').onkeydown = e => {
  const c = e.ctrlKey && e.key.toLowerCase(), i = $('cmd');
  if (e.key === 'Tab' && !e.shiftKey && i.value) tabKey();
  else if (e.key === 'ArrowUp') recall(-1);
  else if (e.key === 'ArrowDown') recall(1);
  else if (c === 'l') $('log').textContent = '';
  else if (c === 'c' && i.selectionStart === i.selectionEnd) { say(prompt() + i.value + '^C'); i.value = ''; at = sh.hist.length; down(); }
  else if (c === 'u') i.value = i.value.slice(i.selectionStart);
  else if (c === 'a') i.setSelectionRange(0, 0);
  else if (c === 'e') i.setSelectionRange(i.value.length, i.value.length);
  else return;
  e.preventDefault();
};
$('scr').onclick = () => { if (!String(getSelection())) $('cmd').focus({ preventScroll: true }); };
$('keys').innerHTML = ['Tab', '↑', '|', '>', '-', '/', '~', '*', '$', '"', "'", '{', '}'].map(k => `<button type="button">${esc(k)}</button>`).join('');
$('keys').onpointerdown = e => e.preventDefault();
$('keys').onclick = e => {
  const k = e.target.closest('button')?.textContent, i = $('cmd');
  if (!k) return;
  if (k === 'Tab') tabKey(); else if (k === '↑') recall(-1); else i.setRangeText(k, i.selectionStart, i.selectionEnd, 'end');
  i.focus({ preventScroll: true });
};
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.id) { queue = []; open(byId(b.dataset.id)); }
  else if (b.dataset.c) { tab = +b.dataset.c; const l = CHAPTERS[tab].levels; queue = []; open(l.find(x => !save.done[x.id]) || l[0]); }
  else if (b.dataset.do) DO[b.dataset.do]();
  else if (b.dataset.man) {
    if (ed) return;
    const c = 'man ' + b.dataset.man;
    say(prompt() + c);
    say(sh.run(c).out);
    down();
    if (b.closest('#ref')) $('term').scrollIntoView({ block: 'center' });
    focus();
  }
});
$('hint').onclick = () => { hint(); focus(); };
$('ans').onclick = answer;
$('reset').onclick = reset;
$('rev').onclick = DO.review;
$('all').onclick = DO.know;
$('find').oninput = ref;
$('wipe').onclick = () => {
  if ($('wipe').dataset.sure) { try { localStorage.removeItem(KEY); } catch {} location.reload(); return; }
  $('wipe').dataset.sure = 1;
  $('wipe').textContent = 'Press again to erase everything';
  setTimeout(() => { delete $('wipe').dataset.sure; $('wipe').textContent = 'Erase my progress'; }, 4000);
};
setInterval(status, 30e3);

function start(d) {
  sheet();
  ref();
  queue = (d?.queue || []).filter(byId);
  open(byId(d?.id) || byId(save.cur) || LEVELS[0], d?.mode === 'review' ? 'review' : 'level');
  if (d?.draft) $('cmd').value = d.draft;
  if (d?.find) { $('find').value = d.find; ref(); }
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ id: L?.id, mode, queue, draft: $('cmd').value, find: $('find').value }));
if (hot?.ready) hot.ready(start); else start(hot?.data ?? {});
}
