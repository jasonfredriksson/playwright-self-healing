const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, 'app');

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const file = url.pathname === '/' ? '/login.html' : url.pathname;
  const filePath = path.join(root, file);
  if (!filePath.startsWith(root) || !fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const type = filePath.endsWith('.html') ? 'text/html' : 'text/plain';
  res.writeHead(200, { 'Content-Type': type });
  res.end(fs.readFileSync(filePath));
});

server.listen(4173, '127.0.0.1');
