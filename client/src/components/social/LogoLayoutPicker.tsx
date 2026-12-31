import { Field } from "@/components/social/studioUi";
import { LOGO_LAYOUTS } from "@/lib/logoLayout";
import type { LogoLayout } from "@/types/socialCards";

/** Rows of a 40 × 50 post: the logos in the accent colour, the stats card as an outline. */
const SKETCH: Record<LogoLayout, { card: [y: number, height: number]; logos: number }> = {
  all: { card: [26, 14], logos: 43 },
  bottom: { card: [25, 14], logos: 42 },
  above: { card: [32, 13], logos: 25 },
  top: { card: [32, 13], logos: 4 },
  inside: { card: [26, 19], logos: 29 },
};

function LayoutSketch({ layout }: { layout: LogoLayout }) {
  const { card, logos } = SKETCH[layout];
  // The standard row is many small marks; the others are the added logos alone, larger.
  const marks = layout === "all" ? [7, 12.5, 18, 23.5, 29] : [9, 17, 25];
  const size = layout === "all" ? 3.5 : 6;
  return (
    <svg viewBox="0 0 40 50" aria-hidden="true" className="mx-auto block h-[50px] w-10">
      <rect width="40" height="50" rx="3" fill="var(--ch-surface-3)" />
      <rect x="6" y={card[0]} width="28" height={card[1]} rx="1.5" fill="none" stroke="var(--ch-muted)" />
      {marks.map((x) => (
        <rect key={x} x={x} y={logos} width={size} height={layout === "all" ? 3.5 : 4} rx="1" fill="var(--ch-accent)" />
      ))}
    </svg>
  );
}

/** Where the added logos sit on a Photo Overlay card. */
export function LogoLayoutPicker({ value, onChange }: { value: LogoLayout; onChange: (layout: LogoLayout) => void }) {
  return (
    <Field label="Logo layout" hint={`${LOGO_LAYOUTS.find((l) => l.id === value)?.hint}.`}>
      <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Logo layout">
        {LOGO_LAYOUTS.map((l) => {
          const on = l.id === value;
          return (
            <button
              key={l.id}
              type="button"
              role="radio"
              aria-checked={on}
              title={l.hint}
              onClick={() => onChange(l.id)}
              data-testid={`logo-layout-${l.id}`}
              className={`rounded-lg border bg-[color:var(--ch-surface)] px-0.5 py-1.5 text-center transition ${
                on
                  ? "border-[color:var(--ch-accent)] ring-1 ring-[color:var(--ch-accent)]"
                  : "border-[color:var(--ch-border)] hover:border-[color:var(--ch-border-strong)]"
              }`}
            >
              <LayoutSketch layout={l.id} />
              <span className={`mt-1 block text-[11px] leading-tight ${on ? "font-semibold text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}>
                {l.label}
              </span>
            </button>
          );
        })}
      </div>
    </Field>
  );
}
