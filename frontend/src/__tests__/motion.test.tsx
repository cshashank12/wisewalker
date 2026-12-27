import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MotionConfig, motion } from "framer-motion";
import { describe, expect, it, vi } from "vitest";

const entrance = {
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0 },
  transition: { type: "spring", stiffness: 150, damping: 17, delay: 0.2 },
} as const;

function transitionOf(element: HTMLElement) {
  return element.style.getPropertyValue("transition");
}

describe("motion layer", () => {
  it("commits the starting values first, then settles into the animate values with a spring curve", () => {
    const startingStyles: string[] = [];
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      startingStyles.push(this.getAttribute("style") ?? "");
      return new DOMRect();
    });

    render(<motion.div data-testid="m" {...entrance} />);
    const element = screen.getByTestId("m");

    expect(startingStyles[0]).toContain("opacity: 0");
    expect(startingStyles[0]).toContain("translate3d(0px, 20px, 0");
    expect(element.style.opacity).toBe("1");
    expect(element.style.transform).toContain("translate3d(0px, 0px, 0");
    expect(transitionOf(element)).toMatch(/transform 0\.47\d*s cubic-bezier\(0\.34, 1\.\d+, 0\.64, 1\) 0\.2s/);
    expect(transitionOf(element)).toContain("opacity");
  });

  it("lifts on hover and returns to rest without repeating the entrance delay", async () => {
    render(
      <motion.button data-testid="m" {...entrance} whileHover={{ y: -2, scale: 1.05 }}>
        Go
      </motion.button>,
    );
    const element = screen.getByTestId("m");

    await userEvent.hover(element);
    expect(element.style.transform).toContain("scale(1.05)");
    expect(element.style.transform).toContain("translate3d(0px, -2px, 0");
    expect(transitionOf(element)).not.toContain(" 0.2s");

    await userEvent.unhover(element);
    expect(element.style.transform).toContain("scale(1)");
    expect(element.style.transform).toContain("translate3d(0px, 0px, 0");
    expect(transitionOf(element)).toMatch(/ 0s/);
  });

  it("drops movement and keeps only a short fade when reduced motion is forced", async () => {
    render(
      <MotionConfig reducedMotion="always">
        <motion.button data-testid="m" {...entrance} whileHover={{ scale: 1.05 }}>
          Go
        </motion.button>
      </MotionConfig>,
    );
    const element = screen.getByTestId("m");

    await userEvent.hover(element);

    expect(element.style.transform).toBe("");
    expect(element.style.opacity).toBe("1");
    expect(transitionOf(element)).toBe("opacity 0.18s cubic-bezier(0, 0, 0.2, 1) 0s");
  });

  it("follows the operating-system preference when set to user", () => {
    vi.stubGlobal(
      "matchMedia",
      (query: string) => ({ matches: query.includes("reduce"), addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    );
    try {
      render(
        <MotionConfig reducedMotion="user">
          <motion.div data-testid="m" {...entrance} />
        </MotionConfig>,
      );

      expect(screen.getByTestId("m").style.transform).toBe("");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
