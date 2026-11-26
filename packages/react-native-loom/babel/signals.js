'use strict';

/**
 * The `signals` feature: reserved for development names and source of signals and for marking signal slots.
 * It changes no behaviour (Loom has no signals transform, and no `"use loom"`); the fold feature already treats
 * every dynamic prop as possibly holding a signal, so there is nothing to mark yet.
 */
module.exports = function signalsFeature() {
  return {
    programEnter() {},
    programExit() {},
    jsxElement() {},
  };
};
