import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { AuroraShell, GlassButton, GlassCard, GlassNav } from "../components/GlassPrimitives";
import glassCss from "../theme/glass.css?raw";

const motionConfigProps = vi.hoisted(() => [] as Record<string, unknown>[]);

vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("framer-motion")>();
  return {
    ...actual,
    MotionConfig: (props: Parameters<typeof actual.MotionConfig>[0]) => {
      motionConfigProps.push(props as Record<string, unknown>);
      return actual.MotionConfig(props);
    },
  };
});

const FORBIDDEN_TERMS = [
  "Framer",
  "FastAPI",
  "SQLAlchemy",
  "React",
  "Vite",
  "Tailwind",
  "Vitest",
  "PITSS",
  "FITT",
  "EWMA",
  "MET-min",
];

function renderNav(path = "/today", props: Partial<Parameters<typeof GlassNav>[0]> = {}) {
  const onSignOut = props.onSignOut ?? vi.fn();
  render(
    <MemoryRouter initialEntries={[path]}>
      <GlassNav displayName="Aarav" email="aarav@example.com" {...props} onSignOut={onSignOut} />
    </MemoryRouter>,
  );
  return { onSignOut };
}

describe("GlassNav", () => {
  it("shows the brand and the five consumer destinations in order", () => {
    renderNav();

    expect(screen.getByText("WalkWise")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: /main/i });
    expect(within(nav).getByRole("link", { name: "Today" })).toHaveAttribute("href", "/today");
    expect(within(nav).getByRole("link", { name: "Pace Studio" })).toHaveAttribute("href", "/pace");
    expect(within(nav).getByRole("link", { name: "Quick Moves" })).toHaveAttribute("href", "/moves");
    expect(within(nav).getByRole("link", { name: "Play" })).toHaveAttribute("href", "/play");
    expect(within(nav).getByRole("link", { name: "Weight Forecast" })).toHaveAttribute("href", "/weight");
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["Today", "Pace Studio", "Quick Moves", "Play", "Weight Forecast"]);
  });

  it("marks only the current page", () => {
    renderNav("/pace");

    expect(screen.getByRole("link", { name: "Pace Studio" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Today" })).not.toHaveAttribute("aria-current");
  });

  it("lets people reopen their profile from the user badge", () => {
    renderNav();

    const badge = screen.getByRole("link", { name: /your profile/i });
    expect(badge).toHaveAttribute("href", "/onboarding");
    expect(badge).toHaveTextContent("Aarav");
  });

  it("falls back to the email name when no display name is known", () => {
    renderNav("/today", { displayName: null });

    expect(screen.getByRole("link", { name: /your profile/i })).toHaveTextContent("aarav");
  });

  it("signs out through the Sign Out button", async () => {
    const { onSignOut } = renderNav();

    await userEvent.click(screen.getByRole("button", { name: "Sign Out" }));

    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("keeps developer and clinical jargon out of the visible and accessible copy", () => {
    const { container } = render(
      <MemoryRouter>
        <GlassNav displayName="Aarav" email="aarav@example.com" onSignOut={vi.fn()} />
      </MemoryRouter>,
    );

    const accessibleText = [
      container.textContent ?? "",
      ...Array.from(container.querySelectorAll("[aria-label],[title],[alt]")).flatMap((element) => [
        element.getAttribute("aria-label") ?? "",
        element.getAttribute("title") ?? "",
        element.getAttribute("alt") ?? "",
      ]),
    ].join(" ");
    for (const term of FORBIDDEN_TERMS) {
      expect(accessibleText).not.toMatch(new RegExp(term, "i"));
    }
  });
});

describe("AuroraShell", () => {
  it("renders its children over three decorative orbs", () => {
    const { container } = render(
      <AuroraShell>
        <p>Hello daylight</p>
      </AuroraShell>,
    );

    expect(screen.getByText("Hello daylight")).toBeInTheDocument();
    const orbs = container.querySelectorAll(".aurora-orb");
    expect(orbs).toHaveLength(3);
    expect(container.querySelector(".aurora-canvas")).toHaveAttribute("aria-hidden", "true");
  });

  it("wraps its children in a motion config that follows the visitor's reduced-motion preference", () => {
    motionConfigProps.length = 0;

    render(
      <AuroraShell>
        <p>Calm</p>
      </AuroraShell>,
    );

    expect(motionConfigProps.length).toBeGreaterThan(0);
    expect(motionConfigProps[0]).toMatchObject({ reducedMotion: "user" });
  });
});

describe("GlassCard and GlassButton", () => {
  it("renders frosted-glass content", () => {
    render(<GlassCard data-testid="card">Plan</GlassCard>);

    expect(screen.getByTestId("card")).toHaveClass("glass-panel");
    expect(screen.getByTestId("card")).toHaveTextContent("Plan");
  });

  it("renders a primary call to action that never submits a form by accident", async () => {
    const onClick = vi.fn();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <GlassButton onClick={onClick}>Start Guided Move</GlassButton>
      </form>,
    );

    const button = screen.getByRole("button", { name: "Start Guided Move" });
    await userEvent.click(button);

    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveClass("glass-cta");
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("supports submit buttons and secondary styling", () => {
    render(
      <GlassButton type="submit" variant="secondary" disabled>
        Save
      </GlassButton>,
    );

    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveAttribute("type", "submit");
    expect(button).toHaveClass("glass-btn-secondary");
    expect(button).not.toHaveClass("glass-cta");
    expect(button).toBeDisabled();
  });
});

describe("Luminous Day Glass theme", () => {
  it("uses the design-spec tokens verbatim", () => {
    const css = glassCss.toLowerCase().replace(/\s+/g, " ");

    for (const token of [
      "#dcfce7",
      "#e0f2fe",
      "#fef3c7",
      "rgba(255, 255, 255, 0.62)",
      "blur(22px) saturate(165%)",
      "1px solid rgba(255, 255, 255, 0.88)",
      "0 12px 34px rgba(15, 23, 42, 0.08)",
      "#0b1f1c",
      "#475569",
      "#059669",
      "#0284c7",
      "#ea580c",
      "'plus jakarta sans'",
      "'inter'",
    ]) {
      expect(css).toContain(token);
    }
    for (const selector of [".glass-panel", ".glass-pill-nav", ".glass-cta", ".aurora-orb"]) {
      expect(css).toContain(selector);
    }
  });

  it("keeps the primary call-to-action label at WCAG large-text size and weight", () => {
    const rule = /\.glass-cta\s*\{([^}]*)\}/.exec(glassCss);
    const fontSize = /font-size:\s*([\d.]+)rem/.exec(rule?.[1] ?? "");

    expect(rule).not.toBeNull();
    expect(Number(fontSize?.[1])).toBeGreaterThanOrEqual(1.17);
    expect(rule?.[1]).toMatch(/font-weight:\s*(700|800|900|bold)/);
    expect(rule?.[1]).toContain("var(--cta-gradient)");
  });

  it("switches the ambient motion off for visitors who prefer reduced motion", () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*)\}\s*$/.exec(glassCss);

    expect(reduced).not.toBeNull();
    expect(reduced?.[1]).toMatch(/\.aurora-orb[\s\S]*animation:\s*none/);
  });
});
