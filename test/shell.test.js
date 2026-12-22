// The real bash on this machine is the source of truth: run the same line in both and compare.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const { Shell } = require('./load')(['shell.js', 'system.js'], 'Shell');
const FILES = {
  'a.txt': 'one two\nthree\nfour five six\n', 'b.txt': 'one two\n3\nfour five six\nseven\n', 'n.txt': '10\n9\n100\n9\n2\n',
  'c.csv': 'name,job,n\npip,scout,12\nbo,cook,7\ntuva,scout,18\n', 'my file.txt': 'spaced\n', '.hid': 'h\n', 'd/x.log': 'error A\nok\nError B\n', 'd/e/y.log': 'ok\nerror C\n', 'd/e/z.txt': '',
};
const LINES = fs.readFileSync(path.join(__dirname, 'shell-cases.txt'), 'utf8').trim().split('\n');

for (const line of LINES) test(line, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'floe-'));
  try {
    for (const [p, d] of Object.entries(FILES)) { fs.mkdirSync(path.dirname(path.join(home, p)), { recursive: true }); fs.writeFileSync(path.join(home, p), d); }
    const real = spawnSync('bash', ['-c', 'umask 022; ' + line], { cwd: home, env: { PATH: process.env.PATH, HOME: '/home/penguin', LC_ALL: 'C' }, encoding: 'utf8' });
    // ls prints one name per line unless it writes to a terminal, so pipe ours through a non-terminal too
    const sh = new Shell(FILES);
    let out = '';
    sh.steps = 0; sh.termErr = () => {};
    sh.runList(line, (fd, s) => { if (fd === 1) out += s; }, false);
    // cmp says "char" in place of "byte" in the plain C locale used here
    assert.equal(out, real.stdout.replace(/differ: char/g, 'differ: byte'));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
