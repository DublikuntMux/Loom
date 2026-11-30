// Test-only differential: logs what the renderer writes for every host node (type, sorted props, text), so two
// configurations can be compared as multisets. It wraps the writer's exports (LoomBuffer.js) before the renderer
// modules load, so nothing differential-related lives in the renderer. Active while `__loomDumpHost` is true.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const g = globalThis as {__loomDumpHost?: boolean; nativeFabricUIManager?: unknown};

function install() {
  let buffer: {writeProps(type: {name: string}, props: object): unknown; sideIndex(value: unknown): number};
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    buffer = require('react-native-loom/internals').LoomBuffer;
    if (buffer == null) {
      return; // not a Loom build
    }
  } catch {
    return; // not a Loom build
  }
  const replacer = (key: string, value: unknown) => {
    if (key === 'ref' || key === 'children') {
      return undefined; // text content is logged where it is written
    }
    return typeof value === 'function'
      ? '[fn]'
      : value !== null && typeof value === 'object' && !Array.isArray(value)
        ? Object.keys(value as object)
            .sort()
            .reduce((sorted: Record<string, unknown>, name) => {
              sorted[name] = (value as Record<string, unknown>)[name];
              return sorted;
            }, {})
        : value;
  };
  const writeProps = buffer.writeProps;
  buffer.writeProps = (type, props) => {
    if (g.__loomDumpHost === true) {
      console.log('[hostdump] ' + type.name + ' ' + JSON.stringify(props, replacer));
    }
    return writeProps(type, props);
  };
  const sideIndex = buffer.sideIndex;
  buffer.sideIndex = value => {
    if (g.__loomDumpHost === true && typeof value === 'string') {
      console.log('[hostdump] text ' + JSON.stringify(value));
    }
    return sideIndex(value);
  };
}
install();
