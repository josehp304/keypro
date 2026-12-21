"use client";
import React from "react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Button({
  variant = "ghost",
  size = "md",
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "solid" | "danger"; size?: "sm" | "md" }) {
  return (
    <button
      {...rest}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap",
        size === "sm" ? "h-7 px-2 text-xs" : "h-8 px-3 text-sm",
        variant === "primary" && "bg-volt text-ink-950 hover:bg-[#d8ff6e]",
        variant === "solid" && "bg-ink-700 text-ink-100 hover:bg-ink-600",
        variant === "ghost" && "text-ink-300 hover:text-ink-100 hover:bg-ink-700/60",
        variant === "danger" && "text-hot hover:bg-hot/10",
        className,
      )}
    />
  );
}

export function Label({ children, hint }: { children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between text-[11px] font-medium uppercase tracking-wider text-ink-400 mb-1">
      <span>{children}</span>
      {hint != null ? <span className="normal-case tracking-normal text-ink-300 tabular-nums">{hint}</span> : null}
    </div>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  format = (v) => v.toFixed(2),
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  return (
    <div>
      <Label hint={format(value)}>{label}</Label>
      <input type="range" className="w-full" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label?: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div>
      {label ? <Label>{label}</Label> : null}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="w-full h-8 rounded-md bg-ink-800 border border-ink-600 px-2 text-sm text-ink-100 outline-none focus:border-volt"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Color({ label, value, onChange, allowNone }: { label: string; value: string; onChange: (v: string) => void; allowNone?: boolean }) {
  const hex = /^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7) : "#000000";
  return (
    <div>
      <Label>{label}</Label>
      <div className="flex items-center gap-2">
        <input type="color" value={hex} onChange={(e) => onChange(e.target.value)} className="h-8 w-10 cursor-pointer" />
        <input
          value={value}
          placeholder="none"
          onChange={(e) => onChange(e.target.value)}
          className="flex-1 min-w-0 h-8 rounded-md bg-ink-800 border border-ink-600 px-2 text-xs font-mono text-ink-100 outline-none focus:border-volt"
        />
        {allowNone ? (
          <button className="text-[11px] text-ink-400 hover:text-ink-100" onClick={() => onChange("")}>
            none
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 cursor-pointer select-none py-1">
      <span className="text-sm text-ink-300">{label}</span>
      <button
        type="button"
        onClick={() => onChange(!checked)}
        className={cx("relative h-5 w-9 rounded-full transition-colors", checked ? "bg-volt" : "bg-ink-600")}
      >
        <span className={cx("absolute top-0.5 h-4 w-4 rounded-full bg-ink-950 transition-all", checked ? "left-[18px]" : "left-0.5")} />
      </button>
    </label>
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement> & { label?: string }) {
  const { label, className, ...rest } = props;
  return (
    <div>
      {label ? <Label>{label}</Label> : null}
      <input
        {...rest}
        className={cx("w-full h-8 rounded-md bg-ink-800 border border-ink-600 px-2 text-sm text-ink-100 outline-none focus:border-volt placeholder:text-ink-500", className)}
      />
    </div>
  );
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string }) {
  const { label, className, ...rest } = props;
  return (
    <div>
      {label ? <Label>{label}</Label> : null}
      <textarea
        {...rest}
        className={cx("w-full rounded-md bg-ink-800 border border-ink-600 px-2 py-1.5 text-sm text-ink-100 outline-none focus:border-volt placeholder:text-ink-500 resize-y", className)}
      />
    </div>
  );
}

export function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="border-b border-ink-700 px-4 py-3 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-300">{title}</h3>
        {right}
      </div>
      {children}
    </div>
  );
}

export function Modal({ open, onClose, title, children, width = 520 }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; width?: number }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onMouseDown={onClose}>
      <div className="max-h-[90vh] overflow-auto rounded-xl border border-ink-600 bg-ink-850 shadow-2xl" style={{ width }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-ink-700 px-5 py-3">
          <h2 className="font-display text-base tracking-tight">{title}</h2>
          <button className="text-ink-400 hover:text-ink-100 text-lg leading-none" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

/** Tiny stroke icons so we don't need an icon library. */
export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  const p: Record<string, React.ReactNode> = {
    play: <path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" />,
    pause: (
      <>
        <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" />
        <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" />
      </>
    ),
    undo: <path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />,
    redo: <path d="m15 14 5-5-5-5M20 9H9a5 5 0 0 0 0 10h3" />,
    split: <path d="M12 3v18M7 8 4 12l3 4M17 8l3 4-3 4" />,
    trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
    upload: <path d="M12 16V4M7 9l5-5 5 5M4 16v4h16v-4" />,
    sparkle: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />,
    text: <path d="M5 6V4h14v2M12 4v16M9 20h6" />,
    music: <path d="M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z" />,
    film: <path d="M4 4h16v16H4zM8 4v16M16 4v16M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4" />,
    captions: <path d="M3 5h18v14H3zM7 12h4M13 12h4M7 15h10" />,
    trend: <path d="m3 17 6-6 4 4 8-8M15 7h6v6" />,
    back: <path d="M15 18l-6-6 6-6" />,
    export: <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />,
    scissors: <path d="M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12" />,
    plus: <path d="M12 5v14M5 12h14" />,
    zoomin: <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5M11 8v6M8 11h6" />,
    bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
    wand: <path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M15 9h.01M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5" />,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      {p[name]}
    </svg>
  );
}
