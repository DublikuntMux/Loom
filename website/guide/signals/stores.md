---
aside: false
---

# Stores

A store is a plain object whose every field, nested objects and lists included, is reactive. Use one for state with structure
(a signed-in user, a cart, a form, a list of items) and for global state shared across screens. This
page covers creating stores, reading and writing them, lists, and passing store data to other
components.

## Create one

```tsx
import {createStore} from 'react-native-loom';

export const app = createStore({
  user: {name: 'Ann', avatar: null as string | null},
  cart: {items: [] as CartItem[], coupon: ''},
  theme: 'light' as 'light' | 'dark',
});
```

A store made at module scope is global state: import it anywhere. Inside a component,
`useLoomStore` makes one that belongs to the component and lives as long as it does:

```tsx
const form = useLoomStore({email: '', password: '', submitting: false});
```

## Read and write it like an object

There are no setters, selectors or actions. You read fields and assign them:

```tsx
function Header() {
  return <Text>Hello, {app.user.name}</Text>;
}

function rename(name: string) {
  app.user.name = name;
}
```

Reads follow the same rules as signals ([Reading values](/guide/signals/reading)), one field at a
time:
- `app.user.name` inside a `Text` is a binding. Renaming the user updates that text and renders
  nothing.
- A read in a component's body subscribes the component to that field alone. A component that reads
  `app.theme` doesn't render when the cart changes.
- A read in a computed value or an effect is a dependency on that field.

Nested objects and arrays are reactive too, so `app.cart.items[0].qty` is tracked at every level.
Replacing an object (`app.user = {...}`) notifies everything that read through it.

## Adding and removing keys

Add and remove keys as on any object. The store sees every change, whatever its syntax:

```tsx
app.user.avatar = url;     // a new key
delete app.user.avatar;    // removed
app.tags[tag] = true;      // a computed key, new or not
```

A component that read `app.user.avatar` before it existed renders when it's added. One that lists
the keys (`Object.keys(app.tags)`, a spread, a `for...in`, `'b' in app.tags`) renders when a key is
added or removed.

::: tip Think of a receptionist
A store is a receptionist in front of your object. Every read and every write goes through the
desk, so nothing slips past: a new key, a deleted one, an element written by index. The receptionist
also keeps a list of who asked about what, and when something changes, calls only the people who
asked about it.
:::

<LoomDiagram name="storefields" />

## Lists

Change a list with its own methods. Each one notifies once:

```tsx
app.cart.items.push({id: 'a1', name: 'Tea', qty: 1});
app.cart.items.splice(index, 1);
app.cart.items.sort((a, b) => a.name.localeCompare(b.name));
app.cart.items[0] = replacement;          // replace one element
app.cart.items.length = 0;                // empty it
```

A method like `push` or `sort` writes several elements, and runs as one change: whatever read the
list updates once. The objects inside a list are reactive like any other, so
`app.cart.items[0].qty += 1` updates exactly what read that quantity.

A list is tracked as a whole. A component that maps over it renders again when the list changes
(an item added, removed, moved or replaced), and each item's own fields are tracked separately:

```tsx
function Cart() {
  return (
    <View>
      {app.cart.items.map(item => (
        <Row key={item.id} item={item} />
      ))}
    </View>
  );
}
```

The same goes for an object's keys: adding or removing one notifies whatever listed them, so
`Object.keys(app.tags)` in a component's body stays current.

## Passing store data to other components

Your own components receive the store itself. A child that reads `item.qty` updates when the
quantity changes, and nothing else does: not the parent, not the other rows. It can also write back
(`item.qty += 1`). The child's file needs nothing special: the plugin follows the store into it
through the prop ([How it finds Loom state](/guide/signals/compiler#how-it-finds-loom-state)), so a
field read in its `View` or `Text` is a binding with no render, and a read in its body renders only
the child.

::: tip Why a library needs a photo, not the object
A memoized row checks "is this the same object as last time?" A store object always is: it changes
inside, but keeps its identity. So handing a library the store is like showing someone the same
whiteboard and asking whether anything changed. They glance at the frame and say no. A snapshot is
a photo of the whiteboard. A new photo means something changed, and parts of the photo that didn't
change are the very same pieces as before.
:::

Components from libraries are different. A `FlatList`, a FlashList or a memoized row compares its
props by identity, and a store object keeps its identity when its contents change. So when you pass a
store object or array to a component imported from a package, the plugin passes a **snapshot**
instead: an immutable copy whose identity changes whenever anything inside it changes. Parts that
didn't change keep their identity, so the list updates only the rows that changed.

```tsx
<FlatList
  data={app.cart.items}
  renderItem={({item, index}) => <CartRow item={item} onAdd={() => app.cart.items[index].qty++} />}
/>
```

The plugin rewrites `data={app.cart.items}` to `data={snapshot(app.cart.items)}`, and the component
that renders the list renders again when anything in it changes. Call `snapshot` yourself where store
data leaves your app some other way, such as an argument to a library function. A snapshot is
read-only, and development builds freeze it so a write through it fails loudly. Write through the
store instead, as `onAdd` does above.

[LoomList](/guide/loomlist/) receives a snapshot the same way, and binds the rows that changed
natively.

## What a store holds

A store is a plain object; put a list inside it (`createStore({items: []})`), not at its root. Plain
objects and arrays inside it become reactive. Anything else (a `Date`, a `Map`, a class instance, a
function) is stored as a value: reading and replacing it are tracked, its insides are not.

`createStore` returns a proxy over the object you give it. The object itself stays plain, and
`Object.keys`, spreading and `JSON.stringify` see ordinary fields through the proxy. Keep using what
`createStore` returns: a write to the original object goes around the store, and nothing hears of
it. A nested object becomes a store part the first time it's read, so creating a store over a large
object costs nothing up front.

## Stores or signals?

They work together and follow the same rules. Choose by shape:
- A **signal** holds one value: a number, a string, a flag, or a whole object you replace at once
  (`user.value = await fetchUser()`).
- A **store** holds structure you change in place: fields, nested objects, lists you add to.

Signals are the cheaper primitive: a store field read goes through the proxy, a little more than a
signal's `.value`. That is nothing for a screen that reads a few hundred fields per
render. In a loop that reads the same field hundreds of thousands of times, copy it into a local
variable first.

## Debugging

DevTools lists each store with its current value, and every field that something reads appears as
a signal named by its path (`app.cart.items[0].qty`), with its observers and the views bound to it
([Debugging](/guide/signals/debugging)).
