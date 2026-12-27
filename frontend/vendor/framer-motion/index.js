import {
  Fragment,
  createContext,
  createElement,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

/*
 * Offline stand-in for the published `framer-motion` package (see README.md).
 * `motion.<tag>` drives entrance (`initial` -> `animate`), `whileHover`, `whileTap` and `whileFocus`
 * with CSS transitions whose easing curves approximate spring physics, so the interface glides and
 * settles instead of snapping. Visitors who prefer reduced motion get no movement (transform keys are
 * dropped) and only short fades.
 */

const configValues = new Map();

function configFor(reducedMotion) {
  if (!configValues.has(reducedMotion)) configValues.set(reducedMotion, { reducedMotion });
  return configValues.get(reducedMotion);
}

const MotionConfigContext = createContext(configFor("never"));

export function MotionConfig({ children, reducedMotion = "never" }) {
  return createElement(MotionConfigContext.Provider, { value: configFor(reducedMotion) }, children);
}

// --- reduced motion ------------------------------------------------------------------------

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function hasMatchMedia() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function";
}

function readReducedMotion() {
  return hasMatchMedia() ? window.matchMedia(REDUCED_MOTION_QUERY).matches : false;
}

function subscribeToReducedMotion(onChange) {
  if (!hasMatchMedia()) return () => undefined;
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function useReducedMotion() {
  const { reducedMotion } = useContext(MotionConfigContext);
  const prefersReduced = useSyncExternalStore(subscribeToReducedMotion, readReducedMotion, () => false);

  if (reducedMotion === "always") return true;
  if (reducedMotion === "never") return false;
  return prefersReduced;
}

// --- transitions ---------------------------------------------------------------------------

const TRANSFORM_KEYS = ["x", "y", "scale", "scaleX", "scaleY", "rotate"];
const TRANSFORM_DEFAULTS = { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotate: 0 };
const TARGET_META_KEYS = new Set(["transition", "transitionEnd"]);

const NAMED_EASES = {
  linear: "linear",
  ease: "ease",
  easeIn: "cubic-bezier(0.4, 0, 1, 1)",
  easeOut: "cubic-bezier(0, 0, 0.2, 1)",
  easeInOut: "cubic-bezier(0.4, 0, 0.2, 1)",
  circOut: "cubic-bezier(0, 0.55, 0.45, 1)",
  backOut: "cubic-bezier(0.34, 1.56, 0.64, 1)",
};

const ENTRANCE_SPRING = { type: "spring", stiffness: 120, damping: 17 };
const INTERACTION_SPRING = { type: "spring", stiffness: 420, damping: 26 };
const REDUCED_FADE = { type: "tween", duration: 0.18, ease: "easeOut" };

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function easeToCss(ease) {
  if (Array.isArray(ease) && ease.length === 4) return `cubic-bezier(${ease.join(", ")})`;
  if (typeof ease === "string") return NAMED_EASES[ease] ?? (ease.includes("(") ? ease : NAMED_EASES.easeOut);
  return NAMED_EASES.easeOut;
}

/** Maps spring parameters to a duration and a bezier whose overshoot matches the damping ratio. */
function springToCss(config) {
  let duration;
  let dampingRatio;
  if (config.duration !== undefined) {
    duration = config.duration;
    dampingRatio = clamp(1 - (config.bounce ?? 0.25), 0.1, 1);
  } else {
    const mass = config.mass ?? 1;
    const stiffness = config.stiffness ?? 100;
    const damping = config.damping ?? 10;
    dampingRatio = damping / (2 * Math.sqrt(stiffness * mass));
    duration = clamp((8 * mass) / damping, 0.2, 1.4);
  }
  const overshoot = dampingRatio < 1 ? Math.exp((-Math.PI * dampingRatio) / Math.sqrt(1 - dampingRatio * dampingRatio)) : 0;
  const ease =
    overshoot < 0.005
      ? "cubic-bezier(0.22, 1, 0.36, 1)"
      : `cubic-bezier(0.34, ${Math.min(1 + 5.6 * overshoot, 2.2).toFixed(2)}, 0.64, 1)`;
  return { duration, ease };
}

function resolveTransition(config) {
  const spec = config ?? {};
  const delay = spec.delay ?? 0;
  const physics = spec.stiffness !== undefined || spec.damping !== undefined || spec.bounce !== undefined;
  const isTween = spec.type === "tween" || (spec.type === undefined && !physics && (spec.duration !== undefined || spec.ease !== undefined));
  if (isTween) return { duration: spec.duration ?? 0.3, ease: easeToCss(spec.ease), delay };
  return { ...springToCss(spec), delay };
}

// --- targets -> inline style ---------------------------------------------------------------

function resolveTarget(value, variants, custom) {
  if (!value || value === true) return null;
  if (typeof value === "string" || Array.isArray(value)) {
    const merged = {};
    for (const label of Array.isArray(value) ? value : [value]) {
      const variant = variants?.[label];
      Object.assign(merged, typeof variant === "function" ? variant(custom) : variant);
    }
    return merged;
  }
  return value;
}

function withoutTransforms(target) {
  if (!target) return target;
  const kept = {};
  for (const [key, value] of Object.entries(target)) {
    if (!TRANSFORM_KEYS.includes(key)) kept[key] = value;
  }
  return kept;
}

function toLength(value) {
  return typeof value === "number" ? `${value}px` : value;
}

function toAngle(value) {
  return typeof value === "number" ? `${value}deg` : value;
}

function toTransform(values, keys) {
  if (keys.length === 0) return undefined;
  const read = (key) => values[key] ?? TRANSFORM_DEFAULTS[key];
  const parts = [];
  if (keys.includes("x") || keys.includes("y")) parts.push(`translate3d(${toLength(read("x"))}, ${toLength(read("y"))}, 0)`);
  if (keys.includes("rotate")) parts.push(`rotate(${toAngle(read("rotate"))})`);
  if (keys.includes("scale")) parts.push(`scale(${read("scale")})`);
  if (keys.includes("scaleX")) parts.push(`scaleX(${read("scaleX")})`);
  if (keys.includes("scaleY")) parts.push(`scaleY(${read("scaleY")})`);
  return parts.join(" ");
}

function toStyle(values, transformKeys) {
  const style = {};
  for (const [key, value] of Object.entries(values)) {
    if (!TARGET_META_KEYS.has(key) && !TRANSFORM_KEYS.includes(key)) style[key] = value;
  }
  const transform = toTransform(values, transformKeys);
  if (transform) style.transform = transform;
  return style;
}

/** Every property any state animates, so transitions and transform lists stay stable across states. */
function collectKeys(targets) {
  const properties = new Set();
  const transforms = new Set();
  for (const target of targets) {
    if (!target) continue;
    for (const key of Object.keys(target)) {
      if (TARGET_META_KEYS.has(key)) continue;
      if (TRANSFORM_KEYS.includes(key)) transforms.add(key);
      else properties.add(key);
    }
  }
  return { properties: [...properties], transformKeys: TRANSFORM_KEYS.filter((key) => transforms.has(key)) };
}

function toCssProperty(key) {
  return key.startsWith("--") ? key : key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function toTransitionCss(properties, transformKeys, { duration, ease, delay }) {
  const names = properties.map(toCssProperty);
  if (transformKeys.length > 0) names.unshift("transform");
  if (names.length === 0) return undefined;
  return names.map((name) => `${name} ${duration}s ${ease} ${delay}s`).join(", ");
}

// --- motion components ---------------------------------------------------------------------

const MOTION_ONLY_PROPS = new Set([
  "initial",
  "animate",
  "exit",
  "transition",
  "variants",
  "custom",
  "inherit",
  "whileHover",
  "whileTap",
  "whileFocus",
  "whileInView",
  "whileDrag",
  "viewport",
  "layout",
  "layoutId",
  "layoutDependency",
  "onAnimationComplete",
]);

const components = new Map();

function motionComponent(tag) {
  const Component = forwardRef(function MotionComponent(props, forwardedRef) {
    const { initial, animate, whileHover, whileTap, whileFocus, variants, custom, transition, style } = props;
    const reduced = useReducedMotion();
    const nodeRef = useRef(null);

    const resolve = (value) => {
      const target = resolveTarget(value, variants, custom);
      return reduced ? withoutTransforms(target) : target;
    };
    const initialTarget = initial === false ? null : resolve(initial);
    const animateTarget = resolve(animate);
    const hoverTarget = resolve(whileHover);
    const tapTarget = resolve(whileTap);
    const focusTarget = resolve(whileFocus);

    const hasEntrance = initialTarget !== null;
    const [phase, setPhase] = useState(hasEntrance ? "initial" : "animate");
    const [settled, setSettled] = useState(!hasEntrance);
    const [hovered, setHovered] = useState(false);
    const [pressed, setPressed] = useState(false);
    const [focused, setFocused] = useState(false);

    const setRef = useCallback(
      (node) => {
        nodeRef.current = node;
        if (typeof forwardedRef === "function") forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      },
      [forwardedRef],
    );

    // Commit the starting style first so the browser has something to animate from.
    useLayoutEffect(() => {
      if (phase !== "initial") return;
      nodeRef.current?.getBoundingClientRect();
      setPhase("animate");
    }, [phase]);

    const base = (phase === "initial" ? initialTarget : (animateTarget ?? initialTarget)) ?? {};
    const active = {
      ...base,
      ...(focused ? focusTarget : null),
      ...(hovered ? hoverTarget : null),
      ...(pressed ? tapTarget : null),
    };
    const { properties, transformKeys } = collectKeys([initialTarget, animateTarget, hoverTarget, tapTarget, focusTarget]);

    const interactive = Boolean(hoverTarget || tapTarget || focusTarget);
    const entranceSource = base.transition ?? transition ?? ENTRANCE_SPRING;
    let source;
    let keepDelay = true;
    if (reduced) {
      source = REDUCED_FADE;
    } else if (pressed && tapTarget) {
      source = tapTarget.transition ?? INTERACTION_SPRING;
    } else if (hovered && hoverTarget) {
      source = hoverTarget.transition ?? INTERACTION_SPRING;
    } else if (focused && focusTarget) {
      source = focusTarget.transition ?? INTERACTION_SPRING;
    } else if (!settled) {
      source = entranceSource;
    } else {
      // After the entrance has played, returning to rest must not wait out the entrance delay.
      source = base.transition ?? transition ?? (interactive ? INTERACTION_SPRING : ENTRANCE_SPRING);
      keepDelay = false;
    }
    const resolved = resolveTransition(source);
    if (!keepDelay || reduced) resolved.delay = 0;

    const entranceTiming = resolveTransition(entranceSource);
    const entranceMs = Math.round((entranceTiming.duration + entranceTiming.delay) * 1000) + 80;
    useEffect(() => {
      if (settled || phase !== "animate") return undefined;
      const timer = setTimeout(() => setSettled(true), entranceMs);
      return () => clearTimeout(timer);
    }, [settled, phase, entranceMs]);

    const domProps = {};
    for (const key of Object.keys(props)) {
      if (!MOTION_ONLY_PROPS.has(key) && key !== "style") domProps[key] = props[key];
    }

    const handlers = {};
    if (hoverTarget || tapTarget) {
      handlers.onPointerEnter = (event) => {
        props.onPointerEnter?.(event);
        if (hoverTarget && event.pointerType !== "touch") {
          setSettled(true);
          setHovered(true);
        }
      };
      handlers.onPointerLeave = (event) => {
        props.onPointerLeave?.(event);
        setHovered(false);
        setPressed(false);
      };
    }
    if (tapTarget) {
      handlers.onPointerDown = (event) => {
        props.onPointerDown?.(event);
        setSettled(true);
        setPressed(true);
      };
      handlers.onPointerUp = (event) => {
        props.onPointerUp?.(event);
        setPressed(false);
      };
      handlers.onPointerCancel = (event) => {
        props.onPointerCancel?.(event);
        setPressed(false);
      };
    }
    if (focusTarget) {
      handlers.onFocus = (event) => {
        props.onFocus?.(event);
        setSettled(true);
        setFocused(true);
      };
      handlers.onBlur = (event) => {
        props.onBlur?.(event);
        setFocused(false);
      };
    }

    const transitionCss = toTransitionCss(properties, transformKeys, resolved);
    const motionStyle = { ...style, ...toStyle(active, transformKeys), ...(transitionCss ? { transition: transitionCss } : null) };

    return createElement(tag, {
      ...domProps,
      ...handlers,
      style: Object.keys(motionStyle).length > 0 ? motionStyle : undefined,
      ref: setRef,
    });
  });
  Component.displayName = `motion.${tag}`;
  return Component;
}

export const motion = new Proxy(
  {},
  {
    get(_target, tag) {
      if (typeof tag !== "string") return undefined;
      if (!components.has(tag)) components.set(tag, motionComponent(tag));
      return components.get(tag);
    },
  },
);

export function AnimatePresence({ children }) {
  return createElement(Fragment, null, children);
}
