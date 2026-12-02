# Security audit (Dependabot alerts)

Branch `fix/dependabot-alerts`, based on main ee08a0b (1.0.4). Source: `gh api repos/Digital-Defiance/reed-solomon-erasure.wasm/dependabot/alerts` (open alerts only).

## Summary

| | Before | After |
|---|---|---|
| Open GitHub alerts (this inventory) | 76 (critical 9, high 33, medium 33, low 1) | 4 Rust alerts remain (crossbeam-deque critical, crossbeam-utils high, crossbeam-queue medium, memoffset medium); all other 72 fixed |
| `yarn npm audit --all --recursive` | many (eslint 8 / vitest 3 / jsdom trees) | No audit suggestions |
| `cargo audit` | not installed, skipped | not installed, skipped |

GitHub reported 77 alerts; the API listed 76 open at inventory time. Alert counts on GitHub update after the branch is merged to main.

## Changes

- Deleted `package-lock.json` (yarn.lock is authoritative; CI and scripts use yarn, nothing uses `npm ci`, and the file was already in .gitignore).
- Dev dependencies: vitest 1 -> 4.1, jsdom 24 -> 31, eslint 8 -> 10 (flat config `eslint.config.mjs` replaces `.eslintrc.json`), `@typescript-eslint/*` 7 -> `typescript-eslint` 8, plus `@eslint/js` and `globals`. TypeScript stays on 5.9.3 so dist output is unchanged.
- Transitive packages refreshed with `yarn up -R` (brace-expansion, ajv, cross-spawn, flatted, glob, ip-address, js-yaml, minimatch, picomatch, node-gyp, etc.).
- `resolutions`: `tar@^8.0.4` (node-gyp 13 asks for ^7.5.7, but the only fixed tar is 8.x; node-gyp is reachable only through the optional macOS `fsevents` and never runs here).
- Rust: `cargo update -p smallvec` 0.6.10 -> 0.6.14 (Cargo.lock only). smallvec is used by the reed-solomon-erasure fork and is linked into the shipped `.wasm`.
- `vitest.config.ts`: `testTimeout` 600 s when `RSE_STRESS=1`. Vitest 4 enforces the 5 s default on long synchronous loops, which failed the 20,000-case fuzz test. No test was changed or skipped.
- `lint` script no longer passes `--ext` (removed in flat config). `src/index.ts` is untouched; its stale `no-var-requires` disable comment is tolerated in the ESLint config so dist stays byte-identical.

## Shipped bytes

- `.wasm` sha256 changed: 55d1d4b6452ebb42d7b0ce21373c1fd63f9af2d123687b5dae2f359fbffc9787 -> aa3695b2e49fbae3c70356569ab24ad7752d48985d5fa4eeae22f84664bdf6b6 (102691 -> 102060 bytes). Cause: smallvec 0.6.14. Confirmed by rebuilding with the original Cargo.lock on the same toolchain, which reproduces the old sha.
- All other dist/ and browser/ files are byte-identical to the 1.0.4 baseline; `npm pack --dry-run` lists the same 19 files.
- Version bumped to 1.0.5 (CHANGELOG updated). Release candidate: not tagged, pushed or published.

## Accepted risk / dismiss on GitHub

The fork `subspace/reed-solomon-erasure@remove-rayon` still declares `rayon` in its manifest but its source never uses it, so crossbeam-* and memoffset are compiled as unused dependencies. They are not present in the `.wasm` (no crossbeam/rayon/memoffset strings in the binary). Their fixes are different semver lines (crossbeam-deque 0.7.4, crossbeam-utils 0.8.7, crossbeam-queue 0.2.3, memoffset 0.6.2) that rayon 1.1.0 cannot resolve, and the fork is outside this repo. Recommended dismissal reason: "vulnerable code is not used".

| Alert | Package | Severity | Fixed in |
|---|---|---|---|
| #9 | memoffset | medium | 0.6.2 |
| #5 | crossbeam-queue | medium | 0.2.3 |
| #4 | crossbeam-utils | high | 0.8.7 |
| #1 | crossbeam-deque | critical | 0.7.4 |

## Inventory (before)

Scope is Dependabot's dependency scope. Every npm alert is dev-only in practice: nothing in `dependencies` is published (package.json has only devDependencies); alerts marked runtime come from transitive trees (node-gyp via fsevents, glob, etc.) of dev tools. Only the Rust alerts concern shipped code.

| # | Ecosystem | Package | Manifest | GitHub scope | Severity | Fixed version | Vulnerable range | Result |
|---|---|---|---|---|---|---|---|---|
| 125 | npm | minimatch | yarn.lock | runtime (dev-only) | medium | 11.0.8 | >= 7.4.0, <= 11.0.7 | fixed |
| 124 | npm | cross-spawn | yarn.lock | development (dev-only) | critical | 7.1.0 | >= 7.0.0, < 7.1.0 | fixed |
| 123 | npm | glob | yarn.lock | runtime (dev-only) | medium | 13.0.7 | >= 9.0.0, < 13.0.7 | fixed |
| 122 | npm | minimatch | yarn.lock | runtime (dev-only) | medium | 11.0.1 | >= 7.0.0, < 11.0.1 | fixed |
| 121 | npm | vite | yarn.lock | development (dev-only) | low | 6.4.4 | <= 6.4.3 | fixed |
| 120 | npm | vite | yarn.lock | development (dev-only) | medium | 6.4.4 | <= 6.4.3 | fixed |
| 119 | npm | vite | yarn.lock | development (dev-only) | high | 6.4.4 | <= 6.4.3 | fixed |
| 118 | npm | tinypool | yarn.lock | development (dev-only) | critical | 2.1.1 | <= 2.1.0 | fixed |
| 117 | npm | tinypool | yarn.lock | development (dev-only) | critical | 2.1.2 | < 2.1.2 | fixed |
| 116 | npm | ip-address | yarn.lock | runtime (dev-only) | medium | 10.7.1 | <= 10.7.0 | fixed |
| 115 | npm | brace-expansion | yarn.lock | development (dev-only) | medium | 2.1.7 | >= 2.0.0, < 2.1.7 | fixed |
| 110 | npm | postcss | yarn.lock | development (dev-only) | medium | 8.5.10 | < 8.5.10 | fixed |
| 108 | npm | terser | package-lock.json | development (dev-only) | medium | 4.8.2 | < 4.8.2 | file deleted |
| 104 | npm | vite | yarn.lock | development (dev-only) | medium | 6.4.4 | <= 6.4.3 | fixed |
| 102 | npm | ip-address | yarn.lock | runtime (dev-only) | medium | 10.7.4 | <= 10.7.3 | fixed |
| 99 | npm | source-map-js | yarn.lock | development (dev-only) | high | 1.2.2 | >= 1.0.0, < 1.2.2 | fixed |
| 98 | npm | brace-expansion | yarn.lock | development (dev-only) | medium | 1.1.21 | < 1.1.21 | fixed |
| 97 | npm | brace-expansion | package-lock.json | development (dev-only) | medium | 1.1.21 | < 1.1.21 | file deleted |
| 96 | npm | ip-address | yarn.lock | runtime (dev-only) | medium | 10.7.1 | <= 10.7.0 | fixed |
| 95 | npm | ip-address | yarn.lock | runtime (dev-only) | medium | 10.5.1 | <= 10.5.0 | fixed |
| 94 | npm | js-yaml | yarn.lock | development (dev-only) | high | 4.3.2 | >= 4.0.0, < 4.3.2 | fixed |
| 93 | npm | js-yaml | package-lock.json | development (dev-only) | high | 3.15.2 | >= 3.0.0, < 3.15.2 | file deleted |
| 92 | npm | nanoid | yarn.lock | development (dev-only) | high | 3.3.12 | < 3.3.12 | fixed |
| 88 | npm | brace-expansion | yarn.lock | development (dev-only) | high | 2.1.2 | >= 2.0.0, < 2.1.2 | fixed |
| 86 | npm | postcss | yarn.lock | development (dev-only) | medium | 8.5.23 | <= 8.5.22 | fixed |
| 83 | npm | js-yaml | yarn.lock | development (dev-only) | high | 4.3.1 | >= 4.0.0, < 4.3.1 | fixed |
| 82 | npm | js-yaml | package-lock.json | development (dev-only) | high | 3.15.1 | >= 3.0.0, < 3.15.1 | file deleted |
| 79 | npm | ip-address | yarn.lock | runtime (dev-only) | high | 10.3.1 | <= 10.3.0 | fixed |
| 77 | npm | postcss | yarn.lock | development (dev-only) | high | 8.5.18 | <= 8.5.17 | fixed |
| 76 | npm | postcss | yarn.lock | development (dev-only) | high | 8.5.12 | <= 8.5.11 | fixed |
| 73 | npm | tar | yarn.lock | runtime (dev-only) | high | 7.5.21 | <= 7.5.20 | fixed |
| 72 | npm | brace-expansion | yarn.lock | development (dev-only) | high | 1.1.16 | < 1.1.16 | fixed |
| 71 | npm | brace-expansion | package-lock.json | development (dev-only) | high | 1.1.16 | < 1.1.16 | file deleted |
| 70 | npm | js-yaml | yarn.lock | development (dev-only) | high | 4.3.0 | >= 4.0.0, < 4.3.0 | fixed |
| 69 | npm | js-yaml | package-lock.json | development (dev-only) | high | 3.15.0 | >= 3.0.0, < 3.15.0 | file deleted |
| 68 | npm | tar | yarn.lock | runtime (dev-only) | critical | 7.5.19 | <= 7.5.18 | fixed |
| 67 | npm | tar | yarn.lock | runtime (dev-only) | medium | 7.5.18 | <= 7.5.17 | fixed |
| 66 | npm | tar | yarn.lock | runtime (dev-only) | medium | 7.5.17 | <= 7.5.16 | fixed |
| 65 | npm | tar | yarn.lock | runtime (dev-only) | high | 7.5.18 | <= 7.5.17 | fixed |
| 64 | npm | js-yaml | yarn.lock | development (dev-only) | medium | 4.2.0 | >= 4.0.0, <= 4.1.1 | fixed |
| 63 | npm | js-yaml | package-lock.json | development (dev-only) | medium | 3.15.0 | < 3.15.0 | file deleted |
| 62 | npm | vite | yarn.lock | development (dev-only) | medium | 6.4.3 | <= 6.4.2 | fixed |
| 61 | npm | vite | yarn.lock | development (dev-only) | medium | 6.4.3 | <= 6.4.2 | fixed |
| 58 | npm | ws | yarn.lock | development (dev-only) | high | 8.21.0 | >= 8.0.0, < 8.21.0 | fixed |
| 57 | npm | tar | yarn.lock | runtime (dev-only) | medium | 7.5.16 | <= 7.5.15 | fixed |
| 56 | npm | form-data | yarn.lock | development (dev-only) | high | 4.0.6 | >= 4.0.0, < 4.0.6 | fixed |
| 54 | npm | vitest | yarn.lock | development (dev-only) | critical | 3.2.6 | < 3.2.6 | fixed |
| 49 | npm | ip-address | yarn.lock | runtime (dev-only) | medium | 10.1.1 | <= 10.1.0 | fixed |
| 48 | npm | vite | yarn.lock | development (dev-only) | medium | 6.4.2 | <= 6.4.1 | fixed |
| 47 | npm | picomatch | yarn.lock | development (dev-only) | medium | 2.3.2 | < 2.3.2 | fixed |
| 44 | npm | picomatch | yarn.lock | runtime (dev-only) | high | 4.0.4 | >= 4.0.0, < 4.0.4 | fixed |
| 43 | npm | picomatch | yarn.lock | runtime (dev-only) | medium | 4.0.4 | >= 4.0.0, < 4.0.4 | fixed |
| 42 | npm | flatted | yarn.lock | development (dev-only) | high | 3.4.2 | <= 3.4.1 | fixed |
| 40 | npm | tar | yarn.lock | runtime (dev-only) | high | 7.5.11 | <= 7.5.10 | fixed |
| 39 | npm | tar | yarn.lock | runtime (dev-only) | high | 7.5.10 | <= 7.5.9 | fixed |
| 37 | npm | minimatch | package-lock.json | development (dev-only) | high | 3.1.3 | < 3.1.3 | file deleted |
| 35 | npm | minimatch | yarn.lock | development (dev-only) | high | 3.1.3 | < 3.1.3 | fixed |
| 34 | npm | minimatch | yarn.lock | development (dev-only) | high | 9.0.7 | >= 9.0.0, < 9.0.7 | fixed |
| 32 | npm | rollup | yarn.lock | development (dev-only) | high | 4.59.0 | >= 4.0.0, < 4.59.0 | fixed |
| 30 | npm | minimatch | yarn.lock | runtime (dev-only) | high | 10.2.3 | >= 10.0.0, < 10.2.3 | fixed |
| 29 | npm | minimatch | yarn.lock | runtime (dev-only) | high | 10.2.3 | >= 10.0.0, < 10.2.3 | fixed |
| 26 | npm | minimatch | yarn.lock | runtime (dev-only) | high | 10.2.1 | >= 10.0.0, < 10.2.1 | fixed |
| 21 | npm | tar | yarn.lock | runtime (dev-only) | high | 7.5.8 | < 7.5.8 | fixed |
| 20 | npm | esbuild | yarn.lock | development (dev-only) | medium | 0.25.0 | <= 0.24.2 | fixed |
| 17 | npm | js-yaml | package-lock.json | development (dev-only) | medium | 3.14.2 | < 3.14.2 | file deleted |
| 15 | npm | minimist | package-lock.json | development (dev-only) | critical | 0.2.4 | < 0.2.4 | file deleted |
| 14 | npm | minimist | package-lock.json | development (dev-only) | critical | 1.2.6 | >= 1.0.0, < 1.2.6 | file deleted |
| 11 | npm | minimist | package-lock.json | development (dev-only) | medium | 1.2.3 | >= 1.0.0, < 1.2.3 | file deleted |
| 10 | npm | minimist | package-lock.json | development (dev-only) | medium | 0.2.1 | < 0.2.1 | file deleted |
| 9 | rust | memoffset | Cargo.lock | runtime (not linked) | medium | 0.6.2 | < 0.6.2 | accepted risk (dismiss) |
| 6 | rust | smallvec | Cargo.lock | runtime (shipped) | critical | 0.6.14 | >= 0.6.3, < 0.6.14 | fixed |
| 5 | rust | crossbeam-queue | Cargo.lock | runtime (not linked) | medium | 0.2.3 | < 0.2.3 | accepted risk (dismiss) |
| 4 | rust | crossbeam-utils | Cargo.lock | runtime (not linked) | high | 0.8.7 | < 0.8.7 | accepted risk (dismiss) |
| 3 | rust | smallvec | Cargo.lock | runtime (shipped) | high | 0.6.13 | < 0.6.13 | fixed |
| 2 | rust | smallvec | Cargo.lock | runtime (shipped) | medium | 0.6.13 | < 0.6.13 | fixed |
| 1 | rust | crossbeam-deque | Cargo.lock | runtime (not linked) | critical | 0.7.4 | < 0.7.4 | accepted risk (dismiss) |
