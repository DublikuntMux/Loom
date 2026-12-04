/** Loom's native tree as plain calls (react-native-loom/host). Unstable: see `PROTOCOL_VERSION`. */
declare namespace LoomHost {
  /** A node of Loom's native tree. */
  interface HostNode {
    readonly nativeTag: number;
    readonly parent: HostNode | null;
    text: string | undefined;
    currentProps: Record<string, unknown> | null;
    onEvent: ((node: HostNode, topLevelType: string, payload: Record<string, unknown>, category: number) => void) | null;
  }

  interface HostRoot extends HostNode {
    readonly rootTag: number;
  }

  interface Host {
    /** The commit format this writer produces; native checks it in development. */
    readonly PROTOCOL_VERSION: number;
    /** A surface root, or an existing native view (`viewTag`) of that surface to render into. */
    createRoot(rootTag: number, viewTag?: number): HostRoot;
    /** A view of a registered native component: `'RCTView'`, `'RCTText'`, `'RCTImageView'`, a library's view. */
    createNode(name: string, props: Record<string, unknown>): HostNode;
    /** A raw text node, placed in an `RCTText`. */
    createText(text: string): HostNode;
    setProps(node: HostNode, props: Record<string, unknown>): void;
    setText(node: HostNode, text: string): void;
    append(parent: HostNode, child: HostNode): void;
    insert(parent: HostNode, child: HostNode, before: HostNode): void;
    remove(parent: HostNode, child: HostNode): void;
    setHidden(node: HostNode, hidden: boolean): void;
    /** Sends everything written since the last commit as one commit of `root`'s surface. */
    commit(root: HostRoot): void;
    /** The prop names an event type reaches, from the view config registry. */
    eventNames(topLevelType: string): {bubbled?: string; captured?: string; direct?: string} | null;
    /** Calls `visit` from `node` up to its root; stops when it returns true. */
    bubble(node: HostNode, visit: (node: HostNode) => boolean | void): void;
    setEventHandler(node: HostNode, handler: HostNode['onEvent']): void;
  }
}

/** Null on stock React Native. */
declare const LoomHost: LoomHost.Host | null;
export = LoomHost;
