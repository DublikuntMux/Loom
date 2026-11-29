---
aside: false
---

# Stores

A store is a plain object or array where every field is reactive. Use one for state with structure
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

A store's fields are the keys its objects have. Each field is a getter and a setter on the object
itself, which is what makes reads cheap, and it is also why a brand-new key can't be noticed by a plain
assignment. Add and remove keys explicitly:

```tsx
import {setKey, deleteKey} from 'react-native-loom';

setKey(app.user, 'avatar', url);   // a new key, tracked from now on
deleteKey(app.user, 'avatar');     // removed; whatever read app.user hears of it
```

`setKey` on a key that already exists is the same as assigning it. A plain `app.user.avatar = url`
for a key that doesn't exist yet adds an ordinary property that nothing tracks, and so does `delete`.
Development builds catch both and warn with the call to use instead.

<LoomDiagram name="storefields" />

## Lists

Change a list with its own methods. Each one notifies once:

```tsx
app.cart.items.push({id: 'a1', name: 'Tea', qty: 1});
app.cart.items.splice(index, 1);
app.cart.items.sort((a, b) => a.name.localeCompare(b.name));
setKey(app.cart.items, 0, replacement);   // replace one element
```

Writing an element by index (`items[0] = x`) or setting `length` isn't noticed: use `setKey` or
`splice`. Development builds warn when you do. The objects inside a list are reactive like any
other, so `app.cart.items[0].qty += 1` updates exactly what read that quantity.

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

The same goes for an object's keys: `setKey` and `deleteKey` notify whatever read the object through
its field, so `Object.keys(app.tags)` in a component's body stays current.

## Passing store data to other components

Your own components receive the store itself. A child that reads `item.qty` renders again when the
quantity changes, and nothing else does: not the parent, not the other rows. It can also write back
(`item.qty += 1`). The child's file has to be compiled by the plugin, which it is if it imports
anything from `react-native-loom`, a type included ([The compiler](/guide/signals/compiler#which-files-it-compiles)).

A field read in a `View` or `Text` becomes a binding with no render when the plugin can see that the
object is a store: it was created in that file or imported from your own module. Through a prop, the
plugin can't know, so the child renders instead. Both are correct; the binding is cheaper.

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

The plugin rewrites `data={app.cart.items}` to `data={snapshot(app.cart.items)}`, and `Cart`
renders again when anything in the list changes. You can call `snapshot` yourself where the plugin
can't see the store (a store passed in props, for example). A snapshot is read-only, and development
builds freeze it so a write through it fails loudly. Write through the store instead, as `onAdd`
does above.

[LoomList](/guide/loomlist/) receives a snapshot the same way, and binds the rows that changed
natively.

## What a store holds

A store is a plain object; put a list inside it (`createStore({items: []})`), not at its root. Plain
objects and arrays inside it become reactive. Anything else (a `Date`, a `Map`, a class instance, a
function) is stored as a value: reading and replacing it are tracked, its insides are not.

`createStore` turns the object you give it into the store in place: its fields become getters and
setters, so `Object.keys`, spreading and `JSON.stringify` still see ordinary fields. Keep using the
object `createStore` returns. In development builds it is a proxy around your object that checks how
you use it; in release builds it is the object itself.

## Stores or signals?

They work together and follow the same rules. Choose by shape:
- A **signal** holds one value: a number, a string, a flag, or a whole object you replace at once
  (`user.value = await fetchUser()`).
- A **store** holds structure you change in place: fields, nested objects, lists you add to.

Signals are the cheaper primitive, but not by much. On the slowest phone Loom is tested on, a store
field read is one getter call: about one microsecond, and two when something tracks it, against a
quarter and one microsecond for a signal. That is nothing for a screen that reads a few hundred
fields per render. For a loop that reads a field hundreds of thousands of times, copy it into a local
variable.

## Debugging

DevTools lists each store with its current value, and every field that something reads appears as
a signal named by its path (`app.cart.items[0].qty`), with its observers and the views bound to it
([Debugging](/guide/signals/debugging)).
