import assert from 'node:assert/strict';
import { createServer } from 'vite';
const server = await createServer({ server: { port: 5184 } });
try {
  await server.listen();
  const response = await fetch('http://127.0.0.1:5184/src/App.jsx');
  const source = await response.text();
  assert.equal(response.status, 200);
  assert(!source.includes('from "/shared/participants.cjs'));
  const dependency = source.match(/"([^"\n]*\/node_modules\/\.vite\/deps\/participant-tools[^"\n]*)"/);
  assert(dependency, 'Shared helper must be prebundled for development');
  const result = await fetch('http://127.0.0.1:5184' + dependency[1]);
  assert.equal(result.status, 200);
  const helper = await result.text();
  assert(helper.includes('export default') || /export\s*\{[^}]*default/s.test(helper));
  console.log('Passed: development renderer loads the shared helper as a browser module.');
} finally {
  await server.close();
}
