const http = require('http');
const https = require('https');

const roots = {
  google: 'https://dl.google.com/dl/android/maven2/',
  central: 'https://repo.maven.apache.org/maven2/',
};

http.createServer((req, res) => {
  const match = req.url.match(/^\/(google|central)\/(.*)$/);
  if (!match) {
    res.writeHead(404).end();
    return;
  }
  const target = roots[match[1]] + match[2];
  https.get(target, upstream => {
    res.writeHead(upstream.statusCode || 502, upstream.headers);
    upstream.pipe(res);
  }).on('error', error => {
    res.writeHead(502, { 'content-type': 'text/plain' });
    res.end(error.message);
  });
}).listen(4873, '127.0.0.1', () => console.log('Maven proxy ready'));
