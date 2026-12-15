'use strict';

const fs = process.getBuiltinModule('fs');

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const dirEntries = fs.readdirSync(inputDir);
let inFile = '';
for (let i = 0; i < dirEntries.length; i++) {
  if (dirEntries[i].endsWith('.in')) {
    inFile = dirEntries[i];
    break;
  }
}

const outPath = outputDir + '/' + inFile.slice(0, -3) + '.out';
let rows = JSON.parse(fs.readFileSync(inputDir + '/' + inFile));
const numRows = rows.length;

if (numRows === 0) {
  fs.writeFileSync(outPath, '\n');
  process.exit(0);
}

// Quote only when ',', '"', '\n', or '\r' is present; double internal '"' using split/join
const QUOTE_RE = /[,"\n\r]/;
function quoteStr(s) {
  if (!QUOTE_RE.test(s)) return s;
  if (s.indexOf('"') === -1) return '"' + s + '"';
  return '"' + s.split('"').join('""') + '"';
}

// Fast CSV-quoting for arrays: JSON.stringify never emits raw CR/LF
function quoteArr(arr) {
  const n = arr.length;
  if (n === 0) return '[]';
  if (n === 1) {
    const x = arr[0];
    if (typeof x === 'number') return '[' + x + ']';
    if (typeof x === 'boolean') return x ? '[true]' : '[false]';
    if (x === null) return '[null]';
    const s = JSON.stringify(arr);
    if (s.indexOf('"') !== -1) return '"' + s.split('"').join('""') + '"';
    if (s.indexOf(',') !== -1) return '"' + s + '"';
    return s;
  }
  const s = JSON.stringify(arr);
  return s.indexOf('"') === -1 ? '"' + s + '"' : '"' + s.split('"').join('""') + '"';
}

// SMI-direct prefix trie: leaf keys map directly to integer column IDs;
// nested/polymorphic keys upgrade to { n, i, c } nodes with a child Map.
const rootChildren = new Map();
const colByName = new Map();
const colNames = [];

let cellCap = Math.max(4096, numRows * 8);
let cellCols = new Int32Array(cellCap);
const cellVals = [];
let cellLen = 0;
const rowEnds = new Int32Array(numRows);

function growCols() {
  cellCap <<= 1;
  const next = new Int32Array(cellCap);
  next.set(cellCols);
  cellCols = next;
}

function assignColName(name) {
  let id = colByName.get(name);
  if (id === undefined) {
    id = colNames.length;
    colNames.push(name);
    colByName.set(name, id);
  }
  return id;
}

function assignNode(node) {
  let id = colByName.get(node.n);
  if (id === undefined) {
    id = colNames.length;
    colNames.push(node.n);
    colByName.set(node.n, id);
  }
  node.i = id;
  return id;
}

function walk(obj, children, prefix) {
  for (const key in obj) {
    const val = obj[key];
    const t = typeof val;
    let entry = children.get(key);

    if (t === 'object') {
      if (val === null) {
        if (typeof entry === 'number') continue;
        if (entry === undefined) {
          children.set(key, assignColName(prefix === '' ? key : prefix + '.' + key));
        } else if (entry.i === -1) {
          assignNode(entry);
        }
        continue;
      }
      if (!Array.isArray(val)) {
        if (entry === undefined) {
          entry = { n: prefix === '' ? key : prefix + '.' + key, i: -1, c: new Map() };
          children.set(key, entry);
        } else if (typeof entry === 'number') {
          entry = { n: colNames[entry], i: entry, c: new Map() };
          children.set(key, entry);
        }
        walk(val, entry.c, entry.n);
        continue;
      }
    }

    let id;
    if (typeof entry === 'number') {
      id = entry;
    } else if (entry === undefined) {
      id = assignColName(prefix === '' ? key : prefix + '.' + key);
      children.set(key, id);
    } else {
      id = entry.i !== -1 ? entry.i : assignNode(entry);
    }

    let out;
    if (t === 'string') {
      if (val.length === 0) continue;
      out = quoteStr(val);
    } else if (t === 'number') {
      out = '' + val;
    } else if (t === 'boolean') {
      out = val ? 'true' : 'false';
    } else {
      out = quoteArr(val);
    }

    if (cellLen >= cellCap) growCols();
    cellCols[cellLen++] = id;
    cellVals.push(out);
  }
}

for (let r = 0; r < numRows; r++) {
  walk(rows[r], rootChildren, '');
  rowEnds[r] = cellLen;
}
rows = null;

const numCols = colNames.length;
if (numCols === 0) {
  fs.writeFileSync(outPath, '\n'.repeat(numRows + 1));
  process.exit(0);
}

// Default JS UTF-16 code unit sort on full dotted column names
const sortedNames = colNames.slice().sort();
const oldToNew = new Int32Array(numCols);
for (let s = 0; s < numCols; s++) {
  oldToNew[colByName.get(sortedNames[s])] = s;
}

const quotedHeader = new Array(numCols);
for (let s = 0; s < numCols; s++) {
  quotedHeader[s] = quoteStr(sortedNames[s]);
}

// Keep lines as a PACKED_ELEMENTS array for V8's fast C++ join('\n')
const lines = [quotedHeader.join(',')];

if (numCols === 1) {
  let start = 0;
  for (let r = 0; r < numRows; r++) {
    const end = rowEnds[r];
    lines.push(end === start ? '' : cellVals[start]);
    start = end;
  }
} else {
  const commas = ','.repeat(numCols);
  const emptyRow = commas.slice(0, numCols - 1);
  const denseRow = new Array(numCols).fill('');
  const sparseThreshold = numCols >= 128 ? ((numCols / 12) | 0) : 0;
  let tmpCols = new Int32Array(64);
  const tmpVals = [];

  let start = 0;
  for (let r = 0; r < numRows; r++) {
    const end = rowEnds[r];
    const count = end - start;
    if (count === 0) {
      lines.push(emptyRow);
    } else if (count <= sparseThreshold) {
      if (count === 1) {
        const col = oldToNew[cellCols[start]];
        lines.push(commas.slice(0, col) + cellVals[start] + commas.slice(0, numCols - 1 - col));
      } else {
        if (count > tmpCols.length) tmpCols = new Int32Array(count << 1);
        for (let i = 0; i < count; i++) {
          const col = oldToNew[cellCols[start + i]];
          const val = cellVals[start + i];
          let j = i;
          while (j > 0 && tmpCols[j - 1] > col) {
            tmpCols[j] = tmpCols[j - 1];
            tmpVals[j] = tmpVals[j - 1];
            j--;
          }
          tmpCols[j] = col;
          tmpVals[j] = val;
        }
        let prev = 0;
        let line = '';
        for (let i = 0; i < count; i++) {
          const col = tmpCols[i];
          if (col > prev) line += commas.slice(0, col - prev);
          line += tmpVals[i];
          prev = col;
        }
        if (numCols - 1 > prev) line += commas.slice(0, numCols - 1 - prev);
        lines.push(line);
      }
    } else {
      for (let i = start; i < end; i++) {
        const c = oldToNew[cellCols[i]];
        cellCols[i] = c;
        denseRow[c] = cellVals[i];
      }
      lines.push(denseRow.join(','));
      for (let i = start; i < end; i++) {
        denseRow[cellCols[i]] = '';
      }
    }
    start = end;
  }
}

lines.push('');
fs.writeFileSync(outPath, lines.join('\n'));
