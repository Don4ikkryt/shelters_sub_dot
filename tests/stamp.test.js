// Мітка версії в index.html (tools/stamp.py) мусить відповідати поточним скриптам, стилям і даним:
// інакше браузер, що вже бачив стару мітку, змішає нову сторінку зі старим кешем.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function stamp() {
  const rel = [];
  for (const [dir, re] of [['assets', /\.(js|css)$/], ['data', /\.json$/]]) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) if (re.test(f)) rel.push(dir + '/' + f);
  }
  rel.sort();
  const h = crypto.createHash('sha256');
  for (const r of rel) h.update(Buffer.concat([Buffer.from(r + '\0'), fs.readFileSync(path.join(ROOT, r)), Buffer.from('\0')]));
  return h.digest('hex').slice(0, 10);
}

test('мітка версії в index.html свіжа (інакше: python3 tools/stamp.py)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const v = stamp();
  assert.match(html, new RegExp('<meta name="build" content="' + v + '">'));
  const refs = html.match(/(?:href|src)="assets\/[^"]+"/g);
  assert.equal(refs.length, 3);
  for (const r of refs) assert.ok(r.endsWith('?v=' + v + '"'), r);
});
