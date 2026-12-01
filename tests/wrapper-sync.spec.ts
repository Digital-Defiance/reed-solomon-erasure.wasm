import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

/**
 * src/index.ts and src/browser.ts carry copies of the same wasm-glue and call logic (the browser
 * entry must not import Node modules, and the two are compiled separately). Nothing but this test
 * keeps the copies in sync, so it compares their source text.
 */
const read = (name: string) => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');

/** Returns the text from `start` up to the line that closes it at the same indentation. */
function block(source: string, start: RegExp, indent: string): string {
  const match = start.exec(source);
  expect(match, `${start} not found`).not.toBeNull();
  const from = (match as RegExpExecArray).index;
  const close = source.indexOf(`\n${indent}}\n`, from);
  expect(close).toBeGreaterThan(from);
  return source.slice(from, close + indent.length + 3);
}

describe('src/index.ts and src/browser.ts stay in sync', () => {
  const node = read('index.ts');
  const browser = read('browser.ts');
  const shared: Array<[string, RegExp, string]> = [
    ['IWasm', /interface IWasm \{/, ''],
    ['throwIfInvalidConfiguration', /function throwIfInvalidConfiguration/, ''],
    ['createWasmImports', /function createWasmImports/, ''],
    ['encode', /public encode\(/, '    '],
    ['reconstruct', /public reconstruct\(/, '    '],
    ['getUint8Memory', /private getUint8Memory\(/, '    '],
  ];
  it.each(shared)('%s is identical in both wrappers', (_name, start, indent) => {
    expect(block(browser, start, indent)).toBe(block(node, start, indent));
  });
});
