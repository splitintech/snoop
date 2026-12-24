// Adapted from svedki/gb-mcp at 72acd9ed1059ebe95aa44fdcb84e5e656bc4f1da (MIT). See derived/svedki/LICENSE.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 rafaqat
/** Errors are values: pure helpers return a Result instead of throwing. */
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });
