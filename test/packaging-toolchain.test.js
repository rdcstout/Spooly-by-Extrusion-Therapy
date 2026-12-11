const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const builder = path.dirname(require.resolve('app-builder-lib', {
  paths: [path.dirname(require.resolve('electron-builder'))],
}));
const asarPath = require.resolve('@electron/asar', { paths: [builder] });

test('packaging retains the configured installer targets', () => {
  const config = require('../package.json').build;
  assert.deepEqual(config.win.target, ['nsis']);
  assert.equal(config.mac.target, 'dmg');
  assert.throws(() => require.resolve('electron-builder-squirrel-windows', { paths: [builder] }),
    { code: 'MODULE_NOT_FOUND' });
});

test('packaging archive APIs preserve files, executable flags and unpacked resources', async (t) => {
  const asar = await import(pathToFileURL(asarPath).href);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spooly-archive-test-'));
  t.after(() => { asar.uncacheAll(); fs.rmSync(root, { recursive: true, force: true }); });
  const source = path.join(root, 'source');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'main.js'), 'module.exports = 42;\n');
  fs.writeFileSync(path.join(source, '.asset'), 'hidden asset');
  fs.writeFileSync(path.join(source, 'helper.node'), 'native fixture');
  fs.writeFileSync(path.join(source, 'launch'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const archive = path.join(root, 'app.asar');
  await asar.createPackageWithOptions(source, archive, { unpack: '*.node' });
  assert.equal(asar.extractFile(archive, 'main.js').toString(), 'module.exports = 42;\n');
  assert.equal(asar.extractFile(archive, '.asset').toString(), 'hidden asset');
  assert.equal(asar.statFile(archive, 'helper.node', false).unpacked, true);
  assert.equal(fs.readFileSync(`${archive}.unpacked/helper.node`, 'utf8'), 'native fixture');
  if (process.platform !== 'win32') assert.equal(asar.statFile(archive, 'launch', false).executable, true);
  const output = path.join(root, 'extracted');
  asar.extractAll(archive, output);
  assert.equal(fs.readFileSync(path.join(output, 'main.js'), 'utf8'), 'module.exports = 42;\n');

  // Electron Builder uses the stream API rather than the directory crawler.
  const streamed = path.join(root, 'streamed.asar');
  const filename = path.join(source, 'main.js');
  await asar.createPackageFromStreams(streamed, [{ type: 'file', path: 'main.js',
    stat: fs.statSync(filename), unpacked: false,
    streamGenerator: () => fs.createReadStream(filename) }]);
  assert.equal(asar.extractFile(streamed, 'main.js').toString(), 'module.exports = 42;\n');
  assert.equal(asar.statFile(streamed, 'main.js', false).size, fs.statSync(filename).size);
});
