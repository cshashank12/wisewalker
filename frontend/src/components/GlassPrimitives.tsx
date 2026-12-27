import { Footprints, Gamepad2, Gauge, LogOut, Sun, TrendingDown, Zap, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import { MotionConfig, motion, type HTMLMotionProps } from "framer-motion";

function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}

const CARD_LIFT_SHADOW = "0 18px 42px rgba(15, 23, 42, 0.14)";
const CTA_LIFT_SHADOW = "0 16px 32px rgba(2, 132, 199, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.35)";
const SECONDARY_LIFT_SHADOW = "0 12px 26px rgba(15, 23, 42, 0.14)";

export interface AuroraShellProps {
  children: ReactNode;
  className?: string;
}

/** Full-viewport daylight canvas with three drifting orbs; motion inside follows the visitor's reduced-motion setting. */
export function AuroraShell({ children, className }: AuroraShellProps) {
  return (
    <MotionConfig reducedMotion="user">
      <div className={cx("aurora-shell", className)}>
        <div className="aurora-canvas" aria-hidden="true">
          <span className="aurora-orb aurora-orb--emerald" />
          <span className="aurora-orb aurora-orb--sky" />
          <span className="aurora-orb aurora-orb--sun" />
        </div>
        <div className="aurora-content">{children}</div>
      </div>
    </MotionConfig>
  );
}

export interface GlassCardProps extends HTMLMotionProps<"div"> {
  /** Lifts the card on hover; use for cards that can be pressed or opened. */
  interactive?: boolean;
  /** Seconds to wait before the entrance, for staggering a row of cards. */
  delay?: number;
}

export function GlassCard({ className, interactive = false, delay = 0, children, ...rest }: GlassCardProps) {
  return (
    <motion.div
      className={cx("glass-panel glass-card", className)}
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 150, damping: 17, delay }}
      whileHover={interactive ? { y: -4, boxShadow: CARD_LIFT_SHADOW } : undefined}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

export interface GlassButtonProps extends HTMLMotionProps<"button"> {
  variant?: "primary" | "secondary";
}

export function GlassButton({ variant = "primary", type = "button", className, disabled, children, ...rest }: GlassButtonProps) {
  const secondary = variant === "secondary";
  return (
    <motion.button
      type={type}
      disabled={disabled}
      className={cx("glass-btn", secondary ? "glass-btn-secondary" : "glass-cta", className)}
      whileHover={disabled ? undefined : { y: -2, scale: 1.03, boxShadow: secondary ? SECONDARY_LIFT_SHADOW : CTA_LIFT_SHADOW }}
      whileTap={disabled ? undefined : { scale: 0.97 }}
      {...rest}
    >
      {children}
    </motion.button>
  );
}

const NAV_LINKS: { to: string; label: string; Icon: LucideIcon }[] = [
  { to: "/today", label: "Today", Icon: Sun },
  { to: "/pace", label: "Pace Studio", Icon: Gauge },
  { to: "/moves", label: "Quick Moves", Icon: Zap },
  { to: "/play", label: "Play", Icon: Gamepad2 },
  { to: "/weight", label: "Weight Forecast", Icon: TrendingDown },
];

export interface GlassNavProps {
  displayName?: string | null;
  email: string;
  onSignOut: () => void;
}

/** Floating glass pill: brand, the five destinations, the signed-in person and Sign Out. */
export function GlassNav({ displayName, email, onSignOut }: GlassNavProps) {
  const name = displayName?.trim() || email.split("@")[0] || email;

  return (
    <motion.header
      className="glass-pill-nav-wrap"
      initial={{ opacity: 0, y: -24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 130, damping: 16 }}
    >
      <div className="glass-pill-nav">
        <Link to="/today" className="glass-brand">
          <span className="glass-brand-mark" aria-hidden="true">
            <Footprints size={18} strokeWidth={2.4} />
          </span>
          <span className="glass-brand-word">WalkWise</span>
        </Link>

        <nav aria-label="Main navigation">
          <ul className="glass-nav-links">
            {NAV_LINKS.map(({ to, label, Icon }) => (
              <li key={to}>
                <NavLink to={to} className="glass-nav-link">
                  <Icon size={18} strokeWidth={2.2} aria-hidden="true" />
                  <span className="glass-nav-label">{label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <div className="glass-nav-end">
          <Link to="/onboarding" className="glass-nav-user" aria-label={`Your profile, ${name}`}>
            <span className="glass-nav-avatar" aria-hidden="true">
              {name.charAt(0).toUpperCase()}
            </span>
            <span className="glass-nav-name">{name}</span>
          </Link>
          <button type="button" className="glass-nav-signout" onClick={onSignOut}>
            <LogOut size={18} strokeWidth={2.2} aria-hidden="true" />
            <span className="glass-nav-label">Sign Out</span>
          </button>
        </div>
      </div>
    </motion.header>
  );
}
