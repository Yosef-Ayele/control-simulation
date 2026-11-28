import {
  CanonicalTF,
  Complex,
  InputType,
  SystemConfig,
  cAbs,
  getPoles,
  simulateLTI,
} from './ltiEngine';

export type StabilityClass = 'stable' | 'marginal' | 'unstable';

export interface PoleInfo {
  index: number;
  label: string;
  pole: Complex;
  sigma: number;
  wd: number;
  wn: number;
  zeta: number | null;
  tau: number | null;
  region: 'lhp' | 'jw' | 'rhp';
}

export interface StepAnnotations {
  yss: number;
  bandUpper: number;
  bandLower: number;
  tr: number | null;
  tr10Time: number | null;
  tr90Time: number | null;
  tp: number | null;
  yPeak: number | null;
  overshootPct: number | null;
  ts: number | null;
}

export interface TelemetrySummary {
  stability: StabilityClass;
  stabilityTitle: string;
  stabilitySubtitle: string;
  poles: PoleInfo[];
  tr: number | null;
  tp: number | null;
  overshootPct: number | null;
  ts: number | null;
  wd: number;
  finalValueText: string;
  steadyStateErrorText: string;
  stepAnnotations: StepAnnotations | null;
  insightText: string;
}

const STABILITY_EPS = 1e-4;

export function classifyStability(poles: Complex[]): {
  stability: StabilityClass;
  title: string;
  subtitle: string;
} {
  const hasRHP = poles.some((p) => p.re > STABILITY_EPS);
  if (hasRHP) {
    return {
      stability: 'unstable',
      title: 'Unstable',
      subtitle: 'Pole(s) in RHP (σ > 0)',
    };
  }

  const jwPoles = poles.filter((p) => Math.abs(p.re) <= STABILITY_EPS);
  if (jwPoles.length > 0) {
    // Check for repeated poles on jw-axis (multiplicity >= 2 => Unstable)
    for (let i = 0; i < jwPoles.length; i++) {
      for (let j = i + 1; j < jwPoles.length; j++) {
        if (Math.abs(jwPoles[i].im - jwPoles[j].im) < 1e-3) {
          return {
            stability: 'unstable',
            title: 'Unstable',
            subtitle: 'Repeated poles on jω-axis',
          };
        }
      }
    }
    return {
      stability: 'marginal',
      title: 'Marginally Stable',
      subtitle: 'Simple pole(s) on jω-axis',
    };
  }

  return {
    stability: 'stable',
    title: 'Asymptotically Stable',
    subtitle: 'All poles in LHP (σ < 0)',
  };
}

export function buildPoleInfos(poles: Complex[]): PoleInfo[] {
  return poles.map((p, index) => {
    const sigma = Math.abs(p.re) < 1e-7 ? 0 : p.re;
    const wd = Math.abs(p.im) < 1e-5 ? 0 : Math.abs(p.im);
    const wn = cAbs({ re: sigma, im: wd });
    const zeta = wn > 1e-6 ? -sigma / wn : null;
    const tau = Math.abs(sigma) > 1e-6 ? -1 / sigma : null;
    const region: 'lhp' | 'jw' | 'rhp' =
      sigma > STABILITY_EPS ? 'rhp' : Math.abs(sigma) <= STABILITY_EPS ? 'jw' : 'lhp';

    return {
      index,
      label: `s${index + 1}`,
      pole: { re: sigma, im: Math.abs(p.im) < 1e-5 ? 0 : p.im },
      sigma,
      wd,
      wn,
      zeta,
      tau,
      region,
    };
  });
}

function interpolateCrossing(
  t1: number,
  y1: number,
  t2: number,
  y2: number,
  target: number,
): number {
  const dy = y2 - y1;
  if (Math.abs(dy) < 1e-12) return t2;
  const frac = (target - y1) / dy;
  return t1 + Math.max(0, Math.min(1, frac)) * (t2 - t1);
}

export function analyzeSystem(
  config: SystemConfig,
  tf: CanonicalTF,
  inputType: InputType,
  amplitude: number,
  _tMax: number,
): TelemetrySummary {
  const rawPoles = getPoles(tf);
  const poles = buildPoleInfos(rawPoles);
  const { stability, title, subtitle } = classifyStability(rawPoles);

  // Dominant complex frequency wd
  const complexPole = poles.find((p) => p.wd > 1e-4);
  const wd = complexPole ? complexPole.wd : 0;

  let stepAnnotations: StepAnnotations | null = null;
  let tr: number | null = null;
  let tp: number | null = null;
  let overshootPct: number | null = null;
  let ts: number | null = null;

  const a0 = tf.a[0];
  const dcGain = Math.abs(a0) > 1e-9 ? tf.b0 / a0 : null;

  // Compute step-response transient specs whenever the system is asymptotically stable
  if (stability === 'stable' && dcGain !== null && Math.abs(dcGain * amplitude) > 1e-9) {
    const yss = dcGain * amplitude;
    const signY = Math.sign(yss);
    const absYss = Math.abs(yss);

    // Simulate over a window tuned to the slowest pole decay so Tr, Tp, %OS, Ts remain exact at any timescale
    const slowestDecay = Math.min(...poles.map((p) => Math.abs(p.sigma)));
    const idealT = 10 / Math.max(1e-6, slowestDecay);
    const analysisTMax = Math.max(1e-6, Math.min(1e7, idealT));
    const stepSim = simulateLTI(tf, 'step', amplitude, analysisTMax, 2000);

    const pts = stepSim.points;
    const target10 = 0.1 * absYss;
    const target90 = 0.9 * absYss;

    let tr10: number | null = null;
    let tr90: number | null = null;
    let peakVal = -Infinity;
    let peakTime = 0;

    for (let i = 1; i < pts.length; i++) {
      const prevNorm = pts[i - 1].y * signY;
      const curNorm = pts[i].y * signY;

      if (tr10 === null && prevNorm < target10 && curNorm >= target10) {
        tr10 = interpolateCrossing(pts[i - 1].t, prevNorm, pts[i].t, curNorm, target10);
      }
      if (tr90 === null && prevNorm < target90 && curNorm >= target90) {
        tr90 = interpolateCrossing(pts[i - 1].t, prevNorm, pts[i].t, curNorm, target90);
      }
      if (curNorm > peakVal) {
        peakVal = curNorm;
        peakTime = pts[i].t;
      }
    }

    if (tr10 !== null && tr90 !== null && tr90 >= tr10) {
      tr = tr90 - tr10;
    }

    // Peak time & overshoot: only meaningful if response actually exceeds yss (> 0.05% overshoot)
    const rawOS = ((peakVal - absYss) / absYss) * 100;
    if (rawOS > 0.05) {
      overshootPct = rawOS;
      tp = peakTime;
    } else {
      overshootPct = 0;
      tp = null;
    }

    // 2% Settling time: scan backwards from end for last point outside ±2% band
    const bandTol = 0.02 * absYss;
    let lastOutsideIdx = -1;
    for (let i = pts.length - 1; i >= 0; i--) {
      if (Math.abs(pts[i].y - yss) > bandTol) {
        lastOutsideIdx = i;
        break;
      }
    }
    if (lastOutsideIdx >= 0 && lastOutsideIdx < pts.length - 1) {
      const pOut = pts[lastOutsideIdx];
      const pIn = pts[lastOutsideIdx + 1];
      const boundary = pOut.y > yss ? yss + bandTol : yss - bandTol;
      ts = interpolateCrossing(pOut.t, pOut.y, pIn.t, pIn.y, boundary);
    } else if (lastOutsideIdx === -1) {
      ts = 0;
    }

    stepAnnotations = {
      yss,
      bandUpper: yss + bandTol,
      bandLower: yss - bandTol,
      tr,
      tr10Time: tr10,
      tr90Time: tr90,
      tp,
      yPeak: tp !== null ? peakVal * signY : null,
      overshootPct,
      ts,
    };
  }

  // Final Value y(∞) and Steady-State Error e_ss for the active test input
  let finalValueText = '—';
  let steadyStateErrorText = '—';

  if (stability === 'unstable') {
    finalValueText = '∞ (Diverges)';
    steadyStateErrorText = '∞ (Unbounded)';
  } else if (stability === 'marginal') {
    const hasOriginPole = poles.some((p) => Math.abs(p.sigma) <= STABILITY_EPS && p.wd <= 1e-4);
    if (hasOriginPole) {
      if (inputType === 'impulse') {
        // 1/s impulse response -> constant step
        finalValueText = formatNum(amplitude * tf.b0, 3);
        steadyStateErrorText = formatNum(-amplitude * tf.b0, 3);
      } else {
        finalValueText = '∞ (Integrator)';
        steadyStateErrorText = '∞';
      }
    } else {
      if (inputType === 'impulse' || inputType === 'step') {
        finalValueText = 'Oscillatory';
        steadyStateErrorText = 'Oscillatory';
      } else {
        finalValueText = '∞ (Growing)';
        steadyStateErrorText = '∞';
      }
    }
  } else {
    // Asymptotically stable
    const Kdc = dcGain ?? 0;
    if (inputType === 'impulse') {
      finalValueText = '0.000';
      steadyStateErrorText = '0.000';
    } else if (inputType === 'step') {
      const yInf = amplitude * Kdc;
      const eInf = amplitude - yInf;
      finalValueText = formatNum(yInf, 3);
      steadyStateErrorText = formatNum(eInf, 3);
    } else if (inputType === 'ramp') {
      finalValueText = '∞ (Ramp)';
      // For unit DC gain (|Kdc - 1| < 1e-4), finite velocity error e_ss = A * (a1 / a0) for 2nd/3rd or A * tau for 1st
      if (Math.abs(Kdc - 1) < 1e-4) {
        const lagCoeff = tf.order === 1 ? 1 / tf.a[0] : tf.a[1] / tf.a[0];
        steadyStateErrorText = formatNum(amplitude * lagCoeff, 3);
      } else {
        steadyStateErrorText = '∞';
      }
    } else {
      // Parabolic
      finalValueText = '∞ (Parabolic)';
      steadyStateErrorText = '∞';
    }
  }

  const insightText = generateInsight(config, poles, stability, inputType, ts, overshootPct);

  return {
    stability,
    stabilityTitle: title,
    stabilitySubtitle: subtitle,
    poles,
    tr,
    tp,
    overshootPct,
    ts,
    wd,
    finalValueText,
    steadyStateErrorText,
    stepAnnotations,
    insightText,
  };
}

function generateInsight(
  config: SystemConfig,
  poles: PoleInfo[],
  stability: StabilityClass,
  inputType: InputType,
  ts: number | null,
  overshootPct: number | null,
): string {
  const inputLabel =
    inputType === 'impulse'
      ? 'impulse'
      : inputType === 'step'
        ? 'step'
        : inputType === 'ramp'
          ? 'ramp'
          : 'parabolic';

  if (stability === 'unstable') {
    const rhp = poles.filter((p) => p.region === 'rhp');
    if (rhp.length > 0) {
      const maxSig = Math.max(...rhp.map((p) => p.sigma));
      const hasOsc = rhp.some((p) => p.wd > 1e-3);
      const oscPole = rhp.find((p) => p.wd > 1e-3);
      if (hasOsc && oscPole) {
        return `Unstable complex poles at +${formatNum(oscPole.sigma, 2)} ± j${formatNum(oscPole.wd, 2)} lie in the RHP. The positive real part σ = +${formatNum(oscPole.sigma, 2)} drives an exponentially growing envelope e^(+${formatNum(oscPole.sigma, 2)}t) while ωd = ${formatNum(oscPole.wd, 2)} rad/s induces diverging oscillations under the ${inputLabel} excitation.`;
      }
      return `Unstable real pole at σ = +${formatNum(maxSig, 2)} lies in the RHP, creating a monotonic exponential divergence e^(+${formatNum(maxSig, 2)}t) that grows without bound for the ${inputLabel} input.`;
    }
    return `Repeated poles on the jω-axis introduce polynomial growth terms (t·sin(ωt) or t), causing the ${inputLabel} response to diverge unboundedly.`;
  }

  if (stability === 'marginal') {
    const jwOsc = poles.find((p) => p.region === 'jw' && p.wd > 1e-3);
    if (jwOsc) {
      const period = (2 * Math.PI) / jwOsc.wd;
      return `Undamped conjugate poles sit directly on the jω-axis at ±j${formatNum(jwOsc.wd, 2)} (ζ = 0, σ = 0). With zero exponential decay, the response exhibits sustained sinusoidal oscillation at ωd = ${formatNum(jwOsc.wd, 2)} rad/s (period T = ${formatNum(period, 2)} s).`;
    }
    return `A simple pole at the origin (s = 0) acts as a pure integrator, producing bounded output for an impulse input and steady linear accumulation for a step input.`;
  }

  // Stable systems
  if (config.order === 1) {
    const p = poles[0];
    const tau = p.tau ?? 1;
    return `Real LHP pole at p₁ = ${formatNum(p.sigma, 2)} gives time constant τ = ${formatNum(tau, 2)} s. The ${inputLabel} response is purely exponential (e^(${formatNum(p.sigma, 2)}t)) with zero overshoot, reaching 63.2% of its final shift in τ = ${formatNum(tau, 2)} s and settling within 2% at Ts ≈ ${ts !== null ? formatNum(ts, 2) : formatNum(4 * tau, 2)} s.`;
  }

  if (config.order === 2) {
    const cPole = poles.find((p) => p.wd > 1e-3);
    if (cPole) {
      const zeta = cPole.zeta ?? 0;
      return `Conjugate poles at ${formatNum(cPole.sigma, 2)} ± j${formatNum(cPole.wd, 2)} lie in the LHP with damping ratio ζ = ${formatNum(zeta, 3)}. The imaginary frequency ωd = ${formatNum(cPole.wd, 2)} rad/s drives damped oscillation (${overshootPct !== null ? `${formatNum(overshootPct, 1)}% step overshoot` : 'ringing'}), while σ = ${formatNum(cPole.sigma, 2)} sets the decay envelope e^(${formatNum(cPole.sigma, 2)}t) and 2% settling time Ts ≈ ${ts !== null ? formatNum(ts, 2) : '—'} s.`;
    }
    const [pA, pB] = poles;
    const isCritical = Math.abs(pA.sigma - pB.sigma) < 0.05;
    if (isCritical) {
      return `Repeated real poles at s = ${formatNum(pA.sigma, 2)} (ζ = 1.000) produce a critically damped trajectory — the fastest non-oscillatory response possible with 0% overshoot and Ts ≈ ${ts !== null ? formatNum(ts, 2) : '—'} s.`;
    }
    const slower = pA.sigma > pB.sigma ? pA : pB;
    const faster = pA.sigma > pB.sigma ? pB : pA;
    return `Two distinct real LHP poles at ${formatNum(slower.sigma, 2)} and ${formatNum(faster.sigma, 2)} create an overdamped, non-oscillatory response. The slower pole at σ = ${formatNum(slower.sigma, 2)} dominates the decay tail and dictates the 2% settling time Ts ≈ ${ts !== null ? formatNum(ts, 2) : '—'} s.`;
  }

  // 3rd-Order stable
  const cPole = poles.find((p) => p.wd > 1e-3);
  const realPoles = poles.filter((p) => p.wd <= 1e-3);
  if (cPole && realPoles.length === 1) {
    const p3 = realPoles[0];
    const ratio = Math.abs(cPole.sigma) > 1e-5 ? Math.abs(p3.sigma / cPole.sigma) : Infinity;
    const domNote =
      ratio >= 5
        ? `Because |p₃ / σ₁,₂| = ${formatNum(ratio, 1)} ≥ 5, the real pole decays rapidly and the 2nd-order dominant-pole approximation closely matches the full response.`
        : ratio >= 1.5
          ? `With |p₃ / σ₁,₂| = ${formatNum(ratio, 1)} < 5, the real pole noticeably slows rise time and dampens overshoot relative to the 2nd-order approximation.`
          : `Because the real pole p₃ = ${formatNum(p3.sigma, 2)} lies near or closer to the jω-axis than the complex pair (ratio ${formatNum(ratio, 2)}), it strongly dominates the transient tail.`;
    return `3rd-order poles at ${formatNum(cPole.sigma, 2)} ± j${formatNum(cPole.wd, 2)} and p₃ = ${formatNum(p3.sigma, 2)} (τ₃ = ${p3.tau !== null ? formatNum(p3.tau, 2) : '—'} s). ${domNote}`;
  }

  const sortedReal = [...poles].sort((a, b) => b.sigma - a.sigma);
  return `Three real LHP poles at ${sortedReal.map((p) => formatNum(p.sigma, 2)).join(', ')} yield a sluggish, monotonic response governed primarily by the rightmost pole at σ = ${formatNum(sortedReal[0].sigma, 2)} (Ts ≈ ${ts !== null ? formatNum(ts, 2) : '—'} s).`;
}

// --- Formatting Helpers & LaTeX Builders ---

export function formatNum(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return '—';
  const cleaned = Math.abs(val) < 1e-9 ? 0 : val;
  if (Math.abs(cleaned) >= 1e5 || (Math.abs(cleaned) > 0 && Math.abs(cleaned) < 1e-3)) {
    return cleaned.toExponential(2);
  }
  return cleaned.toFixed(decimals);
}

export function formatSignedTerm(coeff: number, variable: string, isFirst = false): string {
  const c = Math.abs(coeff) < 1e-6 ? 0 : coeff;
  if (c === 0) return '';
  const absStr = formatCompact(Math.abs(c));
  const showCoeff = variable === '' || Math.abs(Math.abs(c) - 1) > 1e-4;
  const term = `${showCoeff ? absStr : ''}${variable}`;
  if (isFirst) {
    return c < 0 ? `-${term}` : term;
  }
  return c < 0 ? ` - ${term}` : ` + ${term}`;
}

export function formatCompact(val: number): string {
  if (!Number.isFinite(val)) return '0';
  const cleaned = Math.abs(val) < 1e-7 ? 0 : val;
  if (Math.abs(cleaned) >= 1e4 || (Math.abs(cleaned) > 0 && Math.abs(cleaned) < 1e-3)) {
    return cleaned.toExponential(2);
  }
  return parseFloat(cleaned.toFixed(3)).toString();
}

export function buildTransferFunctionLatex(config: SystemConfig, tf: CanonicalTF): {
  transferLatex: string;
  charEqLatex: string;
} {
  if (config.order === 1) {
    const { K, tau, p1 } = config.first;
    if (Math.abs(p1) < 1e-6) {
      return {
        transferLatex: `G(s) = \\frac{${formatCompact(K)}}{s}`,
        charEqLatex: `s = 0`,
      };
    }
    const denomStd = `${formatCompact(tau)}s + 1`;
    const poleDenom = `s${formatSignedTerm(-p1, '')}`;
    return {
      transferLatex: `G(s) = \\frac{${formatCompact(K)}}{${denomStd}} = \\frac{${formatCompact(tf.b0)}}{${poleDenom}}`,
      charEqLatex: `${poleDenom} = 0`,
    };
  }

  if (config.order === 2) {
    const [a0, a1] = tf.a;
    const denomPoly = `s^2${formatSignedTerm(a1, 's')}${formatSignedTerm(a0, '')}`;
    return {
      transferLatex: `G(s) = \\frac{${formatCompact(tf.b0)}}{${denomPoly}}`,
      charEqLatex: `${denomPoly} = 0`,
    };
  }

  // 3rd order
  const [a0, a1, a2] = tf.a;
  const denomPoly = `s^3${formatSignedTerm(a2, 's^2')}${formatSignedTerm(a1, 's')}${formatSignedTerm(a0, '')}`;

  if (config.thirdMode === 'cascade') {
    const { K, wn, zeta, tau3 } = config.third;
    const q1 = 2 * zeta * wn;
    const q0 = wn * wn;
    const quadStr = `s^2${formatSignedTerm(q1, 's')}${formatSignedTerm(q0, '')}`;
    const numStd = formatCompact(K * q0);
    return {
      transferLatex: `G(s) = \\frac{${numStd}}{(${formatCompact(tau3)}s + 1)(${quadStr})}`,
      charEqLatex: `${denomPoly} = 0`,
    };
  }

  return {
    transferLatex: `G(s) = \\frac{${formatCompact(tf.b0)}}{${denomPoly}}`,
    charEqLatex: `${denomPoly} = 0`,
  };
}
