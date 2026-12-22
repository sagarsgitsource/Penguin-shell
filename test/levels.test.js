const test = require('node:test'), assert = require('node:assert/strict');
const { LEVELS, CMDS, AGAIN, MAN, newShell, judge, reviewOf } = require('./load')(['shell.js', 'system.js', 'levels-more.js', 'levels.js'], 'LEVELS, CMDS, AGAIN, MAN, newShell, judge, reviewOf');

function accepts(l, cmd) { const sh = newShell(l); sh.hist = [cmd]; const r = sh.run(cmd); return [judge(l, r, sh).ok, r.out + r.err]; }

test('level ids are unique and every review belongs to a level', () => {
  const ids = LEVELS.map(l => l.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of Object.keys(AGAIN)) assert.ok(ids.includes(id), id);
});
for (const l of LEVELS) for (const [kind, v] of [['level', l], ...(AGAIN[l.id] ? [['review', reviewOf(l)]] : [])]) {
  test(`${kind} ${l.id}: right answers pass, doing nothing useful fails`, () => {
    for (const cmd of [v.ref || v.sol, ...(v.alt || [])]) { const [ok, out] = accepts(v, cmd); assert.ok(ok, `${cmd}\n${out}`); }
    for (const cmd of ['true', 'whoami', 'nonsense'].filter(c => c !== v.sol)) assert.ok(!accepts(v, cmd)[0], `should not pass: ${cmd}`);
  });
}

for (const l of LEVELS.filter(l => l.seq)) test(`level ${l.id}: also passes one line at a time, and only at the end`, () => {
  const sh = newShell(l);
  l.seq.forEach((c, i) => { const r = sh.run(c); assert.equal(judge(l, r, sh).ok, i === l.seq.length - 1, c); });
});
test('every command named by a level exists and has a manual page', () => {
  for (const l of LEVELS) for (const u of l.use) assert.ok(CMDS[u] && MAN[u], `${l.id}: ${u}`);
});
test('every command in the 100+ list exists and has a manual page', () => {
  const all = 'pwd whoami date ls clear cat less more touch rm vi nano mkdir rmdir cd cp mv head tail sort uniq split grep egrep shuf wc cmp diff find updatedb locate history man which bc cal uptime script alias gzip gunzip tar zip unzip wget curl apt yum dnf rpm dpkg systemctl printenv export source awk cut sed tr truncate fold su exit sudo ssh scp chmod chown chgrp free top du df hostname lscpu arch lsblk uname ps pgrep kill pkill jobs bg fg nohup sleep ifconfig ping telnet netstat traceroute reboot shutdown useradd passwd groupadd id userdel groupdel usermod at crontab bash firewall-cmd';
  for (const n of all.split(' ')) assert.ok(CMDS[n] && MAN[n], n);
});
test('administrator commands are refused without sudo', () => {
  for (const c of ['useradd x', 'reboot', 'apt install tree', 'systemctl start heater', 'chown root f', 'echo x > /etc/hostname']) { const sh = newShell({ files: { f: '' } }); assert.ok(sh.run(c).code, c); }
});
test('ssh and su nest, and exit comes back out', () => {
  const sh = newShell({}), at = () => `${sh.user}@${sh.host}:${sh.cwd}`;
  sh.run('ssh pip@ship'); assert.equal(at(), 'pip@ship:/home/pip');
  sh.run('sudo su'); assert.equal(at(), 'root@ship:/home/pip');
  sh.run('exit'); assert.equal(at(), 'pip@ship:/home/pip');
  sh.run('exit'); assert.equal(at(), 'penguin@floe:/home/penguin');
});
