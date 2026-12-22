const test = require('node:test'), assert = require('node:assert/strict');
const { LEVELS, AGAIN, MAN, newShell, judge, reviewOf } = require('./load')(['shell.js', 'levels.js'], 'LEVELS, AGAIN, MAN, newShell, judge, reviewOf');

function accepts(l, cmd) { const sh = newShell(l), r = sh.run(cmd); return [judge(l, r, sh).ok, r.out + r.err]; }

test('level ids are unique and every review belongs to a level', () => {
  const ids = LEVELS.map(l => l.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of Object.keys(AGAIN)) assert.ok(ids.includes(id), id);
});
for (const l of LEVELS) for (const [kind, v] of [['level', l], ...(AGAIN[l.id] ? [['review', reviewOf(l)]] : [])]) {
  test(`${kind} ${l.id}: right answers pass, doing nothing useful fails`, () => {
    for (const cmd of [v.sol, ...(v.alt || [])]) { const [ok, out] = accepts(v, cmd); assert.ok(ok, `${cmd}\n${out}`); }
    for (const cmd of ['true', 'whoami', 'nonsense']) assert.ok(!accepts(v, cmd)[0], `should not pass: ${cmd}`);
  });
}
