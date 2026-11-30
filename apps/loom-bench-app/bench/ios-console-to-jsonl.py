#!/usr/bin/env python3
"""Turns the console log of `devicectl device process launch --console ... -BenchSuite <suite>` into the jsonl
(and .profile.jsonl) bench/signals-cost.js reads, for when the XCUITest driver of run.js cannot start.
usage: ios-console-to-jsonl.py <console.log> <out.jsonl> <suite>"""
import re, json, sys
log, out, suite = sys.argv[1:4]
rows, extra = [], []
for l in open(log):
    m = re.search(r'cpu label=sc-(\w+)-(\w+) mainMs=(\d+) jsMs=(\d+) totalMs=(-?\d+)', l)
    if m:
        for k, v in zip(('mainMs', 'jsMs', 'totalMs'), m.groups()[2:]):
            rows.append({'suite': suite, 'valid': True, 'variant': 'loom-js', 'metric': f'cpu.sc-{m[1]}-{m[2]}.{k}', 'value': float(v)})
    m = re.search(r'frames label=sc-(\w+)-(\w+) .*?missed=(\d+)', l)
    if m:
        rows.append({'suite': suite, 'valid': True, 'variant': 'loom-js', 'metric': f'frames.sc-{m[1]}-{m[2]}.missed', 'value': float(m[3])})
    m = re.search(r'\[bench\] sigcost (\{.*\})', l)
    if m:
        extra.append('[bench] sigcost ' + m[1])
open(out, 'w').write('\n'.join(json.dumps(r) for r in rows) + '\n')
open(out + '.profile.jsonl', 'w').write(json.dumps({'variant': 'loom-js', 'lines': extra}) + '\n')
