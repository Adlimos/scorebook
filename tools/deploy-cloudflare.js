// Uploads the app to Cloudflare Pages (the second address, next to GitHub Pages).
// Only the files the app serves go up: no tests, tools, worker or notes.
// Usage (from the project folder, after `npx wrangler login` once):  node tools/deploy-cloudflare.js
var fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
var PROJECT = process.env.CF_PAGES_PROJECT || 'dalton-scorebook';
var root = path.join(__dirname, '..'), out = fs.mkdtempSync(path.join(os.tmpdir(), 'scorebook-pages-'));
var KEEP = ['index.html', 'sw.js', 'manifest.webmanifest', 'css', 'js', 'icons', 'vendor'];

function copy(src, dst) {
  if (fs.statSync(src).isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    fs.readdirSync(src).forEach(function (n) { copy(path.join(src, n), path.join(dst, n)); });
  } else fs.copyFileSync(src, dst);
}
KEEP.forEach(function (n) { copy(path.join(root, n), path.join(out, n)); });
// Always check for a new service worker and page, so updates arrive like they do on GitHub Pages.
fs.writeFileSync(path.join(out, '_headers'), '/sw.js\n  Cache-Control: no-cache\n/index.html\n  Cache-Control: no-cache\n/\n  Cache-Control: no-cache\n');

var r = cp.spawnSync('npx', ['--yes', 'wrangler@4', 'pages', 'deploy', out, '--project-name', PROJECT, '--branch', 'main', '--commit-dirty=true'],
  // Run from the upload folder: in the project folder Wrangler would try to set up a Workers config there.
  { stdio: 'inherit', shell: true, cwd: out });
fs.rmSync(out, { recursive: true, force: true });
process.exit(r.status || 0);
