import type { ComponentPropsWithoutRef, ForwardRefExoticComponent, JSX, ReactNode } from "react";

export type MotionEase = "linear" | "ease" | "easeIn" | "easeOut" | "easeInOut" | "circOut" | "backOut" | (string & {}) | number[];

export interface MotionTransition {
  type?: "spring" | "tween" | "inertia";
  /** Seconds. With `type: "spring"` this is the settle time and `bounce` sets the overshoot. */
  duration?: number;
  /** Seconds to wait before the animation starts (entrance only once the element has settled). */
  delay?: number;
  ease?: MotionEase;
  stiffness?: number;
  damping?: number;
  mass?: number;
  /** 0 (no overshoot) to 1 (very bouncy). */
  bounce?: number;
}

/** Animatable values: transform shorthands (`x`, `y`, `scale`, `rotate`) plus any CSS property in camelCase. */
export interface MotionValues {
  x?: number | string;
  y?: number | string;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  rotate?: number | string;
  opacity?: number;
  transition?: MotionTransition;
  [cssProperty: string]: string | number | MotionTransition | undefined;
}

export type MotionVariantLabel = string | string[];
export type MotionTarget = MotionValues | MotionVariantLabel;

export interface MotionProps {
  /** Starting values for the entrance animation; `false` renders `animate` straight away. */
  initial?: MotionTarget | boolean;
  animate?: MotionTarget;
  exit?: MotionTarget;
  transition?: MotionTransition;
  variants?: Record<string, MotionValues | ((custom: unknown) => MotionValues)>;
  custom?: unknown;
  inherit?: boolean;
  whileHover?: MotionTarget;
  whileTap?: MotionTarget;
  whileFocus?: MotionTarget;
  whileInView?: unknown;
  whileDrag?: unknown;
  viewport?: unknown;
  layout?: boolean | "position" | "size" | "preserve-aspect";
  layoutId?: string;
  layoutDependency?: unknown;
  onAnimationComplete?: (definition: unknown) => void;
}

export type HTMLMotionProps<Tag extends keyof JSX.IntrinsicElements> = ComponentPropsWithoutRef<Tag> & MotionProps;

export type ReducedMotionConfig = "user" | "always" | "never";

export interface MotionConfigProps {
  children?: ReactNode;
  reducedMotion?: ReducedMotionConfig;
  transition?: unknown;
}

export declare function MotionConfig(props: MotionConfigProps): JSX.Element;

export declare const motion: {
  [Tag in keyof JSX.IntrinsicElements]: ForwardRefExoticComponent<HTMLMotionProps<Tag>>;
};

export interface AnimatePresenceProps {
  children?: ReactNode;
  initial?: boolean;
  mode?: "sync" | "wait" | "popLayout";
}

export declare function AnimatePresence(props: AnimatePresenceProps): JSX.Element;

export declare function useReducedMotion(): boolean;
