# @digitaldefiance/reed-solomon-erasure.wasm

Reed-Solomon erasure coding compiled to WebAssembly. Works in both **browser** and **Node.js** environments.

This is a fork of [@subspace/reed-solomon-erasure.wasm](https://github.com/subspace/reed-solomon-erasure.wasm) with fixes for browser compatibility.

## Features

- ✅ Browser compatible (no `fs` dependency at module load)
- ✅ Node.js compatible
- ✅ TypeScript support with full type definitions
- ✅ ESM and CommonJS builds
- ✅ Async and sync instantiation methods

## Installation

```bash
npm install @digitaldefiance/reed-solomon-erasure.wasm
```

## Usage

### Browser

Bundlers like Vite, Webpack, and Rollup will automatically resolve to the browser build (no `fs` dependency) via the `"browser"` condition in `package.json` exports.

```typescript
import { ReedSolomonErasure } from '@digitaldefiance/reed-solomon-erasure.wasm';

// Singleton pattern (recommended) - auto-loads WASM via fetch
const rs = await ReedSolomonErasure.getInstance();

// Or specify a custom WASM URL
const rs = await ReedSolomonErasure.getInstance('/assets/reed_solomon_erasure_bg.wasm');

// Or load from a fetch Response
const rs = await ReedSolomonErasure.fromResponse(
  fetch('/path/to/reed_solomon_erasure_bg.wasm')
);

// Or load from a URL directly
const rs = await ReedSolomonErasure.fromUrl('/path/to/reed_solomon_erasure_bg.wasm');

// Or load from a base64-encoded string
const rs = ReedSolomonErasure.fromBase64(wasmBase64String);
```

You can also import the browser build explicitly:

```typescript
import { ReedSolomonErasure } from '@digitaldefiance/reed-solomon-erasure.wasm/browser';
```

### Node.js

```typescript
import { ReedSolomonErasure } from '@digitaldefiance/reed-solomon-erasure.wasm';

// Singleton pattern (recommended)
const rs = await ReedSolomonErasure.getInstance();

// Or async loading from current directory
const rs = await ReedSolomonErasure.fromCurrentDirectory();

// Or sync loading (Node.js only)
const rs = ReedSolomonErasure.fromCurrentDirectorySync();

// Or load from bytes
import { readFileSync } from 'fs';
const wasmBytes = readFileSync('./reed_solomon_erasure_bg.wasm');
const rs = ReedSolomonErasure.fromBytes(wasmBytes);
```

### Encoding (Creating Parity Shards)

```typescript
const dataShards = 4;
const parityShards = 2;
const shardSize = 1024; // bytes per shard
const totalShards = dataShards + parityShards;

// Create buffer for all shards (data + parity)
const shards = new Uint8Array(shardSize * totalShards);

// Fill data shards (first 4 shards) with your data
// shards[0..shardSize] = data shard 0
// shards[shardSize..shardSize*2] = data shard 1
// etc.

// Generate parity shards
const result = rs.encode(shards, dataShards, parityShards);

if (result === ReedSolomonErasure.RESULT_OK) {
  // Parity shards are now filled in (last 2 shards)
  console.log('Encoding successful!');
}
```

### Reconstruction (Recovering Lost Shards)

```typescript
// Simulate losing shards 1 and 2
const shardsAvailable = [true, false, false, true, true, true];

// Zero out the lost shards (or they may contain garbage)
// shards[shardSize..shardSize*3] = 0

const result = rs.reconstruct(shards, dataShards, parityShards, shardsAvailable);

if (result === ReedSolomonErasure.RESULT_OK) {
  // Data shards are now reconstructed!
  console.log('Reconstruction successful!');
}
```

## API Reference

### Static Methods

| Method | Environment | Description |
|--------|-------------|-------------|
| `getInstance(wasmUrl?)` | Both | Get or create a singleton instance (recommended) |
| `clearInstance()` | Both | Clear the cached singleton instance |
| `fromUrl(url)` | Browser | Load WASM from a URL using fetch |
| `fromResponse(source)` | Browser | Load from fetch `Response` or `Promise<Response>` |
| `fromCurrentDirectory()` | Both | Auto-detect environment and load WASM from package directory |
| `fromCurrentDirectorySync()` | Node.js | Synchronous loading from package directory |
| `fromBytes(bytes)` | Both | Load from raw WASM bytes (`ArrayBuffer` or `Uint8Array`) |
| `fromBase64(base64)` | Both | Load from a base64-encoded WASM string |
| `getResultMessage(code)` | Both | Get human-readable description for a result code |

### Instance Methods

| Method | Description |
|--------|-------------|
| `encode(shards, dataShards, parityShards)` | Generate parity shards |
| `reconstruct(shards, dataShards, parityShards, shardsAvailable)` | Reconstruct lost shards |

### Result Constants

| Constant | Value | Description |
|----------|-------|-------------|
| `RESULT_OK` | 0 | Operation successful |
| `RESULT_ERROR_TOO_FEW_SHARDS` | 1 | Not enough shards provided |
| `RESULT_ERROR_TOO_MANY_SHARDS` | 2 | Too many shards provided |
| `RESULT_ERROR_TOO_FEW_SHARDS_PRESENT` | 10 | Not enough valid shards for reconstruction |
| ... | ... | See source for all error codes |

## Package Exports

The package provides multiple build formats:

| Entry | Format | Environment | `fs` dependency |
|-------|--------|-------------|----------------|
| `@digitaldefiance/reed-solomon-erasure.wasm` | CJS/ESM | Auto (browser condition) | No (browser) / Yes (Node) |
| `@digitaldefiance/reed-solomon-erasure.wasm/browser` | CJS/ESM | Browser only | No |
| `@digitaldefiance/reed-solomon-erasure.wasm/wasm` | Binary | Both | N/A |

The `/wasm` binary is not a plain `WebAssembly.instantiate(bytes)` target. Since 1.0.3 it needs one import (`./reed_solomon_erasure_bg.js` with `__wbindgen_init_externref_table`), a call to `__wbindgen_start()`, and `rs_alloc`/`rs_free` instead of `__wbindgen_malloc`/`__wbindgen_free`. Prefer `fromBytes`; see the [CHANGELOG](CHANGELOG.md) migration table.

Bundlers that support the `"browser"` exports condition (Vite, Webpack 5, Rollup, esbuild) will automatically use the browser build when targeting browser environments.

## Behavior notes

- `encode` and `reconstruct` require `shards.length` to be an exact multiple of `dataShards + parityShards`. Any other length returns `RESULT_ERROR_INCORRECT_SHARD_SIZE` (or throws `RangeError` when it is shorter than the shard count) and leaves the array untouched.
- `reconstruct` rebuilds missing **data** shards only. Missing parity shards are not regenerated; call `encode` again afterwards.

## Building from Source

Requires [wasm-pack](https://rustwasm.github.io/wasm-pack/installer/) and the `wasm32-unknown-unknown` Rust target (`rustup target add wasm32-unknown-unknown`) for WASM compilation. Run it with the rustup toolchain's `cargo` first on `PATH`.

```bash
# Install dependencies
yarn install

# Build (uses pre-compiled WASM)
yarn build

# Full build including WASM compilation
yarn build:full
```

## Changelog

See [CHANGELOG.md](CHANGELOG.md). Version 1.0.4 rejects buffer lengths that are not a multiple of `dataShards + parityShards` (1.0.2 and 1.0.3 silently skewed parity). Version 1.0.3 fixed a defect where a second `reconstruct` on the same instance failed.

## License

MIT - Based on work by Nazar Mokrynskyi and the Subspace team.

## Credits

- Original Rust implementation: [reed-solomon-erasure](https://github.com/rust-rse/reed-solomon-erasure)
- Original WASM wrapper: [@subspace/reed-solomon-erasure.wasm](https://github.com/subspace/reed-solomon-erasure.wasm)
