const test = require('node:test'), assert = require('node:assert/strict');
const { viKey } = require('./load')(['editor.js'], 'viKey');
const start = t => ({ t, saved: t, p: 0, m: 'n', c: '' });
// Letters pressed in insert mode are typed by the page's text box; the test does the same.
const press = (s, keys, ro) => keys.reduce((s, k) => s.m === 'i' && k !== 'Escape' ? { ...s, t: s.t.slice(0, s.p) + k + s.t.slice(s.p), p: s.p + k.length } : viKey(s, k, ro), s);

test('vi: open a line below, type, save and quit', () => {
  const s = press(start('Penguins only\n'), ['o', 'No seals', 'Escape', ...':wq', 'Enter']);
  assert.equal(s.t, 'Penguins only\nNo seals\n');
  assert.ok(s.w && s.q);
});
test('vi: dd deletes the line, u brings it back', () => {
  let s = press(start('a\nb\nc\n'), [...'jdd']);
  assert.equal(s.t, 'a\nc\n');
  s = press(s, ['u']);
  assert.equal(s.t, 'a\nb\nc\n');
});
test('vi: :q refuses to lose changes, :q! does not save', () => {
  let s = press(start('ab\n'), ['x', ...':q', 'Enter']);
  assert.ok(!s.q && /No write/.test(s.msg));
  s = press(s, [...':q!', 'Enter']);
  assert.ok(s.q && !s.w);
});
test('less: search moves to the match, keys never change the text, q quits', () => {
  const s = press(start('one\ntwo\nthree\n'), [...'/three', 'Enter', 'x', 'd', 'd', 'i'], true);
  assert.equal(s.p, 8);
  assert.equal(s.t, 'one\ntwo\nthree\n');
  assert.ok(press(s, ['q'], true).q);
});
