// Type-checks the TypeScript samples in the docs against Loom's public types (packages/react-native-loom/index.d.ts).
//
//   node website/scripts/check-samples.mjs [page.md ...]
//
// Each ```ts / ```tsx block becomes its own module. Samples are excerpts, so the names a block uses without declaring
// them (`app`, `items`, a component defined on another page) are not errors, and missing imports of React, React Native
// and Loom names are added. What remains is a misuse of an API: a wrong signature, a wrong prop, a wrong type.
// A block marked ```tsx no-check is skipped.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const website = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(website, '..');
const app = path.join(repo, 'apps/loom-bench-app'); // a React Native app with TypeScript, React's types and Loom linked
const ts = createRequire(path.join(app, 'package.json'))('typescript');

// Unresolved names and modules (excerpts), implicit any, unused names: not what this check is for.
const IGNORED = new Set([18046, 2304, 2552, 2307, 2582, 2503, 7005, 7006, 7031, 7034, 6133, 6192, 6196, 2448, 2454, 18004]);

const REACT = ['useState', 'useEffect', 'useLayoutEffect', 'useRef', 'useMemo', 'useCallback', 'useContext', 'createContext', 'memo', 'forwardRef', 'Fragment'];
const RN = ['View', 'Text', 'TextInput', 'Pressable', 'Button', 'Image', 'ScrollView', 'FlatList', 'SectionList', 'StyleSheet', 'Keyboard', 'Switch', 'ActivityIndicator', 'TouchableOpacity'];
const LOOM = fs
  .readFileSync(path.join(repo, 'packages/react-native-loom/index.d.ts'), 'utf8')
  .match(/^export (?:declare )?(?:function|const|class) ([A-Za-z_]+)/gm)
  .map(line => line.split(' ').pop())
  .filter((name, i, all) => all.indexOf(name) === i);
const LOOM_TYPES = ['Signal', 'ReadonlySignal', 'Computed', 'Snapshot'];

function pages(dir) {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? pages(full) : entry.name.endsWith('.md') ? [full] : [];
  });
}

function blocks(file) {
  const out = [];
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const open = /^```(tsx?)(.*)$/.exec(lines[i]);
    if (open === null) {
      continue;
    }
    const start = i + 1;
    while (++i < lines.length && lines[i] !== '```');
    if (!/no-check/.test(open[2])) {
      out.push({file, line: start + 1, lang: open[1], code: lines.slice(start, i).join('\n')});
    }
  }
  return out;
}

/** A bare JSX or object-literal excerpt is wrapped so it parses; `// ...` lines stay comments. */
function wrap(code) {
  code = code.replace(/\s\.\.\.\s*\/>/g, ' {...({} as any)} />'); // `<LoomList onEndReached={...} ... />`
  const body = code.trim();
  if (/^[A-Za-z]+=/.test(body)) {
    return `declare const Some: any;\nexport const __sample = (<Some\n${code}\n/>);`; // one prop: `renderItem={...}`
  }
  if (/^[<{]/.test(body) && !/^\{[^}]*\}\s*from/.test(body)) {
    return `export const __sample = (<>\n${code}\n</>);`;
  }
  return code;
}

function header(code) {
  const imported = new Set([...code.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}/g)].flatMap(m => m[1].split(',').map(s => s.trim().split(/\s+as\s+/).pop())));
  const declared = name => imported.has(name) || new RegExp(`(?:function|const|let|class|type|interface)\\s+${name}\\b`).test(code);
  const pick = names => names.filter(name => !declared(name) && new RegExp(`\\b${name}\\b`).test(code));
  const lines = [];
  const react = pick(REACT);
  const rn = pick(RN);
  const loom = pick(LOOM);
  const types = pick(LOOM_TYPES);
  if (react.length) lines.push(`import {${react.join(', ')}} from 'react';`);
  if (rn.length) lines.push(`import {${rn.join(', ')}} from 'react-native';`);
  if (loom.length) lines.push(`import {${loom.join(', ')}} from 'react-native-loom';`);
  if (types.length) lines.push(`import type {${types.join(', ')}} from 'react-native-loom';`);
  lines.push('export {};');
  return lines;
}

const targets = process.argv.slice(2).length > 0 ? process.argv.slice(2).map(p => path.resolve(p)) : [...pages(path.join(website, 'guide')), ...pages(path.join(website, 'reference')), path.join(website, 'index.md')];
const samples = targets.flatMap(blocks);

// Inside the app, so React, React Native and Loom resolve as they do for app code. Removed when done.
const dir = fs.mkdtempSync(path.join(app, '.doc-samples-'));
const files = samples.map((sample, n) => {
  const head = header(sample.code);
  const name = path.join(dir, `s${n}.${sample.lang === 'tsx' || /</.test(sample.code) ? 'tsx' : 'ts'}`);
  fs.writeFileSync(name, head.join('\n') + '\n' + wrap(sample.code) + '\n');
  return {name, sample, offset: head.length};
});

const program = ts.createProgram(
  [...files.map(f => f.name), path.join(repo, 'packages/react-native-loom/props.d.ts')],
  {
    strict: true,
    noEmit: true,
    jsx: ts.JsxEmit.ReactNative,
    target: ts.ScriptTarget.ESNext,
    lib: ['lib.es2023.d.ts'], // no DOM: its globals (`status`, `name`, `Navigation`) would shadow the names samples leave undeclared
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    types: [],
    // Loom's tree of React Native's types, which accept native values and signals in styles.
    paths: {'react-native': [path.join(app, 'node_modules/.loom/react-native/types_generated/index.d.ts')]},
    pathsBasePath: app,
  },
);

const byName = new Map(files.map(f => [f.name, f]));
let count = 0;
for (const d of ts.getPreEmitDiagnostics(program)) {
  // An item of an undeclared list is `unknown` (or `{}` for an optional neighbour): an excerpt, not a misuse.
  const text = ts.flattenDiagnosticMessageText(d.messageText, '\n');
  if (d.file === undefined || IGNORED.has(d.code) || (d.code === 2339 && /on type '\{\}'/.test(text))) {
    continue;
  }
  const f = byName.get(d.file.fileName);
  if (f === undefined) {
    continue;
  }
  const {line} = d.file.getLineAndCharacterOfPosition(d.start);
  const at = f.sample.line + line - f.offset - (wrap(f.sample.code).split('\n').length - f.sample.code.split('\n').length);
  console.log(`${path.relative(repo, f.sample.file)}:${at}  TS${d.code}  ${ts.flattenDiagnosticMessageText(d.messageText, '\n    ')}`);
  count++;
}
fs.rmSync(dir, {recursive: true, force: true});
console.log(`${samples.length} samples, ${count} errors`);
process.exitCode = count > 0 ? 1 : 0;
