'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const t = require('../plugin/transforms');

const CORE_MODULE = `
      runBlocking {
        withContext(Dispatchers.Main) {
          appContext.uiRuntime.install(runtimePointer)
        }
      }
`;

test('main-thread fix swaps Dispatchers.Main for .immediate and is idempotent', () => {
  const first = t.expoCoreModuleKt(CORE_MODULE);
  assert.equal(first.changed, true);
  assert.match(first.contents, /withContext\(Dispatchers\.Main\.immediate\)/);
  const second = t.expoCoreModuleKt(first.contents);
  assert.equal(second.changed, false);
  assert.equal(second.warning, undefined);
});

test('main-thread fix warns when the Expo source changed shape', () => {
  const result = t.expoCoreModuleKt('class CoreModule');
  assert.equal(result.changed, false);
  assert.match(result.warning, /no longer has/);
});

test('every transform is idempotent on its own output', () => {
  const settings = "plugins {\n  id('x')\n}\nrootProject.name = 'a'\n";
  const once = t.settingsGradle(settings).contents;
  assert.equal(t.settingsGradle(once).changed, false);
  const metro = 'const config = {};\nmodule.exports = config;\n';
  const m1 = t.metroConfig(metro).contents;
  assert.equal(t.metroConfig(m1).changed, false);
});
