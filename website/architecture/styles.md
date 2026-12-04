# State and conditional styles

Three style features change a view's props without a React render: state keys such as `':pressed'`,
the `when` style, and style math such as `calc()` and `env()`. The first two share one mechanism in the
renderer, the node's query, which overrides keys React wrote. Style math resolves lengths before Yoga
sees them.

## The query

A node whose props hold `when` or a state key gets a `LoomQueryState` (`Node::query`). It keeps the
entries and the keys they override now. When React writes a key an active entry overrides,
`mergeQueryProps` diverts the write: the React value is kept as the baseline, and the override stays on
screen. When the entry stops matching, the baseline comes back. Until JavaScript first sends `when` or
a state key, no node has a query and nothing is checked.

## State keys

The platform sets event states natively, from its touch, hover and focus handlers, through
`LoomRenderer::setInteraction`:

- **`Pressed`** and **`Hovered`** apply to the view and every ancestor that declares them;
- **`Focused`** applies to the view, with **`FocusWithin`** on its ancestors;
- **`PlaceholderShown`** and **`Stuck`** apply to the view itself.

`Checked`, `Selected` and `Disabled` are read from the node's own accessibility props. States apply in a
fixed order, later winning. A change to a declared style commits through the override path, with no
render, and `transition` animates it. A view no Loom surface mounted, or a state no style declares,
costs the handler one load.

## `when`

`when` entries match the parent's laid-out content size, so they resolve after layout, inside the same
commit:

```
layoutTree()
resolveQueries()      entries that now match differently change props
  └─ prepare and lay out again, at most two rounds
```

Two rounds settle a change that moves the parent itself; a third would only flip back and forth. The
result is in the same frame as the layout. Entries can also name `colorScheme` and `reduceMotion`,
device conditions the platform (or JavaScript) stores process-wide and queries read when they resolve.

## Style math

A length string (`'50vw'`, `'calc(100vh - env(safe-area-inset-top))'`, `'max(env(...), 12)'`) is parsed
once, cached by its text, and resolved against the surface's viewport and the window's env values. A
top-level percent that Yoga can take stays a Yoga percent, with its bounds. Each parsed value records
what it reads, as dependency bits, so when the viewport, the safe area or the keyboard changes, only the
nodes reading that value are styled again (`restyleEnv`) and laid out.

The platform starts reporting changes only once a style has used `env()` or a viewport unit, and starts
tracking the keyboard only once a style reads `keyboard-inset-height`.

Code: `react/renderer/loom/core/LoomInteraction.h`, `LoomStyleMath.h`, and `LoomRendererQueries.cpp`.
