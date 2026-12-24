import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, 'styles.css'), 'utf8');
const src = join(here, '../..');
const components = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.tsx'))
  .map((f) => ({ file: f, text: readFileSync(join(src, f), 'utf8') }));

/** The hex colours of the first `:root` block after `from`. */
function colours(from: number): Record<string, string> {
  const start = css.indexOf(':root {', from);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2]]));
}
const light = colours(0);
const dark = colours(css.indexOf('prefers-color-scheme: dark'));

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Text colour → the backgrounds it is written on (WCAG AA: 4.5). */
const TEXT: Record<string, string[]> = {
  text: ['bg', 'surface', 'surface-2', 'brand-soft'],
  muted: ['bg', 'surface', 'surface-2', 'brand-soft'],
  bg: ['text'],
  brand: ['bg', 'surface', 'surface-2', 'brand-soft'],
  'on-brand': ['brand', 'brand-strong'],
  sale: ['surface'],
  danger: ['bg', 'surface', 'surface-2', 'danger-soft'],
  warn: ['bg', 'surface', 'surface-2', 'warn-soft'],
  ok: ['bg', 'surface', 'surface-2', 'ok-soft'],
  mock: ['mock-soft'],
  'photo-text': ['photo-shade'],
  'photo-shade': ['photo-text'],
};

describe('colours', () => {
  for (const [name, set] of Object.entries({ light, dark })) {
    it(`${name}: text can be read on every background it is used on`, () => {
      const bad = Object.entries(TEXT).flatMap(([text, backgrounds]) =>
        backgrounds.map((b) => ({ pair: `${text} on ${b}`, ratio: contrast(set[text], set[b]) })).filter((p) => !(p.ratio >= 4.5)),
      );
      assert.deepEqual(bad, []);
    });
    it(`${name}: the outline of a field and the focus ring can be seen (3:1)`, () => {
      for (const line of ['control-border', 'brand']) for (const b of ['surface', 'bg']) assert.ok(contrast(set[line], set[b]) >= 3, `${line} on ${b}: ${contrast(set[line], set[b]).toFixed(2)}`);
    });
  }
  it('both sets define the same names', () => {
    assert.deepEqual(Object.keys(dark).sort(), Object.keys(light).sort());
    assert.ok(Object.keys(light).length > 15);
  });
  it('no style uses a variable that does not exist', () => {
    const defined = new Set([...css.matchAll(/--([\w-]+)\s*:/g)].map((m) => m[1]));
    assert.ok(components.length > 30);
    const missing = [{ file: 'styles.css', text: css }, ...components].flatMap(({ file, text }) =>
      [...text.matchAll(/var\(--([\w-]+)/g)].filter((m) => !defined.has(m[1])).map((m) => `${file}: ${m[1]}`),
    );
    assert.deepEqual(missing, []);
  });
  it('are written in the stylesheet only, never in a component', () => {
    const found = components.flatMap(({ file, text }) => [...text.matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch)a?\(/gi)].map((m) => `${file}: ${m[0]}`));
    assert.deepEqual(found, []);
  });
});

describe('fonts', () => {
  it('come from the app itself, never from another host', () => {
    const urls = [...css.matchAll(/url\(\s*['"]?([^'")]+)/g)].map((m) => m[1]).filter((u) => !u.startsWith('data:'));
    assert.equal(urls.length, 3);
    for (const u of urls) {
      assert.match(u, /^\/fonts\/.+\.woff2$/);
      readFileSync(join(src, '../public', u));
    }
  });
});
