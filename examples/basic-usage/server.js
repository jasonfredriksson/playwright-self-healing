// Tiny static server for the example app. Clean URLs map to .html files.
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, 'app');

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const name = url.pathname === '/' ? '/login' : url.pathname;
    const filePath = path.join(root, name.endsWith('.html') ? name : name + '.html');
    if (!filePath.startsWith(root) || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(filePath));
  })
  .listen(3000, '127.0.0.1');
