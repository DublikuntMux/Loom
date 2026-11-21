/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#pragma once

#include <jsi/jsi.h>

#include "LoomCommitFormat.h"

#if LOOM_RENDERER
namespace facebook::react::loom_commit {

/**
 * Reads one `loomCommit` call on the JS thread: first every definition in
 * `defs`, then every op in `ops`.
 *
 * ORDERING GUARANTEE: all definitions are stored in `tables` before the first
 * op is read. An op that is malformed (and throws) therefore leaves the tables
 * complete, so the JS writer never has to send a definition again.
 *
 * JSI is used only for the `side` entries the buffer refers to. Nothing from
 * JS is kept except the instance handles (weak references to fibers).
 */
Commit readCommit(
    jsi::Runtime& runtime,
    Tables& tables,
    SurfaceId surface,
    const double* defs,
    size_t defsLength,
    const double* ops,
    size_t opsLength,
    const jsi::Array& side,
    uint64_t& nextIdentity,
    Stats* stats,
    CompatContext* compat);

} // namespace facebook::react::loom_commit
#endif // LOOM_RENDERER
