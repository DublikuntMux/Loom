/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#pragma once

// Trace sections for the JS renderer's commit path. Compiled out unless the
// build profiles Loom (LOOM_PROFILE): a normal build pays nothing.

#if LOOM_PROFILE || LOOM_TRACE_SECTIONS
#include <cxxreact/TraceSection.h>
#define LOOM_TRACE_JOIN2(a, b) a##b
#define LOOM_TRACE_JOIN(a, b) LOOM_TRACE_JOIN2(a, b)
#define LOOM_TRACE(name) \
  ::facebook::react::TraceSection LOOM_TRACE_JOIN(loomTrace, __LINE__)(name)
#else
#define LOOM_TRACE(name) \
  do {                   \
  } while (false)
#endif
