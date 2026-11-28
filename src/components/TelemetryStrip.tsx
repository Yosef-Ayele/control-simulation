import { Activity, AlertOctagon, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { InputType } from '../math/ltiEngine';
import { TelemetrySummary, formatNum } from '../math/metrics';

interface TelemetryStripProps {
  telemetry: TelemetrySummary;
  inputType: InputType;
}

export function TelemetryStrip({ telemetry, inputType }: TelemetryStripProps) {
  const {
    stability,
    stabilityTitle,
    stabilitySubtitle,
    tr,
    tp,
    overshootPct,
    ts,
    wd,
    finalValueText,
    steadyStateErrorText,
    insightText,
  } = telemetry;

  const statusTone =
    stability === 'stable'
      ? {
          icon: CheckCircle2,
          color: 'text-emerald-600 dark:text-emerald-400',
          bg: 'bg-emerald-500/8 border-emerald-500/25',
        }
      : stability === 'marginal'
        ? {
            icon: AlertTriangle,
            color: 'text-amber-600 dark:text-amber-400',
            bg: 'bg-amber-500/10 border-amber-500/30',
          }
        : {
            icon: AlertOctagon,
            color: 'text-rose-600 dark:text-rose-400',
            bg: 'bg-rose-500/10 border-rose-500/30',
          };

  const StatusIcon = statusTone.icon;

  const metrics: { label: string; symbol: string; value: string; unit?: string; note?: string }[] = [
    {
      label: 'Rise Time',
      symbol: 'Tr (10–90%)',
      value: tr !== null ? formatNum(tr, 3) : '—',
      unit: tr !== null ? 's' : undefined,
    },
    {
      label: 'Peak Time',
      symbol: 'Tp',
      value: tp !== null ? formatNum(tp, 3) : '—',
      unit: tp !== null ? 's' : undefined,
    },
    {
      label: 'Overshoot',
      symbol: '%OS',
      value: overshootPct !== null ? formatNum(overshootPct, 2) : '—',
      unit: overshootPct !== null ? '%' : undefined,
    },
    {
      label: 'Settling Time',
      symbol: 'Ts (2%)',
      value: ts !== null ? formatNum(ts, 3) : '—',
      unit: ts !== null ? 's' : undefined,
    },
    {
      label: 'Damped Freq',
      symbol: 'ωd',
      value: formatNum(wd, 3),
      unit: 'rad/s',
    },
    {
      label: 'Final Value',
      symbol: `y(∞) · ${inputType}`,
      value: finalValueText,
    },
    {
      label: 'Steady-State Err',
      symbol: `ess · ${inputType}`,
      value: steadyStateErrorText,
    },
  ];

  return (
    <section
      aria-label="Analytical Telemetry and Pole Insights"
      className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
    >
      {/* Top Status Bar */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Activity className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Analytical Telemetry & Transient Specs
          </h3>
        </div>

        {/* Non-Hue-Only Explicit Stability Classification */}
        <div
          className={`inline-flex items-center gap-2 px-3 py-1 rounded-lg border text-xs font-semibold ${statusTone.bg} ${statusTone.color}`}
        >
          <StatusIcon className="w-3.5 h-3.5 shrink-0" />
          <span>{stabilityTitle}</span>
          <span aria-hidden="true" className="opacity-50">
            ·
          </span>
          <span className="font-normal opacity-90">{stabilitySubtitle}</span>
        </div>
      </div>

      {/* 7-Metric Tabular Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-slate-800/80">
        {metrics.map((m) => (
          <div key={m.label} className="px-4 py-3 flex flex-col justify-between gap-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1">
              <span className="truncate">{m.label}</span>
            </div>
            <div className="flex items-baseline gap-1 min-w-0">
              <span className="text-lg font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 truncate">
                {m.value}
              </span>
              {m.unit && (
                <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
                  {m.unit}
                </span>
              )}
            </div>
            <div className="text-[10.5px] font-mono text-slate-400 dark:text-slate-500 truncate">
              {m.symbol}
            </div>
          </div>
        ))}
      </div>

      {/* Live Analytical Insight Banner */}
      <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/75 dark:bg-[#0B0F19]/75 flex items-start gap-2.5">
        <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
        <p className="text-xs sm:text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
          <span className="font-semibold text-slate-900 dark:text-slate-100 mr-1.5">
            Pole-to-Response Insight:
          </span>
          {insightText}
        </p>
      </div>
    </section>
  );
}
