// Fast drop-in for makefun-diff 1.0.0.
//
// Same answer as makefun-diff 1.0.0's diffPatch for every { old, new }:
//   - Lines are cut after every "\n" (the only separator; "\r" is part of a line);
//     a last line with no "\n" is a line too. Two lines are equal only when they
//     are the same code units, their "\n" (or its absence) included.
//   - Edit script: common prefix kept, then common suffix of what is left;
//     between them Myers's greedy search from the first lines, keeping on each
//     diagonal the path reaching furthest into the old text, and when a deletion
//     and an insertion reach the same point the deletion's; never moving past
//     either text's end, pruning no edge diagonal, following every run of equal
//     lines as far as it goes; the first path to reach both ends is the script.
//   - Patch: "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then each
//     hunk "@ os ol ns nl" and one line per covered line ("=" kept, "-" deleted,
//     "+" inserted); each change run lists deletions before insertions, shows up
//     to 3 kept lines before and after, and two runs at most 6 kept lines apart
//     share a hunk. A line ending its text with no newline is written with one
//     and followed by a "%" line. Identical texts are the first line alone.
//
// How this is faster than the reference (which stores every path as a linked
// list of component objects, one allocation per step):
//   - Lines are interned once (a Map from line text to a small integer id, so
//     the snake compares integers, not strings).
//   - Myers keeps its furthest-reaching x per diagonal in typed arrays (no
//     object is allocated in the search loop) and records a snapshot per edit
//     distance d; the edit script is rebuilt by backtracking those snapshots,
//     re-applying the same deletion-wins tie-break, so the script is identical.
//   - The patch is assembled into one array of string pieces and joined once.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/**
 * Tokenize a text into lines and intern them.
 * Returns { parts, ids, n } where parts[i] is the i-th line's text without its
 * trailing "\n" (split on "\n"), ids[i] is an integer id for the i-th line
 * (equal lines share an id, and a line with a trailing "\n" never shares an
 * id with one without), and n is the number of lines.
 * The intern map is shared between the two texts so the same line in both
 * gets the same id.
 */
function tokenize(text, intern) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  // The last part is a line only when it is non-empty (a text ending in "\n"
  // has no line after its final newline). Every other part is a line with "\n".
  const n = parts[last] === '' ? last : parts.length;
  const ids = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const part = parts[i];
    let id = intern.get(part);
    if (id === undefined) {
      id = intern.size;
      intern.set(part, id);
    }
    // A line has a trailing "\n" exactly when it is not the last part.
    ids[i] = (id << 1) | (i < last ? 1 : 0);
  }
  return { parts, ids, n };
}

/**
 * The runs of the edit script of the middle region (oldIds/newIds, lengths
 * oldLen/newLen): [{ kind, count }] in order, kind KEEP/DELETE/INSERT.
 * Myers's greedy search, V snapshots per edit distance, backtracked.
 */
function editRuns(oldIds, newIds, oldLen, newLen) {
  if (oldLen === 0 && newLen === 0) return [];
  // Vs[d] is an Int32Array of length 2d+1; Vs[d][k + d] is the furthest x
  // (old lines consumed) reached on diagonal k after d edits and its snake,
  // or -1 when no path reaches that diagonal.
  const Vs = [];
  // d = 0: the initial snake from (0, 0).
  const v0 = new Int32Array(1);
  let x = 0;
  let y = 0;
  while (x < oldLen && y < newLen && oldIds[x] === newIds[y]) { x++; y++; }
  v0[0] = x;
  Vs.push(v0);
  if (x >= oldLen && y >= newLen) {
    return x > 0 ? [{ kind: KEEP, count: x }] : [];
  }
  const maxEdit = oldLen + newLen;
  for (let d = 1; d <= maxEdit; d++) {
    const v = new Int32Array(2 * d + 1).fill(-1);
    const vPrev = Vs[d - 1];
    for (let k = -d; k <= d; k += 2) {
      // Deletion candidate from diagonal k-1 (index k+d-2 in vPrev), valid
      // only when k > -d; insertion candidate from diagonal k+1 (index k+d
      // in vPrev), valid only when k < d.
      let xr = -1;
      let xa = -1;
      if (k > -d) xr = vPrev[k + d - 2];
      if (k < d) xa = vPrev[k + d];
      const canRemove = xr !== -1 && xr < oldLen;
      const canAdd = xa !== -1 && xa - k <= newLen;
      if (!canRemove && !canAdd) continue;
      // Deletion wins when it reaches at least as far into the old text.
      const byDel = canRemove ? xr + 1 : -2147483648;
      const byIns = canAdd ? xa : -2147483648;
      let xMove;
      if (byDel >= byIns) {
        xMove = xr + 1;
      } else {
        xMove = xa;
      }
      // The snake: follow equal lines on this diagonal as far as they go.
      x = xMove;
      y = x - k;
      while (x < oldLen && y < newLen && oldIds[x] === newIds[y]) { x++; y++; }
      v[k + d] = x;
      if (x >= oldLen && y >= newLen) {
        Vs.push(v);
        return backtrack(Vs, d, k, oldLen, newLen);
      }
    }
    Vs.push(v);
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

/**
 * Rebuild the edit script's runs by backtracking the V snapshots from
 * (d, k). Re-applies the same deletion-wins tie-break, so the runs are the
 * ones the forward search found.
 */
function backtrack(Vs, D, K, oldLen, newLen) {
  // Collect (kind, count) in reverse order (from the end back to the start).
  const revKind = [];
  const revCount = [];
  let d = D;
  let k = K;
  let x = Vs[D][K + D];
  while (d > 0) {
    const vPrev = Vs[d - 1];
    let xr = -1;
    let xa = -1;
    if (k > -d) xr = vPrev[k + d - 2];
    if (k < d) xa = vPrev[k + d];
    const canRemove = xr !== -1 && xr < oldLen;
    const canAdd = xa !== -1 && xa - k <= newLen;
    let isDel;
    if (canRemove && canAdd) {
      isDel = xr + 1 >= xa;
    } else {
      isDel = canRemove;
    }
    const xMove = isDel ? xr + 1 : xa;
    const snakeLen = x - xMove;
    if (snakeLen > 0) {
      revKind.push(KEEP);
      revCount.push(snakeLen);
    }
    revKind.push(isDel ? DELETE : INSERT);
    revCount.push(1);
    if (isDel) {
      k = k - 1;
      x = xr;
    } else {
      k = k + 1;
      x = xa;
    }
    d--;
  }
  const initSnake = Vs[0][0];
  if (initSnake > 0) {
    revKind.push(KEEP);
    revCount.push(initSnake);
  }
  // Reverse into forward order, merging consecutive runs of the same kind.
  const runs = [];
  for (let i = revKind.length - 1; i >= 0; i--) {
    const kind = revKind[i];
    const count = revCount[i];
    const last = runs.length > 0 ? runs[runs.length - 1] : null;
    if (last !== null && last.kind === kind) {
      last.count += count;
    } else {
      runs.push({ kind, count });
    }
  }
  return runs;
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const intern = new Map();
  const a = tokenize(input.old, intern);
  const b = tokenize(input.new, intern);
  const n = a.n;
  const m = b.n;
  const aIds = a.ids;
  const bIds = b.ids;
  const aParts = a.parts;
  const bParts = b.parts;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const midRuns = editRuns(
    aIds.subarray(prefix, n - suffix),
    bIds.subarray(prefix, m - suffix),
    n - prefix - suffix,
    m - prefix - suffix,
  );
  for (let i = 0; i < midRuns.length; i++) runs.push(midRuns[i]);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let ri = 0; ri < runs.length; ri++) {
    const r = runs[ri];
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let ci = 0; ci < changes.length; ci++) {
    const c = changes[ci];
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const aLast = aParts.length - 1;
  const bLast = bParts.length - 1;
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) {
        out.push('=', aParts[at], at < aLast ? '\n' : '\n%\n');
      }
      for (let i = 0; i < c.dels; i++) {
        const idx = c.o + i;
        out.push('-', aParts[idx], idx < aLast ? '\n' : '\n%\n');
      }
      for (let i = 0; i < c.ins; i++) {
        const idx = c.p + i;
        out.push('+', bParts[idx], idx < bLast ? '\n' : '\n%\n');
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      out.push('=', aParts[at], at < aLast ? '\n' : '\n%\n');
    }
  }
  return out.join('');
}
