// Uploads the app to Cloudflare Pages (the second address, next to GitHub Pages).
// Only the files the app serves go up: no tests, tools, worker or notes.
// Usage (from the project folder, after `npx wrangler login` once):  node tools/deploy-cloudflare.js
//   --sandbox  uploads a test copy instead, to its own address (https://sandbox.<project>.pages.dev). The real
//              address is not touched. The copy has cloud sync off: no sign-in, it can't read or change the
//              real database, data stays in each browser, every sport is open, and the page says SANDBOX.
var fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
var PROJECT = process.env.CF_PAGES_PROJECT || 'dalton-scorebook';
var root = path.join(__dirname, '..'), out = fs.mkdtempSync(path.join(os.tmpdir(), 'scorebook-pages-'));
var SANDBOX = process.argv.indexOf('--sandbox') >= 0;
// Automated runs (GitHub Actions) may only ever upload the sandbox, never the real site.
if (process.env.GITHUB_ACTIONS && !SANDBOX) { console.error('Refusing: automated runs can only upload the sandbox (--sandbox).'); process.exit(1); }
var KEEP = ['index.html', 'lax.html', 'sw.js', 'manifest.webmanifest', 'css', 'js', 'icons', 'vendor'];

function copy(src, dst) {
  if (fs.statSync(src).isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    fs.readdirSync(src).forEach(function (n) { copy(path.join(src, n), path.join(dst, n)); });
  } else fs.copyFileSync(src, dst);
}
KEEP.forEach(function (n) { copy(path.join(root, n), path.join(out, n)); });
if (SANDBOX) fs.writeFileSync(path.join(out, 'js', 'firebase-config.js'),
  '// Sandbox copy: no cloud sync, data stays in this browser.\nwindow.SB_FIREBASE = { config: null, sandbox: true, book: \'dalton\' };\n');
// Always check for a new service worker and page, so updates arrive like they do on GitHub Pages.
fs.writeFileSync(path.join(out, '_headers'), '/sw.js\n  Cache-Control: no-cache\n/index.html\n  Cache-Control: no-cache\n/lax.html\n  Cache-Control: no-cache\n/\n  Cache-Control: no-cache\n');

var r = cp.spawnSync('npx', ['--yes', 'wrangler@4', 'pages', 'deploy', out, '--project-name', PROJECT, '--branch', SANDBOX ? 'sandbox' : 'main', '--commit-dirty=true'],
  // Run from the upload folder: in the project folder Wrangler would try to set up a Workers config there.
  { stdio: 'inherit', shell: true, cwd: out });
fs.rmSync(out, { recursive: true, force: true });
process.exit(r.status || 0);
