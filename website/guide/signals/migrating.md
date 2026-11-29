---
aside: false
---

# Migrating a screen

This page takes a screen written with React state and moves it to Loom state one step at a time.
Each step works on its own, so you can stop anywhere.

## The starting point

```tsx
function Checkout() {
  const [items, setItems] = useState<Item[]>([]);
  const [coupon, setCoupon] = useState('');
  const total = items.reduce((sum, i) => sum + i.price * i.qty, 0);

  return (
    <View>
      <FlatList data={items} renderItem={({item, index}) => (
        <CartRow item={item} onAdd={() =>
          setItems(list => list.map((i, n) => (n === index ? {...i, qty: i.qty + 1} : i)))}
        />
      )} />
      <TextInput value={coupon} onChangeText={setCoupon} />
      <Text>Total: {total.toFixed(2)}</Text>
    </View>
  );
}
```

Every key press in the coupon field and every quantity change renders `Checkout`, the list and the
total.

## Step 1: the coupon field

Text typed into a field is the classic value that changes often. Move it to a signal:

```tsx
const coupon = useLoomSignal('');
// ...
<TextInput value={coupon.value} onChangeText={text => (coupon.value = text)} />
```

`TextInput` isn't a `View` or `Text`, so reading `coupon.value` in its props is a read in the body,
and `Checkout` still renders on each key press. To stop that, give the field its own small component,
so that only the field renders:

```tsx
function CouponField({coupon}: {coupon: Signal<string>}) {
  return <TextInput value={coupon.value} onChangeText={text => (coupon.value = text)} />;
}
```

## Step 2: the cart as a store

The cart is structured state that changes in place. Make it a store:

```tsx
const cart = useLoomStore({items: [] as Item[]});
const total = useLoomComputed(() => cart.items.reduce((sum, i) => sum + i.price * i.qty, 0));
```

The total is now a computed value, and it is shown in a `Text`, so it is a binding:

```tsx
<Text>Total: {total.value.toFixed(2)}</Text>
```

Adding to a quantity is an assignment. There is no copying and no mapping over the list:

```tsx
<CartRow item={item} onAdd={() => cart.items[index].qty++} />
```

The write goes through `cart`, not through `item`: the list hands rows a read-only snapshot of each
item (next step).

## Step 3: the list

`FlatList` comes from a package, so the plugin passes it a snapshot of `cart.items`. The list updates
the rows that changed, and `Checkout` renders when the list changes. That is the same work as before,
but only when the list really changed: typing in the coupon field no longer touches it.

To take scrolling off the JavaScript thread, switch to [LoomList](/guide/loomlist/). A quantity change
still hands it a new snapshot, but LoomList sends only the changed field to native, which updates
that row's text. No row renders, and scrolling runs no JavaScript:

```tsx
<LoomList
  data={cart.items}
  keyExtractor={i => i.id}
  renderItem={({item, index}) => <CartRow item={item} onAdd={() => cart.items[index].qty++} />}
/>
```

## The result

| Change | Before | After |
|---|---|---|
| A key press in the coupon field | `Checkout`, the list and the total render | `CouponField` renders |
| One quantity +1 | `Checkout`, the list and the total render | `Checkout` renders for the new list snapshot; with LoomList, the row is bound natively |
| The total | recomputed on every render | recomputed when an item changes |
