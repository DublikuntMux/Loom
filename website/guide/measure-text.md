---
aside: false
---

# Measuring text

`measureText` gives the size a `<Text>` will have, synchronously and without rendering it. It uses the
same platform text layout that a mounted `Text` uses, so the answer matches the real layout.

```tsx
import {measureText} from 'react-native-loom';

const {width, height, truncated} = measureText(message, {fontSize: 17, lineHeight: 22}, {
  width: 200, // where the text wraps; omit for one line
  numberOfLines: 2, // optional limit, like Text's numberOfLines
});
```

- `truncated` is true when `numberOfLines` cut the text short. Use it to decide on a "Show more"
  button before the text renders.
- Use it for exact row heights in chat and masonry lists, so rows don't jump when they mount.
- `style` takes the text styles `Text` takes (font, size, line height, letter spacing, weight).
- Call it after the app has started (in a component, an effect or an event). Before the first
  render, it throws and says so.
- Bad arguments throw a `TypeError` that names the argument and the value it got.

It needs the Loom JS renderer. It works on iOS today; Android is coming.
