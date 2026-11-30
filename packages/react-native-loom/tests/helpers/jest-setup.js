// React's test renderer requires this flag for act().
global.IS_REACT_ACT_ENVIRONMENT = true;

// react-test-renderer 19 warns that it is deprecated on every create(); it is still the supported
// way to drive a custom reconciler's host tree here, so drop only that message.
const consoleError = console.error;
console.error = (...args) => {
  if (typeof args[0] === 'string' && args[0].includes('react-test-renderer is deprecated')) return;
  consoleError(...args);
};
