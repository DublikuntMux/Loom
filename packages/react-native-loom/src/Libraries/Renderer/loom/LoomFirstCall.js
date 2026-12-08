/**
 * A function of `LoomRNContract` resolved at its first call. The renderer loads while `codegenNativeCommands` loads
 * (RendererImplementation reads `ReactFabric` at once), and the modules behind React Native's public instances, DOM
 * nodes and events reach `codegenNativeCommands` again: reading those functions while the renderer loads would find it
 * half evaluated. React Native's own renderer reads them when it first uses them, too.
 */
'use strict';

function onFirstCall(contract, name) {
  let fn = null;
  return (a, b, c, d) => {
    if (fn === null) {
      fn = contract[name];
    }
    return fn(a, b, c, d);
  };
}

module.exports = {onFirstCall};
