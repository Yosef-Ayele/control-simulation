import type { CSSProperties } from 'react';
import { Layers, Maximize2, RotateCcw, Sliders } from 'lucide-react';
import {
  CanonicalTF,
  DockPosition,
  InputType,
  SecondOrderMode,
  SystemConfig,
  SystemOrder,
  ThirdOrderMode,
  getPoles,
  updateFirstFromK,
  updateFirstFromPole,
  updateFirstFromTau,
  updateSecondFromComplexPoles,
  updateSecondFromPolynomial,
  updateSecondFromRealPoles,
  updateSecondFromStandard,
  updateThirdFromCascade,
  updateThirdFromPolynomial,
} from '../math/ltiEngine';
import { buildTransferFunctionLatex } from '../math/metrics';
import { MathFormula } from './MathFormula';
import { NumericSliderField } from './NumericSliderField';

interface ControlPanelProps {
  config: SystemConfig;
  tf: CanonicalTF;
  inputType: InputType;
  amplitude: number;
  tMax: number;
  showDomApprox: boolean;
  dock: DockPosition;
  sidebarWidth: number;
  bottomHeight: number;
  isResizing: boolean;
  onConfigChange: (next: SystemConfig) => void;
  onInputTypeChange: (next: InputType) => void;
  onAmplitudeChange: (next: number) => void;
  onTMaxChange: (next: number) => void;
  onAutoFitWindow: () => void;
  onToggleDomApprox: () => void;
  onResetDefaults: () => void;
}

const INPUT_OPTIONS: { id: InputType; label: string; latex: string }[] = [
  { id: 'impulse', label: 'Impulse', latex: 'A\\,\\delta(t)' },
  { id: 'step', label: 'Step', latex: 'A\\,u(t)' },
  { id: 'ramp', label: 'Ramp', latex: 'A\\,t\\,u(t)' },
  { id: 'parabolic', label: 'Parabolic', latex: '\\tfrac{1}{2}A\\,t^2\\,u(t)' },
];

export function ControlPanel({
  config,
  tf,
  inputType,
  amplitude,
  tMax,
  showDomApprox,
  dock,
  sidebarWidth,
  bottomHeight,
  isResizing,
  onConfigChange,
  onInputTypeChange,
  onAmplitudeChange,
  onTMaxChange,
  onAutoFitWindow,
  onToggleDomApprox,
  onResetDefaults,
}: ControlPanelProps) {
  const { transferLatex, charEqLatex } = buildTransferFunctionLatex(config, tf);
  const poles = getPoles(tf);
  const isBottom = dock === 'bottom';

  const handleOrderChange = (order: SystemOrder) => {
    onConfigChange({ ...config, order });
  };

  const handleSecondModeChange = (secondMode: SecondOrderMode) => {
    onConfigChange({ ...config, secondMode });
  };

  const handleThirdModeChange = (thirdMode: ThirdOrderMode) => {
    onConfigChange({ ...config, thirdMode });
  };

  const activeInputOption = INPUT_OPTIONS.find((opt) => opt.id === inputType) ?? INPUT_OPTIONS[1];
  const isSecondComplex = config.order === 2 && poles.length === 2 && Math.abs(poles[0].im) > 1e-4;

  const panelStyle: CSSProperties = isBottom
    ? { height: `${bottomHeight}px` }
    : { width: `${sidebarWidth}px` };

  return (
    <aside
      aria-label="System and Excitation Controls"
      style={panelStyle}
      className={`@container bg-white dark:bg-[#111827] flex flex-col shrink-0 overflow-y-auto overflow-x-hidden thin-scrollbar ${
        isResizing ? '' : 'transition-[width,height] duration-150 ease-out'
      } ${
        isBottom
          ? 'w-full min-h-[160px]'
          : 'max-md:!w-full md:h-full'
      }`}
    >
      <div className="p-3.5 @[280px]:p-4 grid grid-cols-1 @[540px]:grid-cols-2 @[860px]:grid-cols-3 gap-5 items-start">
        {/* SECTION 1: System Order & Live Transfer Function */}
        <section className="space-y-3.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 min-w-0">
              <Sliders className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
              <span className="truncate">System Model</span>
            </h2>
            <button
              type="button"
              onClick={onResetDefaults}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800/80 whitespace-nowrap shrink-0"
              title="Reset system parameters to defaults"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          {/* Order Segmented Selector */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F19] border border-slate-200/80 dark:border-slate-800">
            {([1, 2, 3] as SystemOrder[]).map((ord) => {
              const active = config.order === ord;
              const shortLabel = ord === 1 ? '1st' : ord === 2 ? '2nd' : '3rd';
              return (
                <button
                  key={ord}
                  type="button"
                  onClick={() => handleOrderChange(ord)}
                  className={`py-1.5 px-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 shadow-xs ring-1 ring-slate-200/80 dark:ring-slate-700'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <span>{shortLabel}</span>
                  <span className="hidden @[260px]:inline"> Order</span>
                </button>
              );
            })}
          </div>

          {/* Live Transfer Function & Characteristic Equation */}
          <div className="rounded-lg bg-slate-50 dark:bg-[#0B0F19] border border-slate-200 dark:border-slate-800 px-3 py-2.5 space-y-2.5 overflow-x-auto thin-scrollbar">
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Transfer Function
              </div>
              <div className="text-slate-900 dark:text-slate-100 py-0.5 text-sm">
                <MathFormula latex={transferLatex} displayMode />
              </div>
            </div>
            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                Characteristic Eq.
              </span>
              <span className="text-xs text-slate-700 dark:text-slate-300 overflow-x-auto">
                <MathFormula latex={charEqLatex} />
              </span>
            </div>
          </div>
        </section>

        {/* SECTION 2: Parameter Inputs (Order-Specific) */}
        <section className="space-y-3.5 min-w-0 pt-4 border-t border-slate-200 dark:border-slate-800 @[540px]:pt-0 @[540px]:border-t-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Parameters
            </h2>

            {config.order === 2 && (
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F19] border border-slate-200/80 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => handleSecondModeChange('standard')}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    config.secondMode === 'standard'
                      ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() => handleSecondModeChange('polynomial')}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    config.secondMode === 'polynomial'
                      ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Poly / Poles
                </button>
              </div>
            )}

            {config.order === 3 && (
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F19] border border-slate-200/80 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => handleThirdModeChange('cascade')}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    config.thirdMode === 'cascade'
                      ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Cascade
                </button>
                <button
                  type="button"
                  onClick={() => handleThirdModeChange('polynomial')}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    config.thirdMode === 'polynomial'
                      ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Polynomial
                </button>
              </div>
            )}
          </div>

          {/* 1ST ORDER INPUTS */}
          {config.order === 1 && (
            <div className="space-y-3.5">
              <NumericSliderField
                label="DC Gain"
                symbolLatex="K"
                value={config.first.K}
                sliderMin={-5}
                sliderMax={5}
                step={0.1}
                onChange={(K) => onConfigChange(updateFirstFromK(config, K))}
              />
              <NumericSliderField
                label="Time Constant"
                symbolLatex="\tau"
                unit="s"
                value={config.first.tau}
                sliderMin={-5}
                sliderMax={10}
                step={0.05}
                disallowZero
                onChange={(tau) => onConfigChange(updateFirstFromTau(config, tau))}
              />
              <NumericSliderField
                label="Real Pole"
                symbolLatex="p_1"
                unit="rad/s"
                value={config.first.p1}
                sliderMin={-10}
                sliderMax={4}
                step={0.05}
                onChange={(p1) => onConfigChange(updateFirstFromPole(config, p1))}
              />
            </div>
          )}

          {/* 2ND ORDER INPUTS */}
          {config.order === 2 && config.secondMode === 'standard' && (
            <div className="space-y-3.5">
              <NumericSliderField
                label="DC Gain"
                symbolLatex="K"
                value={config.second.K}
                sliderMin={-5}
                sliderMax={5}
                step={0.1}
                onChange={(K) => onConfigChange(updateSecondFromStandard(config, { K }))}
              />
              <NumericSliderField
                label="Natural Frequency"
                symbolLatex="\omega_n"
                unit="rad/s"
                value={config.second.wn}
                sliderMin={0.2}
                sliderMax={12}
                step={0.05}
                strictlyPositive
                onChange={(wn) => onConfigChange(updateSecondFromStandard(config, { wn }))}
              />
              <NumericSliderField
                label="Damping Ratio"
                symbolLatex="\zeta"
                value={config.second.zeta}
                sliderMin={-1.0}
                sliderMax={2.5}
                step={0.01}
                onChange={(zeta) => onConfigChange(updateSecondFromStandard(config, { zeta }))}
              />
            </div>
          )}

          {config.order === 2 && config.secondMode === 'polynomial' && (
            <div className="space-y-3.5">
              <NumericSliderField
                label="Numerator"
                symbolLatex="b_0"
                value={config.second.b0}
                sliderMin={-25}
                sliderMax={50}
                step={0.25}
                onChange={(b0) => onConfigChange(updateSecondFromPolynomial(config, { b0 }))}
              />
              <NumericSliderField
                label="s Coefficient"
                symbolLatex="a_1"
                value={config.second.a1}
                sliderMin={-10}
                sliderMax={20}
                step={0.1}
                onChange={(a1) => onConfigChange(updateSecondFromPolynomial(config, { a1 }))}
              />
              <NumericSliderField
                label="Constant Term"
                symbolLatex="a_0"
                value={config.second.a0}
                sliderMin={-10}
                sliderMax={50}
                step={0.25}
                onChange={(a0) => onConfigChange(updateSecondFromPolynomial(config, { a0 }))}
              />

              {/* Direct Pole Coordinate Sync */}
              <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80 space-y-3">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <span>Direct Pole Coordinates</span>
                  <span className="font-mono text-slate-600 dark:text-slate-300">
                    {isSecondComplex ? 'σ ± jωd' : 'p₁, p₂ (real)'}
                  </span>
                </div>
                {isSecondComplex ? (
                  <>
                    <NumericSliderField
                      label="Real Part"
                      symbolLatex="\sigma"
                      value={poles[0].re}
                      sliderMin={-10}
                      sliderMax={4}
                      step={0.05}
                      onChange={(sigma) =>
                        onConfigChange(updateSecondFromComplexPoles(config, sigma, Math.abs(poles[0].im)))
                      }
                    />
                    <NumericSliderField
                      label="Damped Freq"
                      symbolLatex="\omega_d"
                      unit="rad/s"
                      value={Math.abs(poles[0].im)}
                      sliderMin={0}
                      sliderMax={12}
                      step={0.05}
                      minAllowed={0}
                      onChange={(wd) =>
                        onConfigChange(updateSecondFromComplexPoles(config, poles[0].re, wd))
                      }
                    />
                  </>
                ) : (
                  <>
                    <NumericSliderField
                      label="Real Pole 1"
                      symbolLatex="p_1"
                      value={poles[0]?.re ?? -1}
                      sliderMin={-12}
                      sliderMax={4}
                      step={0.05}
                      onChange={(p1) =>
                        onConfigChange(updateSecondFromRealPoles(config, p1, poles[1]?.re ?? -1))
                      }
                    />
                    <NumericSliderField
                      label="Real Pole 2"
                      symbolLatex="p_2"
                      value={poles[1]?.re ?? -1}
                      sliderMin={-12}
                      sliderMax={4}
                      step={0.05}
                      onChange={(p2) =>
                        onConfigChange(updateSecondFromRealPoles(config, poles[0]?.re ?? -1, p2))
                      }
                    />
                  </>
                )}
              </div>
            </div>
          )}

          {/* 3RD ORDER INPUTS */}
          {config.order === 3 && config.thirdMode === 'cascade' && (
            <div className="space-y-3.5">
              <NumericSliderField
                label="DC Gain"
                symbolLatex="K"
                value={config.third.K}
                sliderMin={-5}
                sliderMax={5}
                step={0.1}
                onChange={(K) => onConfigChange(updateThirdFromCascade(config, { K }))}
              />
              <NumericSliderField
                label="Natural Frequency"
                symbolLatex="\omega_n"
                unit="rad/s"
                value={config.third.wn}
                sliderMin={0.2}
                sliderMax={12}
                step={0.05}
                strictlyPositive
                onChange={(wn) => onConfigChange(updateThirdFromCascade(config, { wn }))}
              />
              <NumericSliderField
                label="Damping Ratio"
                symbolLatex="\zeta"
                value={config.third.zeta}
                sliderMin={-0.8}
                sliderMax={2.0}
                step={0.01}
                onChange={(zeta) => onConfigChange(updateThirdFromCascade(config, { zeta }))}
              />
              <NumericSliderField
                label="3rd-Pole Time Const"
                symbolLatex="\tau_3"
                unit="s"
                value={config.third.tau3}
                sliderMin={-2}
                sliderMax={5}
                step={0.02}
                disallowZero
                onChange={(tau3) => onConfigChange(updateThirdFromCascade(config, { tau3 }))}
              />
              <NumericSliderField
                label="3rd Real Pole"
                symbolLatex="p_3"
                unit="rad/s"
                value={config.third.p3}
                sliderMin={-20}
                sliderMax={4}
                step={0.1}
                disallowZero
                onChange={(p3) => onConfigChange(updateThirdFromCascade(config, { p3 }))}
              />

              {/* Dominant 2nd-Order Overlay Toggle */}
              <button
                type="button"
                onClick={onToggleDomApprox}
                aria-pressed={showDomApprox}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                  showDomApprox
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-50 dark:bg-[#0B0F19] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span className="flex items-center gap-1.5 text-left">
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span>Overlay 2nd-Order Dominant Approx.</span>
                </span>
                <span className="font-mono text-[11px] shrink-0">
                  {showDomApprox ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>
          )}

          {config.order === 3 && config.thirdMode === 'polynomial' && (
            <div className="space-y-3.5">
              <NumericSliderField
                label="Numerator"
                symbolLatex="b_0"
                value={config.third.b0}
                sliderMin={-50}
                sliderMax={150}
                step={0.5}
                onChange={(b0) => onConfigChange(updateThirdFromPolynomial(config, { b0 }))}
              />
              <NumericSliderField
                label="s² Coefficient"
                symbolLatex="a_2"
                value={config.third.a2}
                sliderMin={-5}
                sliderMax={25}
                step={0.1}
                onChange={(a2) => onConfigChange(updateThirdFromPolynomial(config, { a2 }))}
              />
              <NumericSliderField
                label="s Coefficient"
                symbolLatex="a_1"
                value={config.third.a1}
                sliderMin={-10}
                sliderMax={60}
                step={0.2}
                onChange={(a1) => onConfigChange(updateThirdFromPolynomial(config, { a1 }))}
              />
              <NumericSliderField
                label="Constant Term"
                symbolLatex="a_0"
                value={config.third.a0}
                sliderMin={-20}
                sliderMax={150}
                step={0.5}
                onChange={(a0) => onConfigChange(updateThirdFromPolynomial(config, { a0 }))}
              />
            </div>
          )}
        </section>

        {/* SECTION 3: Test Excitation Signal & Time Window */}
        <section className="space-y-3.5 min-w-0 pt-4 border-t border-slate-200 dark:border-slate-800 @[540px]:col-span-2 @[860px]:col-span-1 @[860px]:pt-0 @[860px]:border-t-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Test Excitation
            </h2>
            <span className="text-xs text-slate-600 dark:text-slate-300">
              <MathFormula latex={`r(t) = ${activeInputOption.latex}`} />
            </span>
          </div>

          <div className="grid grid-cols-2 @[420px]:grid-cols-4 @[860px]:grid-cols-2 gap-1.5">
            {INPUT_OPTIONS.map((opt) => {
              const active = inputType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onInputTypeChange(opt.id)}
                  className={`px-2 py-2 rounded-lg border text-left transition-all ${
                    active
                      ? 'bg-sky-500/12 border-sky-500/50 text-sky-700 dark:text-sky-300'
                      : 'bg-slate-50 dark:bg-[#0B0F19] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <div className="text-xs font-medium whitespace-nowrap truncate">{opt.label}</div>
                </button>
              );
            })}
          </div>

          <NumericSliderField
            label="Input Amplitude"
            symbolLatex="A"
            value={amplitude}
            sliderMin={-5}
            sliderMax={5}
            step={0.1}
            onChange={onAmplitudeChange}
          />

          <div className="space-y-2">
            <NumericSliderField
              label="Simulation Duration"
              symbolLatex="T_{\max}"
              unit="s"
              value={tMax}
              sliderMin={1}
              sliderMax={40}
              step={0.5}
              strictlyPositive
              onChange={onTMaxChange}
            />
            <button
              type="button"
              onClick={onAutoFitWindow}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#0B0F19] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span>Auto-Fit Window</span>
            </button>
          </div>
        </section>
      </div>
    </aside>
  );
}
