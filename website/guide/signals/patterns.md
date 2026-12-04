---
aside: false
---

# Patterns

Recipes for the situations that come up in most apps. Each one shows the shape of the code and says
what updates when the state changes.

## Global state

Make the state once, at module scope, and import it where you need it. There is no provider, no
selector and no subscription code:

```ts
// state/session.ts
import {computed, createStore} from 'react-native-loom';

export const session = createStore({
  user: null as User | null,
  token: '',
});

export const signedIn = computed(() => session.user != null);

export async function signIn(email: string, password: string) {
  const result = await api.signIn(email, password);
  session.user = result.user;
  session.token = result.token;
}
```

```tsx
function Root() {
  return signedIn.value ? <Home /> : <SignIn />;
}

function Greeting() {
  return <Text>Hello, {session.user?.name}</Text>;
}
```

`Root` renders when the user signs in or out, and only then. `Greeting`'s text is a binding, so a name
change updates it with no render. Any code can change the state, including a push notification handler
or a background fetch.

## State for one screen

State that belongs to one screen goes in the screen's component:

```tsx
function Search() {
  const query = useLoomSignal('');
  const results = useLoomStore({items: [] as Result[], loading: false});
  // ...
}
```

It is created when the screen mounts and dropped when it unmounts, like `useState`.

## Forms

A `TextInput` isn't a `View` or `Text`, so reading a value into its props is a body read: the
component renders on each key press. Keep that render small by giving each field its own component,
and show derived values (a character count, a validation message) in a `Text`, where they are bound:

```tsx
function EmailField({form}: {form: {email: string}}) {
  return <TextInput value={form.email} onChangeText={text => (form.email = text)} />;
}

function SignUp() {
  const form = useLoomStore({email: '', password: ''});
  const valid = useLoomComputed(() => /.+@.+/.test(form.email) && form.password.length >= 8);
  return (
    <View>
      <EmailField form={form} />
      <PasswordField form={form} />
      <Text>{form.email.length} / 254</Text>
      <Button title="Create account" disabled={!valid.value} onPress={() => submit(form)} />
    </View>
  );
}
```

A key press renders `EmailField` only. The character count updates without a render. `SignUp` renders
when `valid` changes, because `Button` isn't a `View` or `Text`.

## Lists

For a `FlatList` or FlashList, keep the items in a store and pass the array. The list receives a
snapshot and updates the rows that changed ([Stores](/guide/signals/stores#passing-store-data-to-other-components)).

For lists that should scroll with no JavaScript at all, use [LoomList](/guide/loomlist/). Its rows can
hold their own state per item, and that state survives scrolling ([Rows and state](/guide/loomlist/rows)).

## Frequent updates

A timer, a download progress callback or a WebSocket can write many times a second. Each write updates
only the views bound to it:

```tsx
function Upload({task}: {task: UploadTask}) {
  const progress = useLoomSignal(0);
  useLoomMount(() => task.onProgress(p => (progress.value = p)));
  return (
    <View>
      <View style={{height: 4, width: `${progress.value * 100}%`, backgroundColor: '#0a7ea4'}} />
      <Text>{Math.round(progress.value * 100)}%</Text>
    </View>
  );
}
```

For values that change every frame, mark the signal `native` so each write skips the JavaScript commit
and native patches the views ([Native updates](/guide/signals/native)).

## Animations and gestures

Continuous animation and gesture-driven motion belong on the UI thread, which is what
[Reanimated](/guide/reanimated) is for. Use Loom state for the state the animation starts from and
ends at (open or closed, the selected tab), and for values shown in text.

## Context

Put a signal or a store in context to share it down a tree. The context value is the same object for
the component's whole life, so consumers never render because the context changed; they update
through the reads they make:

```tsx
const ThemeContext = createContext(signal<'light' | 'dark'>('light'));

function Label({children}: {children: string}) {
  const theme = useContext(ThemeContext);
  return <Text style={{color: theme.value === 'dark' ? '#fff' : '#111'}}>{children}</Text>;
}
```

`Label`'s color is a binding: changing the theme updates every label's color with no render.

## Persisting state

Save state with an effect, and restore it when you create the store:

```ts
export const settings = createStore(JSON.parse(storage.getString('settings') ?? '{"theme":"light"}'));

effect(() => {
  storage.set('settings', JSON.stringify(settings));
});
```

`JSON.stringify` reads every field, so the effect runs after any change to the settings.

## Hidden screens

Inside `<Activity mode="hidden">` (or a suspended boundary), Loom holds the signal writes that would
re-render or commit a hidden view. When the subtree shows again, each view gets its latest value in
one write. Signals that update natively keep updating, since they cost no commit.

## Filtering what's typed

`textCase` and `allowedCharacters` filter typed and pasted text natively, before it shows. JavaScript
only hears the result, so a signal `value` never has to undo a keystroke:

```tsx
<TextInput value={code} onChangeText={t => (code.value = t)} textCase="upper" allowedCharacters="alphanumeric" maxLength={6} />
```

`textCase` is `'upper'` or `'lower'`; `allowedCharacters` is `'digits'`, `'letters'` or
`'alphanumeric'`. It works on iOS today; Android is coming.

::: tip TypeScript
Loom's additions to React Native's types are opt-in. Add them in `tsconfig.json`:
`"compilerOptions": {"types": ["react-native-loom/props"]}` (keep the other entries you list there).
Without it, React Native's types stay as they are.
:::
