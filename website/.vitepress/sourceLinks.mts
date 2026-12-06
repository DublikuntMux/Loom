// Turns a file name written as inline code (`LoomStore.js`, `babel/flow.js`, `LoomBinding.cpp:120`) into a link to
// that file on GitHub, when exactly one file matches it: a bare name in Loom's package, a path anywhere in the
// repository. Names that match none or several stay plain code; write more of the path (`babel/index.js`) to pick one.
import {execSync} from 'node:child_process';
import path from 'node:path';
import type MarkdownIt from 'markdown-it';

const REPO = 'https://github.com/streetwriters/Loom';
// The branch or tag the links point at. Set it to the release a published site documents.
const REF = process.env.LOOM_DOCS_SOURCE_REF ?? 'main';

const FILE = /^((?:[\w.@-]+\/)*[\w.@-]+\.(?:js|mjs|cjs|ts|mts|tsx|jsx|cpp|cc|c|h|hpp|mm|m|kt|java|gradle|kts|rb|sh|json|podspec|cmake))(?::(\d+)(?:-(\d+))?)?$/;

const PACKAGE = 'packages/react-native-loom/';
const APP_FILES = new Set(['loom.js', 'index.js', 'index.ts', 'package.json', 'app.json', 'tsconfig.json', 'jest.config.js', 'react-native.config.js', 'babel.config.js', 'metro.config.js']);

let files: string[] | null = null;
const lookup = new Map<string, string | null>(); // a written name -> its one path, or null when it is not unique

function repoFiles(): string[] {
  if (files === null) {
    const root = path.resolve(__dirname, '../..');
    files = execSync('git ls-files', {cwd: root, encoding: 'utf8', maxBuffer: 64 << 20})
      .split('\n')
      .filter(f => f !== '' && !f.startsWith('website/'));
  }
  return files;
}

function resolve(name: string): string | null {
  let hit = lookup.get(name);
  if (hit === undefined) {
    // A bare name is looked up in Loom's own package only: elsewhere it is usually a file of the reader's app
    // (`manifest.json`, `index.ts`), and `loom.js` is the app's settings file, not Loom's CLI.
    const pool = name.includes('/') ? repoFiles() : repoFiles().filter(f => f.startsWith(PACKAGE) && !APP_FILES.has(name));
    const matches = pool.filter(f => f === name || f.endsWith('/' + name));
    hit = matches.length === 1 ? matches[0] : null;
    lookup.set(name, hit);
  }
  return hit;
}

export function sourceLinks(md: MarkdownIt): void {
  const code = md.renderer.rules.code_inline!;
  md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
    const html = code(tokens, idx, options, env, self);
    // Inside a link already: leave it.
    for (let i = idx - 1; i >= 0; i--) {
      if (tokens[i].type === 'link_close') break;
      if (tokens[i].type === 'link_open') return html;
    }
    const match = FILE.exec(tokens[idx].content);
    const file = match && resolve(match[1]);
    if (!file) {
      return html;
    }
    const lines = match[2] ? `#L${match[2]}${match[3] ? `-L${match[3]}` : ''}` : '';
    return `<a class="source-link" href="${REPO}/blob/${REF}/${file}${lines}" target="_blank" rel="noreferrer">${html}</a>`;
  };
}
