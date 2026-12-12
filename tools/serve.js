// Minimal static server for local testing: node tools/serve.js [port] [--sandbox]
// Serves the project root. Use your laptop's LAN IP on the Fire to test on the tablet.
// --sandbox: cloud sync off (no sign-in, nothing reaches the real database; data stays in the browser),
// every sport open, and a SANDBOX badge on the page.
var http = require('http');
var fs = require('fs');
var path = require('path');

var root = path.resolve(__dirname, '..');
var args = process.argv.slice(2);
var sandbox = args.indexOf('--sandbox') >= 0;
var port = parseInt(args.filter(function (a) { return a.indexOf('--') !== 0; })[0], 10) || 8080;
var SANDBOX_CONFIG = '// Sandbox copy: no cloud sync, data stays in this browser.\nwindow.SB_FIREBASE = { config: null, sandbox: true, book: \'dalton\' };\n';
var types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

http.createServer(function (req, res) {
  var p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  var file = path.join(root, p);
  if (file.indexOf(root) !== 0) { res.writeHead(403); return res.end(); }
  if (sandbox && p === '/js/firebase-config.js') {
    res.writeHead(200, { 'Content-Type': types['.js'], 'Cache-Control': 'no-cache' });
    return res.end(SANDBOX_CONFIG);
  }
  fs.readFile(file, function (err, data) {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}).listen(port, function () { console.log('Scorebook on http://localhost:' + port + (sandbox ? '  (SANDBOX: cloud off, data stays in the browser)' : '')); });
