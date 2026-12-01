extern crate reed_solomon_erasure;
extern crate wasm_bindgen;

use reed_solomon_erasure::*;
use wasm_bindgen::prelude::*;


pub const RESULT_OK: u8 = 0;
pub const RESULT_ERROR_TOO_FEW_SHARDS: u8 = 1;
pub const RESULT_ERROR_TOO_MANY_SHARDS: u8 = 2;
pub const RESULT_ERROR_TOO_FEW_DATA_SHARDS: u8 = 3;
pub const RESULT_ERROR_TOO_MANY_DATA_SHARDS: u8 = 4;
pub const RESULT_ERROR_TOO_FEW_PARITY_SHARDS: u8 = 5;
pub const RESULT_ERROR_TOO_MANY_PARITY_SHARDS: u8 = 6;
pub const RESULT_ERROR_TOO_FEW_BUFFER_SHARDS: u8 = 7;
pub const RESULT_ERROR_TOO_MANY_BUFFER_SHARDS: u8 = 8;
pub const RESULT_ERROR_INCORRECT_SHARD_SIZE: u8 = 9;
pub const RESULT_ERROR_TOO_FEW_SHARDS_PRESENT: u8 = 10;
pub const RESULT_ERROR_EMPTY_SHARD: u8 = 11;
pub const RESULT_ERROR_INVALID_SHARD_FLAGS: u8 = 12;
pub const RESULT_ERROR_INVALID_INDEX: u8 = 13;

fn result_to_number(result: Result<(), Error>) -> u8 {
    return match result {
        Ok(()) => RESULT_OK,
        Err(Error::TooFewShards) => RESULT_ERROR_TOO_FEW_SHARDS,
        Err(Error::TooManyShards) => RESULT_ERROR_TOO_MANY_SHARDS,
        Err(Error::TooFewDataShards) => RESULT_ERROR_TOO_FEW_DATA_SHARDS,
        Err(Error::TooManyDataShards) => RESULT_ERROR_TOO_MANY_DATA_SHARDS,
        Err(Error::TooFewParityShards) => RESULT_ERROR_TOO_FEW_PARITY_SHARDS,
        Err(Error::TooManyParityShards) => RESULT_ERROR_TOO_MANY_PARITY_SHARDS,
        Err(Error::TooFewBufferShards) => RESULT_ERROR_TOO_FEW_BUFFER_SHARDS,
        Err(Error::TooManyBufferShards) => RESULT_ERROR_TOO_MANY_BUFFER_SHARDS,
        Err(Error::IncorrectShardSize) => RESULT_ERROR_INCORRECT_SHARD_SIZE,
        Err(Error::TooFewShardsPresent) => RESULT_ERROR_TOO_FEW_SHARDS_PRESENT,
        Err(Error::EmptyShard) => RESULT_ERROR_EMPTY_SHARD,
        Err(Error::InvalidShardFlags) => RESULT_ERROR_INVALID_SHARD_FLAGS,
        Err(Error::InvalidIndex) => RESULT_ERROR_INVALID_INDEX,
    };
}

// Set on the return value when the geometry itself is invalid (data/parity shard
// counts, or a buffer too small for them). The JS wrapper turns these into thrown
// errors, as 1.0.2 did when this case trapped; the low bits hold the RESULT_* code.
pub const CONFIG_ERROR_FLAG: u8 = 128;

// Invalid geometry is reported through the return value. It must never panic: a panic
// compiles to a wasm trap, and a trap skips the epilogues that restore the shadow
// stack pointer, so every trap permanently leaks stack until later calls fault.
//
// The error value is the complete return code for the caller: configuration errors carry
// CONFIG_ERROR_FLAG (the wrapper throws), a buffer that is not a whole number of shards is
// a plain RESULT_ERROR_INCORRECT_SHARD_SIZE (the wrapper returns it, like any other bad input).
fn prepare(
    data_shards: usize,
    parity_shards: usize,
    shards_len: usize,
) -> Result<(ReedSolomon, usize), u8> {
    let config = |error: Error| CONFIG_ERROR_FLAG | result_to_number(Err(error));
    let total_shards = data_shards
        .checked_add(parity_shards)
        .ok_or_else(|| config(Error::TooManyShards))?;
    let reed_solomon = ReedSolomon::new(data_shards, parity_shards).map_err(config)?;
    let shard_size = shards_len / total_shards;
    if shard_size == 0 {
        return Err(config(Error::EmptyShard));
    }
    // A buffer that is not an exact multiple of the shard count would be silently
    // truncated (the tail is never encoded) while the caller's copy-back arithmetic
    // assumes whole shards. Reject it instead of reporting OK.
    if shards_len % total_shards != 0 {
        return Err(result_to_number(Err(Error::IncorrectShardSize)));
    }
    Ok((reed_solomon, shard_size))
}

// The JS wrapper in src/index.ts owns the buffers: it allocates them with
// `rs_alloc`, passes raw pointers here and frees them afterwards.
// Raw pointers keep the exported ABI as plain integers (no externref table or
// JS imports), which newer wasm-bindgen would otherwise require for `&mut [u8]`.
//
// SAFETY (both exports): `shards_ptr` must point to `shards_len` writable bytes,
// and `shards_available_ptr` (reconstruct) to `shards_available_len` readable bytes.
#[wasm_bindgen]
pub fn encode(
    shards_ptr: *mut u8,
    shards_len: usize,
    data_shards: usize,
    parity_shards: usize,
) -> u8 {
    let shards = unsafe { std::slice::from_raw_parts_mut(shards_ptr, shards_len) };
    let (reed_solomon, shard_size) = match prepare(data_shards, parity_shards, shards.len()) {
        Ok(prepared) => prepared,
        Err(code) => return code,
    };

    let mut separate_slice_shards: Vec<_> = shards
        .chunks_exact_mut(shard_size)
        .collect();

    return result_to_number(
        reed_solomon.encode((&mut separate_slice_shards).as_mut_slice())
    );
}

#[wasm_bindgen]
pub fn reconstruct(
    shards_ptr: *mut u8,
    shards_len: usize,
    data_shards: usize,
    parity_shards: usize,
    shards_available_ptr: *const u8,
    shards_available_len: usize,
) -> u8 {
    let shards = unsafe { std::slice::from_raw_parts_mut(shards_ptr, shards_len) };
    let shards_available =
        unsafe { std::slice::from_raw_parts(shards_available_ptr, shards_available_len) };
    let (reed_solomon, shard_size) = match prepare(data_shards, parity_shards, shards.len()) {
        Ok(prepared) => prepared,
        Err(code) => return code,
    };

    let mut separate_slice_shards: Vec<_> = shards
        .chunks_exact_mut(shard_size)
        .collect();

    let shards_available_slice: Vec<_> = shards_available
        .iter()
        .map(|&num| {
            num == 1u8
        })
        .collect();

    return result_to_number(
        reed_solomon.reconstruct_data(
            &mut separate_slice_shards,
            &shards_available_slice
        )
    );
}

/// Allocates `len` bytes in WASM linear memory for the JS wrapper. Must be
/// released with `rs_free(ptr, len)` using the same `len`.
#[wasm_bindgen]
pub fn rs_alloc(len: usize) -> *mut u8 {
    let layout = buffer_layout(len);
    // SAFETY: the layout has a non-zero size. On failure the allocator returns null;
    // abort (a wasm trap) instead of handing the wrapper a null pointer.
    let ptr = unsafe { std::alloc::alloc(layout) };
    if ptr.is_null() {
        std::alloc::handle_alloc_error(layout);
    }
    ptr
}

/// Releases a buffer obtained from `rs_alloc(len)`.
#[wasm_bindgen]
pub fn rs_free(ptr: *mut u8, len: usize) {
    // SAFETY: `ptr` came from `rs_alloc(len)`, which used this exact layout.
    unsafe { std::alloc::dealloc(ptr, buffer_layout(len)) }
}

// The one layout shared by rs_alloc and rs_free: `len` bytes (at least 1), align 1.
fn buffer_layout(len: usize) -> std::alloc::Layout {
    std::alloc::Layout::from_size_align(len.max(1), 1).expect("buffer length overflows a Layout")
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL_ERRORS: [(Error, u8); 13] = [
        (Error::TooFewShards, RESULT_ERROR_TOO_FEW_SHARDS),
        (Error::TooManyShards, RESULT_ERROR_TOO_MANY_SHARDS),
        (Error::TooFewDataShards, RESULT_ERROR_TOO_FEW_DATA_SHARDS),
        (Error::TooManyDataShards, RESULT_ERROR_TOO_MANY_DATA_SHARDS),
        (Error::TooFewParityShards, RESULT_ERROR_TOO_FEW_PARITY_SHARDS),
        (Error::TooManyParityShards, RESULT_ERROR_TOO_MANY_PARITY_SHARDS),
        (Error::TooFewBufferShards, RESULT_ERROR_TOO_FEW_BUFFER_SHARDS),
        (Error::TooManyBufferShards, RESULT_ERROR_TOO_MANY_BUFFER_SHARDS),
        (Error::IncorrectShardSize, RESULT_ERROR_INCORRECT_SHARD_SIZE),
        (Error::TooFewShardsPresent, RESULT_ERROR_TOO_FEW_SHARDS_PRESENT),
        (Error::EmptyShard, RESULT_ERROR_EMPTY_SHARD),
        (Error::InvalidShardFlags, RESULT_ERROR_INVALID_SHARD_FLAGS),
        (Error::InvalidIndex, RESULT_ERROR_INVALID_INDEX),
    ];

    #[test]
    fn every_error_maps_to_its_result_code() {
        for (error, code) in ALL_ERRORS.iter() {
            assert_eq!(result_to_number(Err(error.clone())), *code);
        }
        assert_eq!(result_to_number(Ok(())), RESULT_OK);
        let codes: Vec<u8> = ALL_ERRORS.iter().map(|(_, code)| *code).collect();
        assert_eq!(codes, (1..=13).collect::<Vec<u8>>());
    }

    fn encode_vec(shards: &mut Vec<u8>, k: usize, m: usize) -> u8 {
        encode(shards.as_mut_ptr(), shards.len(), k, m)
    }

    fn reconstruct_vec(shards: &mut Vec<u8>, k: usize, m: usize, flags: &[u8]) -> u8 {
        reconstruct(shards.as_mut_ptr(), shards.len(), k, m, flags.as_ptr(), flags.len())
    }

    #[test]
    fn invalid_geometry_returns_codes_instead_of_panicking() {
        assert_eq!(encode_vec(&mut vec![0; 16], 0, 2), CONFIG_ERROR_FLAG | RESULT_ERROR_TOO_FEW_DATA_SHARDS);
        assert_eq!(encode_vec(&mut vec![0; 32], 4, 0), CONFIG_ERROR_FLAG | RESULT_ERROR_TOO_FEW_PARITY_SHARDS);
        assert_eq!(encode_vec(&mut vec![0; 257], 200, 57), CONFIG_ERROR_FLAG | RESULT_ERROR_TOO_MANY_SHARDS);
        assert_eq!(encode_vec(&mut vec![0; 48], usize::MAX, 2), CONFIG_ERROR_FLAG | RESULT_ERROR_TOO_MANY_SHARDS);
        assert_eq!(encode_vec(&mut vec![], 4, 2), CONFIG_ERROR_FLAG | RESULT_ERROR_EMPTY_SHARD);
        assert_eq!(encode_vec(&mut vec![0; 5], 4, 2), CONFIG_ERROR_FLAG | RESULT_ERROR_EMPTY_SHARD);
        assert_eq!(reconstruct_vec(&mut vec![0; 48], 0, 2, &[1; 6]), CONFIG_ERROR_FLAG | RESULT_ERROR_TOO_FEW_DATA_SHARDS);
        assert_eq!(reconstruct_vec(&mut vec![], 4, 2, &[1; 6]), CONFIG_ERROR_FLAG | RESULT_ERROR_EMPTY_SHARD);
    }

    #[test]
    fn non_divisible_buffer_is_rejected_not_encoded() {
        let mut shards = vec![7u8; 50];
        assert_eq!(encode_vec(&mut shards, 4, 2), RESULT_ERROR_INCORRECT_SHARD_SIZE);
        assert_eq!(shards, vec![7u8; 50]);
        assert_eq!(reconstruct_vec(&mut shards, 4, 2, &[1; 6]), RESULT_ERROR_INCORRECT_SHARD_SIZE);
        assert_eq!(encode_vec(&mut vec![0; 3], 1, 1), RESULT_ERROR_INCORRECT_SHARD_SIZE);
    }

    #[test]
    fn alloc_free_round_trip() {
        for len in [0usize, 1, 2, 7, 4096] {
            let ptr = rs_alloc(len);
            assert!(!ptr.is_null());
            rs_free(ptr, len);
        }
    }

    #[test]
    fn reconstruct_reports_flag_and_presence_errors() {
        let mut shards = vec![7u8; 48];
        assert_eq!(encode_vec(&mut shards, 4, 2), RESULT_OK);
        assert_eq!(reconstruct_vec(&mut shards.clone(), 4, 2, &[1; 5]), RESULT_ERROR_INVALID_SHARD_FLAGS);
        assert_eq!(
            reconstruct_vec(&mut shards.clone(), 4, 2, &[0, 0, 0, 1, 1, 1]),
            RESULT_ERROR_TOO_FEW_SHARDS_PRESENT
        );
        assert_eq!(reconstruct_vec(&mut shards, 4, 2, &[1, 0, 1, 1, 1, 1]), RESULT_OK);
    }
}
