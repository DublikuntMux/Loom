/**
 * `<LoomDevOverlay />`: the in-app fallback for the Loom devtools, for apps without the React Native
 * DevTools panel. Development only: in production it renders nothing and its implementation is never
 * required, so it costs nothing there. Render it once, near the root of the app.
 */
'use strict';

const React = require('react');

function LoomDevOverlay(props) {
  return __DEV__ ? React.createElement(require('./LoomDevOverlayImpl').LoomDevOverlayImpl, props) : null;
}

module.exports = {LoomDevOverlay};
