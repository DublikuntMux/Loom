'use strict';

/**
 * `react-native-loom/babel`: the one Babel plugin of Loom. Features are switched by options (all default true)
 * and each one is a module of its own:
 *
 *   plugins: [['react-native-loom/babel', {fold: true, signals: true}]]
 *
 * - `fold`: host JSX trees (`View` from react-native) become one hoisted descriptor and one `LoomBlock` element
 *   per render (babel/fold.js). It is a no-op under any other renderer: the same code builds the plain elements.
 * - `signals`: development names and source for signals (babel/signals.js). No semantic change.
 * - `listBind`: how each component's props reach its views, so LoomList binds recycled cells natively
 *   (babel/listBind.js). Outside a LoomList the added props are `undefined`.
 */
module.exports = function loomBabel(api, options) {
  const settings = {fold: true, signals: true, listBind: true, ...(options || {})};
  const features = [];
  // First: it rewrites JSX (bindings, provenance, visibility) that the fold then folds like any other.
  if (settings.listBind !== false) {
    features.push(require('./listBind')(api, settings));
  }
  if (settings.fold !== false) {
    features.push(require('./fold')(api, settings));
  }
  if (settings.signals !== false) {
    features.push(require('./signals')(api, settings));
  }
  return {
    name: 'react-native-loom',
    visitor: {
      Program: {
        enter(path, state) {
          for (const feature of features) {
            feature.programEnter(path, state);
          }
        },
        exit(path, state) {
          for (const feature of features) {
            feature.programExit(path, state);
          }
        },
      },
      CallExpression(path, state) {
        for (const feature of features) {
          if (feature.callExpression !== undefined) {
            feature.callExpression(path, state);
          }
        }
      },
      JSXElement: {
        enter(path, state) {
          for (const feature of features) {
            feature.jsxElement(path, state);
            if (path.removed || !path.node || path.node.type !== 'JSXElement') {
              return;
            }
          }
        },
      },
    },
  };
};
