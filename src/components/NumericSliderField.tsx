import { useEffect, useState } from 'react';
import { MathFormula } from './MathFormula';

interface NumericSliderFieldProps {
  label: string;
  symbolLatex?: string;
  unit?: string;
  value: number;
  sliderMin: number;
  sliderMax: number;
  step?: number;
  minAllowed?: number;
  maxAllowed?: number;
  strictlyPositive?: boolean;
  disallowZero?: boolean;
  onChange: (nextVal: number) => void;
}

function formatInputValue(v: number): string {
  if (!Number.isFinite(v)) return '0';
  if (Math.abs(v) < 1e-15) return '0';
  const abs = Math.abs(v);
  if (abs >= 1e9 || abs < 1e-5) {
    return parseFloat(v.toPrecision(6)).toExponential();
  }
  return parseFloat(v.toPrecision(7)).toString();
}

export function NumericSliderField({
  label,
  symbolLatex,
  unit,
  value,
  sliderMin,
  sliderMax,
  step = 0.05,
  minAllowed = -Infinity,
  maxAllowed = Infinity,
  strictlyPositive = false,
  disallowZero = false,
  onChange,
}: NumericSliderFieldProps) {
  const [draft, setDraft] = useState(() => formatInputValue(value));
  const [focused, setFocused] = useState(false);

  // Sync display text whenever external state updates (slider drag, s-plane pole drag, preset, reset)
  useEffect(() => {
    if (!focused) {
      setDraft(formatInputValue(value));
    }
  }, [value, focused]);

  const commitDraft = () => {
    const trimmed = draft.trim();
    if (trimmed === '') {
      setDraft(formatInputValue(value));
      return;
    }
    const parsed = Number(trimmed);
    const violatesPhysicalConstraint =
      !Number.isFinite(parsed) ||
      (strictlyPositive && parsed <= 0) ||
      (disallowZero && parsed === 0) ||
      parsed < minAllowed ||
      parsed > maxAllowed;

    if (violatesPhysicalConstraint) {
      setDraft(formatInputValue(value));
      return;
    }

    onChange(parsed);
    setDraft(formatInputValue(parsed));
  };

  const clampedSliderVal = Math.max(
    sliderMin,
    Math.min(sliderMax, Number.isFinite(value) ? value : 0),
  );
  const sliderSpan = sliderMax - sliderMin;
  const rawFillPct = sliderSpan > 0 ? ((clampedSliderVal - sliderMin) / sliderSpan) * 100 : 0;
  const fillPercent = Math.max(0, Math.min(100, Number.isFinite(rawFillPct) ? rawFillPct : 0));

  return (
    <div className="space-y-1.5 min-w-0">
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        <label className="text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1 min-w-0">
          <span className="truncate">{label}</span>
          {symbolLatex && (
            <MathFormula
              latex={symbolLatex}
              className="text-sky-600 dark:text-sky-400 shrink-0"
            />
          )}
        </label>
        <div className="flex items-center gap-1 shrink-0">
          <input
            type="text"
            inputMode="decimal"
            aria-label={label}
            value={draft}
            onFocus={(e) => {
              setFocused(true);
              e.currentTarget.select();
            }}
            onChange={(e) => {
              setDraft(e.target.value);
            }}
            onBlur={() => {
              setFocused(false);
              commitDraft();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitDraft();
                (e.currentTarget as HTMLInputElement).blur();
              } else if (e.key === 'Escape') {
                setDraft(formatInputValue(value));
                (e.currentTarget as HTMLInputElement).blur();
              }
            }}
            className="w-24 @[290px]:w-28 px-2 py-1 text-right text-xs font-mono tabular-nums rounded-md border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 transition-colors focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/25"
          />
          {unit && (
            <span className="text-[10.5px] font-mono text-slate-400 dark:text-slate-500 shrink-0 min-w-[20px] text-left">
              {unit}
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0 min-w-[22px] text-left">
          {sliderMin}
        </span>
        <input
          type="range"
          min={sliderMin}
          max={sliderMax}
          step={step}
          value={clampedSliderVal}
          style={{
            background: `linear-gradient(to right, var(--slider-active) 0%, var(--slider-active) ${fillPercent}%, var(--slider-track) ${fillPercent}%, var(--slider-track) 100%)`,
          }}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            if (disallowZero && Math.abs(v) < 1e-9) {
              onChange(v >= 0 ? step : -step);
            } else if (strictlyPositive && v <= 0) {
              onChange(step);
            } else {
              onChange(v);
            }
          }}
          className="lab-slider flex-1 min-w-0"
          aria-label={`${label} slider`}
        />
        <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0 min-w-[22px] text-right">
          {sliderMax}
        </span>
      </div>
    </div>
  );
}
