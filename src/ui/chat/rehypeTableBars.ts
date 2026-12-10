/**
 * Rehype plugin for assistant tables: a body column whose cells are all numbers (for example "102", "**29**",
 * "70.9%" or "1,250") is marked numeric. Each of its cells gets the class `num` and a `--bar` width relative to
 * the column's largest value, so a ranking reads at a glance. It runs after sanitizing and only adds a class and
 * a percentage it computed itself; it never copies text from the answer into attributes.
 */
type Node = { type: string; tagName?: string; value?: string; children?: Node[]; properties?: Record<string, unknown> };

const NUMBER = /^-?\d[\d,]*(\.\d+)?%?$/;

function textOf(n: Node): string {
  if (n.type === 'text') return n.value ?? '';
  return (n.children ?? []).map(textOf).join('');
}

const childElements = (n: Node, tag: string) => (n.children ?? []).filter((c) => c.type === 'element' && c.tagName === tag);

/** Numeric value of a cell, or null when the cell is not a plain number. */
export function cellNumber(text: string): number | null {
  const t = text.trim();
  if (!NUMBER.test(t)) return null;
  const n = Number(t.replace(/[,%]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function decorateTable(table: Node) {
  const rows = childElements(table, 'tbody').flatMap((b) => childElements(b, 'tr'));
  if (rows.length < 2) return;
  const cells = rows.map((r) => childElements(r, 'td'));
  const width = Math.max(...cells.map((c) => c.length));
  for (let col = 0; col < width; col++) {
    const values = cells.map((r) => (r[col] ? cellNumber(textOf(r[col]!)) : null));
    if (values.some((v) => v === null)) continue;
    const max = Math.max(...(values as number[]).map(Math.abs));
    if (max <= 0) continue;
    cells.forEach((r, i) => {
      const cell = r[col]!;
      const pct = Math.round((Math.abs(values[i]!) / max) * 100);
      cell.properties = { ...(cell.properties ?? {}), className: ['num'], style: `--bar: ${pct}%` };
    });
  }
}

function walk(n: Node) {
  if (n.type === 'element' && n.tagName === 'table') decorateTable(n);
  for (const c of n.children ?? []) walk(c);
}

export default function rehypeTableBars() {
  return (tree: Node) => walk(tree);
}
