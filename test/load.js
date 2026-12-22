// Loads the browser scripts the way the page does, and hands back their names.
const fs = require('fs'), vm = require('vm'), path = require('path');
module.exports = (files, names) => vm.runInNewContext(
  files.map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n') + `\n;({${names}})`, { console });
