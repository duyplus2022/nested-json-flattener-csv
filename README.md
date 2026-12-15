# Fastest Nested JSON Flattener to Dotted CSV

[![Make.fun Bounty](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![Rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/duyplus2022/nested-json-flattener-csv/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![Reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/duyplus2022/nested-json-flattener-csv/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

Competition: [https://make.fun/competitions/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce](https://make.fun/competitions/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

**Entry Title:** SMI-Direct Prefix Trie & Adaptive Sparse/Dense CSV Flattener (Node.js 22)

A pure Node.js 22 (`node main.ts`), zero-dependency, source-only flattener that converts a nested JSON array of objects from `/input/<id>.in` into a byte-exact, UTF-16 sorted dotted-column CSV at `/output/<id>.out`.

## Architecture & Optimizations

1. **Zero-ESM / Minimal-Amaro Startup (`main.ts` -> `main.cjs`):**
   - `main.ts` is a 1-line CommonJS entry (`require('./main.cjs');`) so Node 22's Amaro TypeScript stripper only parses a single statement while V8 loads `main.cjs` natively without ESM module graph overhead.
   - Uses `process.getBuiltinModule('fs')` directly without importing `node:path`.
   - Passes the raw `Buffer` from `fs.readFileSync(inPath)` directly into V8's C++ `JSON.parse`.

2. **SMI-Direct Prefix Trie (`Map`-backed):**
   - Repeated nested paths are resolved through a `Map`-based prefix trie using V8's already-internalized string keys from `JSON.parse`, completely immune to prototype keys (`__proto__`, `constructor`, `toString`) and numeric-key dictionary degradation.
   - Leaf keys store their integer column ID (`SMI`) directly in the `Map` (avoiding wrapper objects and pointer chases on the hot path), upgrading cleanly to `{ n, i, c }` nodes only when a key holds a nested object or switches shapes across rows.
   - Dotted key collisions across rows (e.g. `{"a.b": 1}` and `{"a": {"b": 2}}`) unify through `colByName` to a single column ID.

3. **Flat Typed Cell Storage & Zero-RegExp Quote Doubling:**
   - Stores non-empty cells in a growable `Int32Array` (`cellCols`) plus a packed `cellVals` array and `Int32Array` `rowEnds` — zero per-row `Map` or `Object` allocations.
   - `null` and `""` register their columns without storing cells, and numbers/booleans skip CSV quoting entirely.
   - String quoting short-circuits via `/[,"\n\r]/` and `indexOf('"')`, using `split('"').join('""')` when internal quotes exist; `quoteArr` fast-paths empty arrays (`[]`), single-number arrays (`[n]`), and multi-element arrays (guaranteed to contain `,`, never raw CR/LF).

4. **Adaptive Sparse/Dense Row Emission & Packed Flat Join:**
   - Column names sort using JS's native `Array.prototype.sort()` (UTF-16 code units) with an `Int32Array` `oldToNew` permutation table.
   - Wide sparse rows (`numCols >= 128 && count <= numCols / 12`) insertion-sort their active cells and slice a precomputed comma buffer (`commas.slice`), while dense rows write into a reused `denseRow` array cleared in `O(count)`.
   - Output lines accumulate in a `PACKED_ELEMENTS` array (`lines`) emitted in one C++ `lines.join('\n')` and single `fs.writeFileSync`.

## Benchmarks (`node:22-slim`, 1 CPU, 1024 MB RAM, 5-round trimmed mean net CPU)

Measured inside Docker `node:22-slim` (`--cpus=1 --memory=1024m --pids-limit=64 --network=none`) via Linux cgroup v2 `cpu.stat` (`usage_usec`) net of a do-nothing `null_entry.ts` control:

### Official Dev Examples (5/5 Byte-for-Byte Exact)

| Case | Reference Net CPU (µs) | Final Net CPU (µs) | Speedup |
|---|---:|---:|---:|
| `ex1-brief` | 22,634 | 4,155 | 5.45x |
| `ex2-edges` | 17,422 | 5,021 | 3.47x |
| `ex3-empty` | 19,804 | 14,697 | 1.35x |
| `ex4-no-columns` | 12,436 | 0 | — |
| `p1-practice` | 119,881 | 72,608 | 1.65x |
| **Total** | **192,177** | **96,481** | **1.99x** |

### Synthetic 10-Archetype Hidden Suite (10/10 Byte-for-Byte Exact)

| Archetype | Reference Net CPU (µs) | Final Net CPU (µs) | Speedup |
|---|---:|---:|---:|
| `h01-log` | 70,774 | 29,275 | 2.42x |
| `h02-wide-sparse` | 68,068 | 30,585 | 2.23x |
| `h03-arrays` | 36,253 | 18,875 | 1.92x |
| `h04-deep-nesting` | 67,841 | 31,639 | 2.14x |
| `h05-key-order` | 103,649 | 82,076 | 1.26x |
| `h06-long-values` | 53,337 | 24,412 | 2.18x |
| `h07-mixed-shapes` | 79,125 | 51,825 | 1.53x |
| `h08-numbers` | 47,236 | 25,055 | 1.89x |
| `h09-api-users` | 64,450 | 51,252 | 1.26x |
| `h10-text` | 59,982 | 23,188 | 2.59x |
| **Total (10 Hidden)** | **650,715** | **368,182** | **1.77x** |

## Usage

```bash
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
```

## License

MIT — see [LICENSE](./LICENSE).
