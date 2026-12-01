/**
 * Reed-Solomon Erasure Coding WASM Library
 * 
 * Browser and Node.js compatible implementation.
 * 
 * @packageDocumentation
 * @module @digitaldefiance/reed-solomon-erasure.wasm
 */

interface IWasm {
    memory: WebAssembly.Memory;
    encode(shardsPointer: number, shardsLength: number, dataShards: number, parityShards: number): number;
    reconstruct(shardsPointer: number, shardsLength: number, dataShards: number, parityShards: number, shardsAvailablePointer: number, shardsAvailableLength: number): number;
    rs_alloc(length: number): number;
    rs_free(pointer: number, length: number): void;
    __wbindgen_externrefs: WebAssembly.Table;
    __wbindgen_start(): void;
}

/**
 * Builds the import object the wasm-bindgen generated module expects, plus a
 * `bind` function that finishes initialization once the instance exists.
 * The module only needs its externref table seeded; it has no other imports.
 */
/** Set by the wasm module on a return value when the shard configuration itself is invalid. */
const CONFIG_ERROR_FLAG = 128;

function throwIfInvalidConfiguration(result: number): void {
    if (result >= CONFIG_ERROR_FLAG) {
        throw new RangeError(
            `Invalid shard configuration: ${ReedSolomonErasure.getResultMessage(result - CONFIG_ERROR_FLAG)}`,
        );
    }
}

function createWasmImports(): { imports: WebAssembly.Imports; bind: (instance: WebAssembly.Instance) => IWasm } {
    let exports: IWasm | null = null;
    const imports: WebAssembly.Imports = {
        './reed_solomon_erasure_bg.js': {
            __wbindgen_init_externref_table: () => {
                const table = (exports as IWasm).__wbindgen_externrefs;
                table.set(0, undefined);
                table.set(1024, undefined);
                table.set(1025, null);
                table.set(1026, true);
                table.set(1027, false);
            },
        },
    };
    return {
        imports,
        bind: (instance) => {
            exports = instance.exports as unknown as IWasm;
            exports.__wbindgen_start();
            return exports;
        },
    };
}

// Detect browser environment - check for currentScript at module load time
const currentScript = typeof globalThis !== 'undefined' && 
    globalThis.document && 
    (globalThis.document.currentScript as HTMLScriptElement | undefined);

// Check if we're in a browser environment
const isBrowser = typeof window !== 'undefined' || typeof self !== 'undefined';

// Cached singleton instance
let cachedInstance: ReedSolomonErasure | null = null;
let loadingPromise: Promise<ReedSolomonErasure> | null = null;

/**
 * Load WASM bytes in Node.js environment using dynamic import
 * This avoids the top-level fs import that breaks browser bundlers
 */
async function loadWasmBytesNode(wasmPath: string): Promise<Uint8Array> {
    // Dynamic import to avoid bundler issues
    const fs = await import('fs');
    return fs.readFileSync(wasmPath);
}

/**
 * Synchronously load WASM bytes in Node.js environment
 * Only call this in Node.js - will throw in browser
 */
function loadWasmBytesSyncNode(wasmPath: string): Uint8Array {
    // Use require for synchronous loading in Node.js
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require('fs');
    return fs.readFileSync(wasmPath);
}

export class ReedSolomonErasure {
    public static readonly RESULT_OK = 0;
    public static readonly RESULT_ERROR_TOO_FEW_SHARDS = 1;
    public static readonly RESULT_ERROR_TOO_MANY_SHARDS = 2;
    public static readonly RESULT_ERROR_TOO_FEW_DATA_SHARDS = 3;
    public static readonly RESULT_ERROR_TOO_MANY_DATA_SHARDS = 4;
    public static readonly RESULT_ERROR_TOO_FEW_PARITY_SHARDS = 5;
    public static readonly RESULT_ERROR_TOO_MANY_PARITY_SHARDS = 6;
    public static readonly RESULT_ERROR_TOO_FEW_BUFFER_SHARDS = 7;
    public static readonly RESULT_ERROR_TOO_MANY_BUFFER_SHARDS = 8;
    public static readonly RESULT_ERROR_INCORRECT_SHARD_SIZE = 9;
    public static readonly RESULT_ERROR_TOO_FEW_SHARDS_PRESENT = 10;
    public static readonly RESULT_ERROR_EMPTY_SHARD = 11;
    public static readonly RESULT_ERROR_INVALID_SHARD_FLAGS = 12;
    public static readonly RESULT_ERROR_INVALID_INDEX = 13;

    private memoryCache: Uint8Array | null = null;

    private constructor(private readonly exports: IWasm) {}

    /**
     * Get or create a singleton instance.
     * Useful for applications that only need one encoder.
     * 
     * @param wasmUrl - URL to the WASM file (browser) or path (Node.js)
     */
    public static async getInstance(wasmUrl?: string): Promise<ReedSolomonErasure> {
        if (cachedInstance) {
            return cachedInstance;
        }
        
        if (loadingPromise) {
            return loadingPromise;
        }

        if (wasmUrl) {
            if (isBrowser) {
                loadingPromise = ReedSolomonErasure.fromResponse(fetch(wasmUrl));
            } else {
                loadingPromise = loadWasmBytesNode(wasmUrl).then(bytes => 
                    ReedSolomonErasure.fromBytes(bytes)
                );
            }
        } else {
            loadingPromise = ReedSolomonErasure.fromCurrentDirectory();
        }
        
        cachedInstance = await loadingPromise;
        loadingPromise = null;
        
        return cachedInstance;
    }

    /**
     * Clear the singleton instance (useful for testing or memory management).
     */
    public static clearInstance(): void {
        cachedInstance = null;
        loadingPromise = null;
    }

    /**
     * Automagical method that will try to detect environment (Node.js or browser) 
     * and load *.wasm file from current directory.
     * 
     * In browser: Uses fetch() to load the WASM file relative to the current script
     * In Node.js: Uses fs.readFileSync() to load from __dirname
     */
    public static async fromCurrentDirectory(): Promise<ReedSolomonErasure> {
        if (isBrowser && currentScript) {
            // Browser with script tag
            const pathToCurrentScript = currentScript.src.split('/').slice(0, -1).join('/');
            return ReedSolomonErasure.fromResponse(fetch(`${pathToCurrentScript}/reed_solomon_erasure_bg.wasm`));
        } else if (isBrowser) {
            // Browser without currentScript (e.g., bundled) - try relative path
            return ReedSolomonErasure.fromResponse(fetch('./reed_solomon_erasure_bg.wasm'));
        } else {
            // Node.js environment - use dynamic import to avoid bundler issues
            const wasmBytes = await loadWasmBytesNode(`${__dirname}/reed_solomon_erasure_bg.wasm`);
            return ReedSolomonErasure.fromBytes(wasmBytes);
        }
    }

    /**
     * For asynchronous instantiation, primarily in Browser environment.
     * Expects you to load WASM file with `fetch()`.
     * 
     * @param source - A Response or Promise<Response> from fetch()
     * @returns Promise resolving to ReedSolomonErasure instance
     * 
     * @example
     * ```typescript
     * const rs = await ReedSolomonErasure.fromResponse(
     *   fetch('/path/to/reed_solomon_erasure_bg.wasm')
     * );
     * ```
     */
    public static async fromResponse(source: Response | Promise<Response>): Promise<ReedSolomonErasure> {
        const response = await source;
        
        // Check if instantiateStreaming is available (not in all environments)
        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                const wasm = createWasmImports();
                const { instance } = await WebAssembly.instantiateStreaming(response.clone(), wasm.imports);
                return new ReedSolomonErasure(wasm.bind(instance));
            } catch {
                // Fall back to arrayBuffer method if streaming fails
            }
        }
        
        // Fallback: load as ArrayBuffer
        const bytes = await response.arrayBuffer();
        return ReedSolomonErasure.fromBytes(bytes);
    }

    /**
     * For synchronous instantiation from raw bytes.
     * Works in both Node.js and Browser environments.
     * 
     * @param bytes - The WASM binary as BufferSource (ArrayBuffer, Uint8Array, etc.)
     * @returns ReedSolomonErasure instance
     * 
     * @example
     * ```typescript
     * // Node.js
     * const wasmBytes = fs.readFileSync('./reed_solomon_erasure_bg.wasm');
     * const rs = ReedSolomonErasure.fromBytes(wasmBytes);
     * 
     * // Browser (after fetching)
     * const response = await fetch('./reed_solomon_erasure_bg.wasm');
     * const bytes = await response.arrayBuffer();
     * const rs = ReedSolomonErasure.fromBytes(bytes);
     * ```
     */
    public static fromBytes(bytes: BufferSource | Uint8Array): ReedSolomonErasure {
        const module = new WebAssembly.Module(bytes as BufferSource);
        const wasm = createWasmImports();
        const instance = new WebAssembly.Instance(module, wasm.imports);
        return new ReedSolomonErasure(wasm.bind(instance));
    }

    /**
     * Synchronous factory for Node.js environment only.
     * Loads WASM from the package's dist directory.
     * 
     * @throws Error if called in browser environment
     * @returns ReedSolomonErasure instance
     * 
     * @example
     * ```typescript
     * // Node.js only
     * const rs = ReedSolomonErasure.fromCurrentDirectorySync();
     * ```
     */
    public static fromCurrentDirectorySync(): ReedSolomonErasure {
        if (isBrowser) {
            throw new Error(
                'fromCurrentDirectorySync() is not available in browser. ' +
                'Use fromCurrentDirectory() or fromResponse() instead.'
            );
        }
        const wasmBytes = loadWasmBytesSyncNode(`${__dirname}/reed_solomon_erasure_bg.wasm`);
        return ReedSolomonErasure.fromBytes(wasmBytes);
    }

    /**
     * Takes a contiguous array of bytes that contain space for `data_shards + parity_shards` 
     * shards with `data_shards` shards containing data and fills additional `parity_shards` 
     * with parity information that can be later used to reconstruct data in case of corruption.
     *
     * @param shards - Contiguous byte array with space for all shards
     * @param dataShards - Number of data shards
     * @param parityShards - Number of parity shards to generate
     *
     * @returns One of `RESULT_*` constants; if `RESULT_OK` then parity shards were updated in `shards` in-place
     * 
     * @example
     * ```typescript
     * const dataShards = 4;
     * const parityShards = 2;
     * const shardSize = 1024;
     * const totalSize = shardSize * (dataShards + parityShards);
     * 
     * const shards = new Uint8Array(totalSize);
     * // Fill first 4 shards with data...
     * 
     * const result = rs.encode(shards, dataShards, parityShards);
     * if (result === ReedSolomonErasure.RESULT_OK) {
     *   // Parity shards are now filled in
     * }
     * ```
     */
    public encode(shards: Uint8Array, dataShards: number, parityShards: number): number {
        const exports = this.exports;
        const shardsLength = shards.length;
        const shardsPointer = exports.rs_alloc(shardsLength) >>> 0;
        try {
            this.getUint8Memory().set(shards, shardsPointer);
            const shardSize = shardsLength / (dataShards + parityShards);
            const result = exports.encode(shardsPointer, shardsLength, dataShards, parityShards);
            if (result === ReedSolomonErasure.RESULT_OK) {
                shards.set(
                    this.getUint8Memory().subarray(shardsPointer + shardSize * dataShards, shardsPointer + shardsLength),
                    shardSize * dataShards,
                );
            }
            throwIfInvalidConfiguration(result);
            return result;
        } finally {
            exports.rs_free(shardsPointer, shardsLength);
        }
    }

    /**
     * Takes a contiguous array of bytes that contain `data_shards + parity_shards` shards 
     * and tries to reconstruct data shards if they are broken and whenever possible using 
     * information from `shardsAvailable`.
     *
     * @param shards - Contiguous byte array containing all shards
     * @param dataShards - Number of data shards
     * @param parityShards - Number of parity shards
     * @param shardsAvailable - Array of booleans indicating which shards are valid (true) or corrupted (false)
     *
     * @returns One of `RESULT_*` constants; if `RESULT_OK` then data shards were reconstructed in `shards` in-place
     * 
     * @example
     * ```typescript
     * const dataShards = 4;
     * const parityShards = 2;
     * 
     * // Simulate corruption of shards 1 and 2
     * const shardsAvailable = [true, false, false, true, true, true];
     * 
     * const result = rs.reconstruct(shards, dataShards, parityShards, shardsAvailable);
     * if (result === ReedSolomonErasure.RESULT_OK) {
     *   // Data shards are now reconstructed
     * }
     * ```
     */
    public reconstruct(shards: Uint8Array, dataShards: number, parityShards: number, shardsAvailable: boolean[]): number {
        const exports = this.exports;
        const shardsLength = shards.length;
        const shardsAvailableLength = shardsAvailable.length;
        const shardsPointer = exports.rs_alloc(shardsLength) >>> 0;
        let shardsAvailablePointer = 0;
        try {
            shardsAvailablePointer = exports.rs_alloc(shardsAvailableLength) >>> 0;
            // Re-fetch the memory view after every allocation: allocating can grow (and detach) the buffer.
            this.getUint8Memory().set(shards, shardsPointer);
            this.getUint8Memory().set(
                shardsAvailable.map((value) => value ? 1 : 0),
                shardsAvailablePointer,
            );
            const shardSize = shardsLength / (dataShards + parityShards);
            const result = exports.reconstruct(
                shardsPointer,
                shardsLength,
                dataShards,
                parityShards,
                shardsAvailablePointer,
                shardsAvailableLength,
            );
            if (result === ReedSolomonErasure.RESULT_OK) {
                shards.set(
                    this.getUint8Memory().subarray(shardsPointer, shardsPointer + shardSize * dataShards),
                );
            }
            throwIfInvalidConfiguration(result);
            return result;
        } finally {
            if (shardsAvailablePointer !== 0) {
                exports.rs_free(shardsAvailablePointer, shardsAvailableLength);
            }
            exports.rs_free(shardsPointer, shardsLength);
        }
    }

    /**
     * Get human-readable description for a result code.
     * 
     * @param code - Result code from encode() or reconstruct()
     * @returns Human-readable error message
     */
    public static getResultMessage(code: number): string {
        const messages: Record<number, string> = {
            0: 'OK',
            1: 'Too few shards',
            2: 'Too many shards',
            3: 'Too few data shards',
            4: 'Too many data shards',
            5: 'Too few parity shards',
            6: 'Too many parity shards',
            7: 'Too few buffer shards',
            8: 'Too many buffer shards',
            9: 'Incorrect shard size',
            10: 'Too few shards present for reconstruction',
            11: 'Empty shard',
            12: 'Invalid shard flags',
            13: 'Invalid index',
        };
        return messages[code] || `Unknown error code: ${code}`;
    }

    /**
     * Load WASM from a base64-encoded string.
     * Useful for embedding WASM directly in JavaScript bundles.
     * 
     * @param base64 - Base64-encoded WASM binary
     */
    public static fromBase64(base64: string): ReedSolomonErasure {
        const binaryString = atob(base64);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        return ReedSolomonErasure.fromBytes(bytes);
    }

    /**
     * Get the Uint8Array view of WASM memory, with caching for performance.
     */
    private getUint8Memory(): Uint8Array {
        let cachegetUint8Memory = this.memoryCache;
        if (
            cachegetUint8Memory === null ||
            cachegetUint8Memory.buffer !== this.exports.memory.buffer
        ) {
            cachegetUint8Memory = new Uint8Array(this.exports.memory.buffer);
            this.memoryCache = cachegetUint8Memory;
        }
        return cachegetUint8Memory;
    }
}


// Default export for convenience
export default ReedSolomonErasure;
