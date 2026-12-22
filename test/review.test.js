const test = require('node:test'), assert = require('node:assert/strict');
const { Review } = require('./load')(['review.js'], 'Review');
const MIN = 60e3, DAY = 864e5;
const ids = l => [...l];

test('a newly learned command comes back after ten minutes, not before', () => {
  const r = new Review();
  r.learn('grep', 0);
  assert.deepEqual(ids(r.due(9 * MIN)), []);
  assert.deepEqual(ids(r.due(10 * MIN)), ['grep']);
});

test('remembering makes the wait grow: 1, 3, 7, 16, then 35 days', () => {
  const r = new Review();
  r.learn('grep', 0);
  let now = 10 * MIN;
  for (const days of [1, 3, 7, 16, 35, 35]) {
    r.grade('grep', true, now);
    assert.deepEqual(ids(r.due(now + days * DAY - 1)), []);
    now += days * DAY;
    assert.deepEqual(ids(r.due(now)), ['grep']);
  }
});

test('forgetting starts the command over, however well it was known', () => {
  const r = new Review();
  r.learn('grep', 0);
  for (let i = 0; i < 4; i++) r.grade('grep', true, 0);
  r.grade('grep', false, 0);
  assert.deepEqual(ids(r.due(10 * MIN)), ['grep']);
  r.grade('grep', true, 10 * MIN);
  assert.deepEqual(ids(r.due(10 * MIN + DAY)), ['grep']);
});

test('solving a level again does not throw away its progress', () => {
  const r = new Review();
  r.learn('grep', 0);
  r.grade('grep', true, 0);
  r.learn('grep', 0);
  assert.deepEqual(ids(r.due(DAY - 1)), []);
});

test('the most overdue command comes first', () => {
  const r = new Review();
  r.learn('cut', 5 * MIN);
  r.learn('grep', 0);
  assert.deepEqual(ids(r.due(DAY)), ['grep', 'cut']);
});
