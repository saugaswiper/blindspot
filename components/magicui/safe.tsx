"use client";

/**
 * Accessibility wrappers for Magic UI components (Blindspot):
 * - animation is skipped entirely when the user prefers reduced motion (WCAG 2.3.3);
 * - screen readers get the final value, never the intermediate ticker digits;
 * - colours come from the theme tokens so contrast stays AA in light and dark.
 */
import { useReducedMotion } from "motion/react";
import { BorderBeam } from "@/components/magicui/border-beam";
import { NumberTicker } from "@/components/magicui/number-ticker";

export function SafeBorderBeam(props: React.ComponentProps<typeof BorderBeam>) {
  const reduce = useReducedMotion();
  if (reduce) return null;
  return <BorderBeam {...props} />;
}

export function SafeNumberTicker({ value, className, style }: { value: number; className?: string; style?: React.CSSProperties }) {
  const reduce = useReducedMotion();
  return (
    <>
      <span className="sr-only">{value.toLocaleString("en-US")}</span>
      {reduce ? (
        <span aria-hidden="true" className={className} style={style}>
          {value.toLocaleString("en-US")}
        </span>
      ) : (
        <NumberTicker aria-hidden="true" value={value} className={className} style={{ color: "inherit", letterSpacing: "normal", ...style }} />
      )}
    </>
  );
}
