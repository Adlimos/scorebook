// Run with: node tests/actions.test.js
// Every button's data-a="..." must have a handler (actions.<name> = ...) on its page, or tapping it does nothing.
var fs = require('fs'), path = require('path');
function read(f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); }
function used(src) {
  var out = {}, re = /data-a=\\?["']([A-Za-z]+)\\?["']/g, m;
  while ((m = re.exec(src))) out[m[1]] = 1;
  delete out.action;   // the word in the comment that describes the pattern
  return Object.keys(out);
}
function defined(src) {
  var out = {}, re = /actions\.([A-Za-z]+)\s*=/g, m;
  while ((m = re.exec(src))) out[m[1]] = 1;
  return out;
}
var pages = [
  { name: 'basketball', app: 'js/app.js', with: ['js/stats.js', 'js/report.js', 'js/teams.js'] },
  { name: 'lacrosse', app: 'js/lax-app.js', with: ['js/lax-stats.js', 'js/lax-report.js', 'js/teams.js'] }
];
var failed = 0;
pages.forEach(function (pg) {
  var app = read(pg.app), all = [app].concat(pg.with.map(read)).join('\n'), have = defined(app);
  var missing = used(all).filter(function (a) { return !have[a]; });
  if (missing.length) { failed++; console.log('FAIL ' + pg.name + ': buttons with no handler: ' + missing.join(', ')); }
  else console.log('ok   ' + pg.name + ': every button action has a handler');
});
console.log(pages.length - failed + '/' + pages.length + ' passed');
process.exit(failed ? 1 : 0);
