'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');

const babel = require('@babel/core');
const plugin = require('../babel-plugin-loom-signals');

function transform(code) {
  return babel.transformSync(code, {
    configFile: false,
    babelrc: false,
    filename: 'fixture.js',
    parserOpts: {plugins: ['jsx'], sourceType: 'module'},
    plugins: [plugin],
  }).code;
}

test('leaves a file without the directive untouched', () => {
  const code = transform(`
import {useState} from 'react';
export function Counter() {
  const [count, setCount] = useState(0);
  return <View opacity={count}><Text>{count}</Text></View>;
}`);
  assert.match(code, /useState\(0\)/);
  assert.doesNotMatch(code, /useLoomState/);
});

test('rewrites useState and leaves direct JSX value positions as signals', () => {
  const code = transform(`
"use loom";
import {useState} from 'react';
export function Counter() {
  const [count, setCount] = useState(0);
  return <View opacity={count} style={{opacity: count}}><Text>{count}</Text></View>;
}`);
  assert.match(code, /useLoomState\(0\)/);
  assert.match(code, /opacity=\{count\}/);
  assert.match(code, /opacity: count/);
  assert.match(code, /<Text>\{count\}<\/Text>/);
  assert.match(code, /from "react-native\/Libraries\/Loom"/);
});

test('body reads go through one hoisted useLoomValue', () => {
  const code = transform(`
"use loom";
import {useState} from 'react';
export function Label() {
  const [count, setCount] = useState(0);
  const label = 'n=' + count;
  return <Text>{label}</Text>;
}`);
  assert.match(code, /const count\$ = useLoomValue\(count\)/);
  assert.match(code, /'n=' \+ count\$/);
  assert.match(code, /useLoomState, useLoomValue|useLoomValue, useLoomState/);
  // The hoisted read is unconditional and sits at the top of the component.
  assert.ok(code.indexOf('useLoomValue(count)') < code.indexOf("'n='"));
});

test('one useLoomValue per variable, however many body reads', () => {
  const code = transform(`
"use loom";
import {useState} from 'react';
export function Many() {
  const [count, setCount] = useState(0);
  const a = count + 1;
  const b = count * 2;
  return <View label={a > b ? a : b} />;
}`);
  assert.equal(code.match(/useLoomValue\(count\)/g).length, 1);
});

test('handlers read with .peek()', () => {
  const code = transform(`
"use loom";
import {useState} from 'react';
export function Button() {
  const [count, setCount] = useState(0);
  return <Pressable onPress={() => setCount(count + 1)} />;
}`);
  assert.match(code, /count\.peek\(\) \+ 1/);
  assert.match(code, /setCount\(/);
});

test('hook dependency arrays read the hoisted value', () => {
  const code = transform(`
"use loom";
import {useState, useEffect} from 'react';
export function Effect() {
  const [count, setCount] = useState(0);
  useEffect(() => {}, [count]);
  return null;
}`);
  assert.match(code, /\[count\$\]/);
  assert.match(code, /const count\$ = useLoomValue\(count\)/);
});

test('a shorthand object property expands and reads .value', () => {
  const code = transform(`
"use loom";
import {useState} from 'react';
export function Options() {
  const [count, setCount] = useState(0);
  const options = {count};
  return <Text>{options}</Text>;
}`);
  assert.match(code, /\{count: count\$\}/);
});

test('derived JSX expressions read the hoisted value', () => {
  const code = transform(`
"use loom";
import {useState} from 'react';
export function Doubled() {
  const [count, setCount] = useState(0);
  return <Text>{count * 2}</Text>;
}`);
  assert.match(code, /count\$ \* 2/);
  assert.match(code, /const count\$ = useLoomValue\(count\)/);
});

test('an unclassifiable read keeps useState for that variable', () => {
  const code = transform(`
"use loom";
import {useState} from 'react';
export function Spread() {
  const [count, setCount] = useState(0);
  return <View {...count} />;
}`);
  assert.match(code, /useState\(0\)/);
  assert.doesNotMatch(code, /useLoomState/);
  assert.doesNotMatch(code, /Libraries\/Loom/);
});

test('trims useState from its import when nothing references it any more', () => {
  const code = transform(`
"use loom";
import {useState} from 'react';
export function Counter() {
  const [count, setCount] = useState(0);
  return <Text>{count}</Text>;
}`);
  assert.match(code, /useLoomState\(0\)/);
  assert.doesNotMatch(code, /import \{ useState \}/);
  assert.doesNotMatch(code, /\buseState\(0\)/);
});

test('adds useLoomValue to an existing Loom import', () => {
  const code = transform(`
"use loom";
import {useState} from 'react';
import {useLoomState} from 'react-native/Libraries/Loom';
export function Counter() {
  const [count, setCount] = useState(0);
  const doubled = count * 2;
  return <Text>{doubled}</Text>;
}`);
  assert.equal(code.match(/Libraries\/Loom/g).length, 1);
  assert.match(code, /useLoomState, useLoomValue|useLoomValue, useLoomState/);
});

test('reuses an existing useLoomState import', () => {
  const code = transform(`
"use loom";
import {useState} from 'react';
import {useLoomState} from 'react-native/Libraries/Loom';
export function Counter() {
  const [count, setCount] = useState(0);
  return <Text>{count}</Text>;
}`);
  assert.match(code, /useLoomState\(0\)/);
  assert.equal(code.match(/Libraries\/Loom/g).length, 1);
});
