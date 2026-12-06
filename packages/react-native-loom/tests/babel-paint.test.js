'use strict';

const test = require('node:test');
const assert = require('node:assert');
const babel = require('@babel/core');
const path = require('node:path');

function compile(source, options) {
  return babel.transformSync(source, {
    filename: '/app/src/Screen.js',
    babelrc: false,
    configFile: false,
    envName: 'development',
    plugins: [[path.join(__dirname, '../babel'), {listBind: false, ...(options || {})}], ['@babel/plugin-transform-react-jsx', {runtime: 'automatic'}]],
  }).code;
}

const HEAD = "import {View} from 'react-native';\nimport {paint, roundRect, useTouchSource, circle} from 'react-native-loom';\n";

test('a paint that reads nothing from the component is built once, on first use', () => {
  const out = compile(HEAD + "export const Card = () => <View paint={paint(({w, h}) => [roundRect({w, h, fill: '#fff'})])} />;");
  assert.match(out, /let _paint;/);
  assert.match(out, /_paint \|\| \(_paint = paint\(/);
  assert.equal(out.match(/paint\(\(/g).length, 1);
});

test('module constants, imports and the build function locals do not stop it', () => {
  const out = compile(HEAD + "const RADIUS = 12;\nexport function Card() { return <View paint={paint(({w, h}) => { const r = RADIUS * 2; return [roundRect({w, h, radius: r, fill: '#fff'})]; })} />; }");
  assert.match(out, /_paint \|\| \(_paint = paint\(/);
});

test('a paint that reads a prop, a hook result or a local stays in the component', () => {
  const prop = compile(HEAD + "export const A = ({color}) => <View paint={paint(({w, h}) => [roundRect({w, h, fill: color})])} />;");
  assert.doesNotMatch(prop, /let _paint/);
  const hook = compile(HEAD + "export function B() { const touch = useTouchSource(); return <View paint={paint(() => [circle({x: touch.x, y: 1, radius: 3, fill: '#fff'})])} />; }");
  assert.doesNotMatch(hook, /let _paint/);
  const local = compile(HEAD + "export function C() { const size = 4; return <View paint={paint(() => [circle({radius: size, fill: '#fff'})])} />; }");
  assert.doesNotMatch(local, /let _paint/);
});

test('a mutable module variable, this and random values keep the call where it is', () => {
  const mutable = compile(HEAD + "let r = 3;\nexport function A() { return <View paint={paint(() => [circle({radius: r, fill: '#fff'})])} />; }\nr = 5;");
  assert.doesNotMatch(mutable, /let _paint/);
  const random = compile(HEAD + "export function B() { return <View paint={paint(() => [circle({radius: Math.random() * 9, fill: '#fff'})])} />; }");
  assert.doesNotMatch(random, /let _paint/);
});

test('a paint at module level is left as it is, and each call gets its own slot', () => {
  const top = compile(HEAD + "const card = paint(() => [circle({radius: 3, fill: '#fff'})]);\nexport const A = () => <View paint={card} />;");
  assert.doesNotMatch(top, /let _paint/);
  const two = compile(HEAD + "export const A = () => <View paint={paint(() => [circle({radius: 3, fill: '#fff'})])} />;\nexport const B = () => <View paint={paint(() => [circle({radius: 4, fill: '#fff'})])} />;");
  assert.match(two, /let _paint;/);
  assert.match(two, /let _paint2;/);
});

test('the feature can be switched off', () => {
  const out = compile(HEAD + "export const Card = () => <View paint={paint(() => [circle({radius: 3, fill: '#fff'})])} />;", {paint: false});
  assert.doesNotMatch(out, /let _paint/);
});
