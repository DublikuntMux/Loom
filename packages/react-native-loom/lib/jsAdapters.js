'use strict';

const fs = require('fs');
const path = require('path');

const manifest = require('../adapters/js.json');

/** The installed package as seen from `fromDir`: `{version, dir}`, or null. */
function installedPackage(packageName, fromDir) {
  let dir = fromDir;
  for (;;) {
    const candidate = path.join(dir, 'node_modules', packageName, 'package.json');
    if (fs.existsSync(candidate)) {
      try {
        const real = fs.realpathSync(candidate);
        return {version: JSON.parse(fs.readFileSync(real, 'utf8')).version, dir: path.dirname(real)};
      } catch {
        return null;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
}

/**
 * The adapters whose library is installed in a major version they list, with every file they import present: `{package,
 * file, tested}` with the adapter's absolute path. The files check is what notices a release that moved them; the
 * adapter itself checks the shape of what it imports before it does anything (adapters/*).
 */
function supportedJsAdapters(fromDir) {
  const found = [];
  for (const entry of manifest.adapters) {
    const installed = installedPackage(entry.package, fromDir);
    if (installed === null) {
      continue;
    }
    const major = String(installed.version).split('.')[0];
    if (!entry.versions.includes(major) || !entry.files.every(file => fs.existsSync(path.join(installed.dir, file)))) {
      continue;
    }
    found.push({package: entry.package, file: path.join(__dirname, '..', 'adapters', entry.entry), version: installed.version});
  }
  return found;
}

module.exports = {supportedJsAdapters, installedPackage};
