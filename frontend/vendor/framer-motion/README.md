# Offline `framer-motion` stand-in

`frontend/package.json` points `framer-motion` at this folder (`"file:./vendor/framer-motion"`) because the
public npm registry was not reachable from the machine this scaffold was built on (the corporate proxy
blocks it, and the `framer-motion` tarball was not in the local npm cache).

It implements only the API-compatible surface the app imports, and it really animates:

- `MotionConfig` — `reducedMotion="user" | "always" | "never"`.
- `motion.<tag>` — drives `initial` → `animate` entrances, `whileHover`, `whileTap` and `whileFocus` with CSS
  transitions. `transition` accepts `type: "spring"` (`stiffness`/`damping`/`mass`, or `duration` + `bounce`) and
  `type: "tween"` (`duration`/`ease`), plus `delay` for staggered entrances. Spring parameters are mapped to a
  duration and an overshooting cubic-bezier, so elements glide in and settle instead of snapping.
  Targets may use `x`, `y`, `scale`, `scaleX`, `scaleY`, `rotate`, `opacity` or any camelCase CSS property
  (for example `boxShadow`), as objects or as `variants` labels.
- Reduced motion — when `MotionConfig reducedMotion="user"` meets `(prefers-reduced-motion: reduce)` (or
  `reducedMotion="always"`), transform keys are dropped and the remaining values only cross-fade for 0.18s.
- `AnimatePresence` — renders its children (no exit animations).
- `useReducedMotion`.

Not implemented: gestures beyond hover/tap/focus, drag, layout animations, `whileInView`, exit animations,
per-property transitions, and parent-to-child variant propagation (stagger with `transition.delay` instead).
Ambient aurora motion is plain CSS keyframes in `src/theme/glass.css`.

## Switching to the real package

With registry access (corporate VPN / Artifactory):

1. In `frontend/package.json` change `"framer-motion": "file:./vendor/framer-motion"` to a published range, e.g. `"^12.0.0"`.
2. `rm -rf frontend/vendor frontend/node_modules frontend/package-lock.json && cd frontend && npm install`
3. `npm test -- --run && npx tsc --noEmit`

No source changes are needed: every file imports from `"framer-motion"` and uses only the subset above.
