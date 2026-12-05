/**
 * The hooks: `useLoomSignal` never re-renders, a render that reads a signal re-renders only where the compiler
 * tracks it (`useLoomTrack`, written here by hand as the compiler writes it), stores are fine-grained, and effects
 * keep their lifetime. Uses react-test-renderer, like the repo's other hook tests.
 */
'use strict';

const React = require('react');
const {act, create} = require('react-test-renderer');
const {signal, computed} = require('../LoomSignals');
const {
  useLoomSignal,
  useLoomState,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomLayoutEffect,
  useLoomStore,
  useLoomTrack,
} = require('../LoomHooks');
const {createStore, snapshot, setKey, deleteKey, isStore} = require('../LoomStore');

/** A component body as react-native-loom/babel compiles one that reads Loom state. */
function compiled(name, body) {
  const Component = props => {
    const tracker = useLoomTrack(name, 'test');
    try {
      return body(props);
    } finally {
      tracker.end();
    }
  };
  Component.displayName = name;
  return Component;
}

const Text = 'LoomTestText'; // a host type: no React Native components in the test environment

describe('Loom hooks', () => {
  it('does not re-render for a display-only read', () => {
    const sig = signal('a');
    let renders = 0;
    function Display() {
      renders++;
      return React.createElement(Text, null, sig.peek());
    }
    act(() => {
      create(React.createElement(Display));
    });
    expect(renders).toBe(1);
    act(() => {
      sig.value = 'b';
    });
    // The binding updates the host; the component never read `.value`.
    expect(renders).toBe(1);
    expect(sig.peek()).toBe('b');
  });

  it('useLoomState makes a signal per key once and keeps them across renders', () => {
    let state = null;
    let renders = 0;
    function Row() {
      renders++;
      state = useLoomState({name: 'Ada', count: 1});
      return React.createElement(Text, null, state.name.peek());
    }
    let root;
    act(() => {
      root = create(React.createElement(Row));
    });
    const first = state;
    expect(first.count.peek()).toBe(1);
    act(() => {
      first.count.value = 5;
    });
    expect(renders).toBe(1);
    act(() => {
      root.update(React.createElement(Row));
    });
    expect(state).toBe(first);
    expect(state.count.peek()).toBe(5);
  });

  it('never re-renders from useLoomSignal, and writing .value updates the signal', () => {
    let renders = 0;
    let sig = null;
    function DisplayOnly() {
      renders++;
      sig = useLoomSignal(0, {name: 'count'});
      return React.createElement(Text, null, String(sig.peek()));
    }
    act(() => {
      create(React.createElement(DisplayOnly));
    });
    expect(renders).toBe(1);
    expect(sig.name).toBe('count');
    act(() => {
      sig.value = 5;
    });
    expect(renders).toBe(1);
    expect(sig.peek()).toBe(5);
    act(() => {
      sig.value = sig.peek() + 1;
    });
    expect(sig.peek()).toBe(6);
    expect(renders).toBe(1);
  });

  it('accepts a lazy initializer, called once', () => {
    let calls = 0;
    function Lazy() {
      useLoomSignal(() => {
        calls++;
        return 1;
      });
      return null;
    }
    let root;
    act(() => {
      root = create(React.createElement(Lazy));
    });
    act(() => {
      root.update(React.createElement(Lazy));
    });
    expect(calls).toBe(1);
  });

  describe('a .value read while rendering', () => {
    let warn;
    const loom = () => warn.mock.calls.filter(call => /^Loom:/.test(String(call[0])));
    beforeEach(() => {
      warn = jest.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => {
      warn.mockRestore();
    });

    it('does not subscribe an uncompiled component, and reports it once per call site, naming the component', () => {
      let renders = 0;
      let sig = null;
      function Reader() {
        renders++;
        sig = useLoomSignal(0, {name: 'count'});
        return React.createElement(Text, null, String(sig.value)); // the untracked read
      }
      let root;
      act(() => {
        root = create(React.createElement(Reader));
      });
      act(() => {
        sig.value = 1;
      });
      expect(renders).toBe(1);
      act(() => {
        root.update(React.createElement(Reader));
      });
      act(() => {
        root.update(React.createElement(Reader));
      });
      expect(loom()).toHaveLength(1);
      expect(loom()[0][0]).toMatch(/^Loom: <Reader> read `count\.value` while rendering/);
      expect(loom()[0][0]).toMatch(/restart Metro/);
    });

    it('stays quiet for tracked renders, computed values, effects and event-time reads', () => {
      let sig = null;
      const Quiet = compiled('Quiet', () => {
        sig = useLoomSignal(1);
        const shown = sig.value;
        const doubled = useLoomComputed(() => sig.value * 2);
        useLoomEffect(() => {
          void sig.value;
        });
        return React.createElement(Text, {onPress: () => sig.value}, String(shown + doubled.peek()));
      });
      act(() => {
        create(React.createElement(Quiet));
      });
      void sig.value; // outside render
      expect(loom()).toHaveLength(0);
    });
  });

  it('re-renders a compiled component when a signal its body read changes, and only then', () => {
    let renders = 0;
    let value = null;
    const other = signal(0);
    const Subscribed = compiled('Subscribed', () => {
      renders++;
      value = useLoomSignal('x');
      return React.createElement(Text, null, value.value);
    });
    let root;
    act(() => {
      root = create(React.createElement(Subscribed));
    });
    expect(renders).toBe(1);
    act(() => {
      value.value = 'y';
    });
    expect(renders).toBe(2);
    expect(root.root.findByType(Text).props.children).toBe('y');
    act(() => {
      other.value = 1; // never read: no render
    });
    expect(renders).toBe(2);
  });

  it('tracks what the last render read: a branch not taken any more stops re-rendering it', () => {
    let renders = 0;
    const flag = signal(true);
    const a = signal('a');
    const b = signal('b');
    const Branch = compiled('Branch', () => {
      renders++;
      return React.createElement(Text, null, flag.value ? a.value : b.value);
    });
    let root;
    act(() => {
      root = create(React.createElement(Branch));
    });
    act(() => {
      b.value = 'b2'; // not read by the first render
    });
    expect(renders).toBe(1);
    act(() => {
      flag.value = false;
    });
    expect(renders).toBe(2);
    expect(root.root.findByType(Text).props.children).toBe('b2');
    act(() => {
      a.value = 'a2'; // the branch the last render did not take
    });
    expect(renders).toBe(2);
    act(() => {
      b.value = 'b3';
    });
    expect(renders).toBe(3);
  });

  it('batches: several writes in one batch render a tracked component once', () => {
    let renders = 0;
    const x = signal(1);
    const y = signal(2);
    const Sum = compiled('Sum', () => {
      renders++;
      return React.createElement(Text, null, String(x.value + y.value));
    });
    let root;
    act(() => {
      root = create(React.createElement(Sum));
    });
    const {batch} = require('../LoomSignals');
    act(() => {
      batch(() => {
        x.value = 10;
        y.value = 20;
      });
    });
    expect(renders).toBe(2);
    expect(root.root.findByType(Text).props.children).toBe('30');
  });

  it('a body that reads a computed value renders only when that value changes', () => {
    const {computed} = require('../LoomSignals');
    let renders = 0;
    const likes = signal(0);
    const popular = computed(() => likes.value > 2);
    const Badge = compiled('Badge', () => {
      renders++;
      return React.createElement(Text, null, popular.value ? 'popular' : 'new');
    });
    let root;
    act(() => {
      root = create(React.createElement(Badge));
    });
    for (let i = 1; i <= 5; i++) {
      act(() => {
        likes.value = i;
      });
    }
    expect(renders).toBe(2); // once on mount, once when it became popular
    expect(root.root.findByType(Text).props.children).toBe('popular');
  });

  it('a tracked hook re-renders the component that calls it', () => {
    let renders = 0;
    const name = signal('Ann');
    const useName = () => {
      const tracker = useLoomTrack('useName', 'test');
      try {
        return name.value;
      } finally {
        tracker.end();
      }
    };
    function Greeting() {
      renders++;
      return React.createElement(Text, null, useName());
    }
    let root;
    act(() => {
      root = create(React.createElement(Greeting));
    });
    act(() => {
      name.value = 'Bo';
    });
    expect(renders).toBe(2);
    expect(root.root.findByType(Text).props.children).toBe('Bo');
  });

  it('stops tracking on unmount: a later write renders nothing and leaves no subscriber', () => {
    const {observerCount} = require('../LoomSignals');
    const sig = signal(0);
    const Reader = compiled('Reader', () => React.createElement(Text, null, String(sig.value)));
    let root;
    act(() => {
      root = create(React.createElement(Reader));
    });
    expect(observerCount(sig)).toBe(1);
    act(() => {
      root.unmount();
    });
    expect(observerCount(sig)).toBe(0);
  });

  describe('stores', () => {
    it('re-renders only the components that read the field that changed', () => {
      const app = createStore({user: {name: 'Ann', age: 3}, theme: 'dark'});
      let nameRenders = 0;
      let themeRenders = 0;
      const Name = compiled('Name', () => {
        nameRenders++;
        return React.createElement(Text, null, app.user.name);
      });
      const Theme = compiled('Theme', () => {
        themeRenders++;
        return React.createElement(Text, null, app.theme);
      });
      act(() => {
        create(React.createElement(React.Fragment, null, React.createElement(Name), React.createElement(Theme)));
      });
      act(() => {
        app.user.name = 'Bo';
      });
      expect(nameRenders).toBe(2);
      expect(themeRenders).toBe(1);
      act(() => {
        app.user.age = 4; // read by nobody
      });
      expect(nameRenders).toBe(2);
      act(() => {
        app.user = {name: 'Cy', age: 1}; // the object replaced: whatever read through it
      });
      expect(nameRenders).toBe(3);
      expect(themeRenders).toBe(1);
    });

    it('an array is tracked as a whole: its methods and setKey notify, each once', () => {
      const list = createStore({items: [1, 2]});
      let renders = 0;
      const Total = compiled('Total', () => {
        renders++;
        return React.createElement(Text, null, String(list.items.reduce((a, b) => a + b, 0)));
      });
      let root;
      act(() => {
        root = create(React.createElement(Total));
      });
      act(() => {
        list.items.push(3, 4);
      });
      expect(renders).toBe(2);
      expect(root.root.findByType(Text).props.children).toBe('10');
      act(() => {
        setKey(list.items, 0, 11);
      });
      expect(root.root.findByType(Text).props.children).toBe('20');
      act(() => {
        list.items.splice(0, 2);
      });
      expect(renders).toBe(4);
      expect(root.root.findByType(Text).props.children).toBe('7');
    });

    it('setKey and deleteKey change the keys of an object, and notify what read it through its field', () => {
      const app = createStore({tags: {a: 1}});
      const Keys = compiled('Keys', () => React.createElement(Text, null, Object.keys(app.tags).join(',')));
      let root;
      act(() => {
        root = create(React.createElement(Keys));
      });
      act(() => {
        setKey(app.tags, 'b', 2);
      });
      expect(root.root.findByType(Text).props.children).toBe('a,b');
      act(() => {
        deleteKey(app.tags, 'a');
      });
      expect(root.root.findByType(Text).props.children).toBe('b');
      act(() => {
        app.tags.b = 3; // an existing key: its setter
      });
      expect(app.tags.b).toBe(3);
    });

    it('fields are plain to everything that lists them: keys, spread, JSON', () => {
      const app = createStore({user: {name: 'Ann', age: 3}});
      expect(Object.keys(app.user)).toEqual(['name', 'age']);
      expect({...app.user}).toEqual({name: 'Ann', age: 3});
      expect(JSON.stringify(app)).toBe('{"user":{"name":"Ann","age":3}}');
    });

    it('a new key, a delete, an index write and a length write are tracked as plain syntax', () => {
      const app = createStore({user: {name: 'Ann'}, items: [1, 2, 3]});
      const seen = [];
      const View1 = compiled('View1', () => {
        seen.push([app.user.avatar, 'nick' in app.user, app.items.join(',')].join('|'));
        return null;
      });
      act(() => {
        create(React.createElement(View1));
      });
      act(() => {
        app.user.avatar = 'a.png';
      });
      act(() => {
        app.user.nick = 'A';
      });
      act(() => {
        app.items[0] = 9;
      });
      act(() => {
        app.items.length = 2;
      });
      act(() => {
        delete app.user.avatar;
      });
      expect(seen).toEqual(['|false|1,2,3', 'a.png|false|1,2,3', 'a.png|true|1,2,3', 'a.png|true|9,2,3', 'a.png|true|9,2', '|true|9,2']);
    });

    it('a store is a proxy: the object it was given stays plain, and a part written in is stored as its object', () => {
      const initial = {user: {name: 'Ann'}};
      const app = createStore(initial);
      expect(app).not.toBe(initial);
      expect(isStore(app)).toBe(true);
      expect(isStore(app.user)).toBe(true);
      expect(isStore(initial)).toBe(false);
      expect(Object.getOwnPropertyDescriptor(initial, 'name')).toBeUndefined();
      expect(Object.getOwnPropertyDescriptor(initial.user, 'name').value).toBe('Ann'); // a data property, no getter
      expect(app.user).toBe(app.user); // one proxy per part
      app.copy = app.user; // a store part written in: its object, so both keys reach one part
      expect(initial.copy).toBe(initial.user);
      expect(app.copy).toBe(app.user);
      expect(createStore(app)).toBe(app);
    });

    it('an array method runs in one batch: its reader updates once, and pushed objects are store parts', () => {
      const app = createStore({items: []});
      let renders = 0;
      const Count = compiled('Count', () => {
        renders++;
        return React.createElement(Text, null, String(app.items.length));
      });
      act(() => {
        create(React.createElement(Count));
      });
      act(() => {
        app.items.push({done: false}, {done: false}, {done: false});
      });
      expect(renders).toBe(2);
      expect(isStore(app.items[0])).toBe(true);
      act(() => {
        app.items.sort(() => 0);
        app.items.reverse();
      });
      expect(renders).toBe(3);
    });

    it('a root list is refused: a store is an object', () => {
      expect(() => createStore([])).toThrow(/wrap the list/);
    });

    it('a snapshot changes identity when anything inside changes and shares what did not', () => {
      const app = createStore({todos: [{title: 'a', done: false}, {title: 'b', done: false}]});
      const first = snapshot(app.todos);
      expect(snapshot(app.todos)).toBe(first);
      expect(Object.isFrozen(first)).toBe(true);
      app.todos[1].done = true;
      const second = snapshot(app.todos);
      expect(second).not.toBe(first);
      expect(second[0]).toBe(first[0]); // unchanged item: same identity
      expect(second[1]).not.toBe(first[1]);
      expect(second[1].done).toBe(true);
      expect(snapshot(5)).toBe(5);
    });

    it('a snapshot read in a tracked render re-renders on any change inside the part', () => {
      const app = createStore({todos: [{title: 'a', done: false}]});
      let seen = null;
      const List = compiled('List', () => {
        seen = snapshot(app.todos);
        return null;
      });
      act(() => {
        create(React.createElement(List));
      });
      const before = seen;
      act(() => {
        app.todos[0].done = true;
      });
      expect(seen).not.toBe(before);
      expect(seen[0].done).toBe(true);
    });

    it('useLoomStore keeps one store for the component lifetime', () => {
      let stores = [];
      let renders = 0;
      const Form = compiled('Form', () => {
        renders++;
        const form = useLoomStore(() => ({draft: ''}));
        stores.push(form);
        return React.createElement(Text, null, form.draft);
      });
      let root;
      act(() => {
        root = create(React.createElement(Form));
      });
      act(() => {
        stores[0].draft = 'hi';
      });
      expect(renders).toBe(2);
      expect(stores[1]).toBe(stores[0]);
      expect(root.root.findByType(Text).props.children).toBe('hi');
    });

    it('rejects a value that is not a plain object', () => {
      expect(() => createStore(new Date())).toThrow(/plain object/);
      expect(() => createStore(3)).toThrow(/plain object/);
    });
  });

  it('runs a layout effect before passive effects, again on a signal change, and cleans it up', () => {
    const size = signal(1);
    const order = [];
    function Measure() {
      useLoomEffect(() => {
        order.push('effect ' + size.value);
      });
      useLoomLayoutEffect(() => {
        order.push('layout ' + size.value);
        return () => order.push('cleanup ' + size.peek());
      });
      return null;
    }
    let root;
    act(() => {
      root = create(React.createElement(Measure));
    });
    expect(order).toEqual(['layout 1', 'effect 1']);
    act(() => {
      size.value = 2;
    });
    expect(order.slice(2)).toEqual(['cleanup 2', 'layout 2', 'effect 2']);
    act(() => {
      root.unmount();
    });
    expect(order[order.length - 1]).toBe('cleanup 2');
  });

  it('a listener added once on mount reads the live value of a signal: no dependency array, no re-subscribe', () => {
    const enabled = signal(false);
    const seen = [];
    let emit = null;
    let subscriptions = 0;
    function Listener() {
      useLoomMount(() => {
        subscriptions++;
        emit = event => {
          if (enabled.value) {
            seen.push(event);
          }
        };
        return () => {
          emit = null;
        };
      });
      return null;
    }
    act(() => {
      create(React.createElement(Listener));
    });
    emit('a'); // disabled: ignored
    enabled.value = true;
    emit('b');
    expect(seen).toEqual(['b']);
    expect(subscriptions).toBe(1);
  });

  it('runs an effect after commit and re-runs it on a signal change', () => {
    const sig = signal(0);
    const seen = [];
    function Watch() {
      useLoomEffect(() => {
        seen.push(sig.value);
      });
      return null;
    }
    act(() => {
      create(React.createElement(Watch));
    });
    expect(seen).toEqual([0]);
    act(() => {
      sig.value = 1;
    });
    expect(seen).toEqual([0, 1]);
  });

  it('runs the effect cleanup on unmount', () => {
    const log = [];
    function Mounted() {
      useLoomMount(() => {
        log.push('mount');
        return () => log.push('unmount');
      });
      return null;
    }
    let root;
    act(() => {
      root = create(React.createElement(Mounted));
    });
    expect(log).toEqual(['mount']);
    act(() => {
      root.unmount();
    });
    expect(log).toEqual(['mount', 'unmount']);
  });

  it('survives StrictMode double-mounting', () => {
    const sig = signal(0);
    let runs = 0;
    let cleanups = 0;
    function Watch() {
      useLoomEffect(() => {
        sig.value;
        runs++;
        return () => {
          cleanups++;
        };
      });
      return null;
    }
    act(() => {
      create(React.createElement(React.StrictMode, null, React.createElement(Watch)));
    });
    expect(runs).toBe(2);
    expect(cleanups).toBe(1);
    act(() => {
      sig.value = 1;
    });
    expect(runs).toBe(3);
  });

  it('keeps a computed value across renders and sees the latest closure', () => {
    const base = signal(2);
    let factor = 3;
    let renders = 0;
    let compute = null;
    function Doubled() {
      renders++;
      const doubled = useLoomComputed(() => base.value * factor);
      compute = doubled;
      return React.createElement(Text, null, String(doubled.peek()));
    }
    act(() => {
      create(React.createElement(Doubled));
    });
    expect(compute.peek()).toBe(6);
    factor = 4;
    act(() => {
      base.value = 5;
    });
    // A computed read in render is a plain value read: it updates on the next render (or through
    // `useLoomValue(computed)`), which is the documented limit of phase 5b derivations.
    expect(compute.peek()).toBe(20);
    expect(renders).toBe(1);
  });

  it('forwards the native option to the signal', () => {
    let native = null;
    function Native() {
      const value = useLoomSignal(1, {native: true});
      native = value;
      return React.createElement(Text, null, String(value.peek()));
    }
    act(() => {
      create(React.createElement(Native));
    });
    expect(native.native).toBe(true);
    expect(typeof native.signalId).toBe('number');
  });

  it('keeps one signal for the life of the component', () => {
    let renders = 0;
    const seen = [];
    function Keep() {
      renders++;
      const value = useLoomSignal(1);
      seen.push(value);
      return null;
    }
    let root;
    act(() => {
      root = create(React.createElement(Keep));
    });
    act(() => {
      root.update(React.createElement(Keep));
    });
    expect(renders).toBe(2);
    expect(seen[0]).toBe(seen[1]);
    expect(seen[0].peek()).toBe(1);
    expect(computed(() => 1).peek()).toBe(1);
  });
});
