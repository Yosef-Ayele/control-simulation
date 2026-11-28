export type SystemOrder = 1 | 2 | 3;
export type SecondOrderMode = 'standard' | 'polynomial';
export type ThirdOrderMode = 'cascade' | 'polynomial';
export type InputType = 'impulse' | 'step' | 'ramp' | 'parabolic';
export type DockPosition = 'left' | 'right' | 'bottom';

export interface Complex {
  re: number;
  im: number;
}

export interface SystemConfig {
  order: SystemOrder;
  // 1st-Order parameters: G(s) = K / (tau * s + 1) = (K/tau) / (s - p1)
  first: {
    K: number;
    tau: number; // non-zero; negative tau corresponds to RHP pole p1 = -1/tau > 0
    p1: number; // real pole = -1/tau
  };
  // 2nd-Order parameters
  secondMode: SecondOrderMode;
  second: {
    // Standard form: K * wn^2 / (s^2 + 2*zeta*wn*s + wn^2)
    K: number;
    wn: number;
    zeta: number;
    // Polynomial form: b0 / (s^2 + a1*s + a0)
    b0: number;
    a1: number;
    a0: number;
  };
  // 3rd-Order parameters
  thirdMode: ThirdOrderMode;
  third: {
    // Cascade form: K * wn^2 / ((tau3*s + 1)(s^2 + 2*zeta*wn*s + wn^2))
    K: number;
    wn: number;
    zeta: number;
    tau3: number;
    p3: number;
    // General polynomial form: b0 / (s^3 + a2*s^2 + a1*s + a0)
    b0: number;
    a2: number;
    a1: number;
    a0: number;
  };
}

/** Monic denominator transfer function: G(s) = b0 / (s^n + a_{n-1}s^{n-1} + ... + a_0) */
export interface CanonicalTF {
  order: SystemOrder;
  b0: number;
  /** [a0] for 1st, [a0, a1] for 2nd, [a0, a1, a2] for 3rd */
  a: number[];
}

export interface SimulationPoint {
  t: number;
  y: number;
  r: number;
  e: number;
  yDom?: number;
}

export interface SimulationResult {
  points: SimulationPoint[];
  diverged: boolean;
  divergeTime: number | null;
  clampLimit: number;
  yMin: number;
  yMax: number;
}

export interface PresetDefinition {
  id: string;
  label: string;
  shortLabel: string;
  order: SystemOrder;
  apply: (prev: SystemConfig) => SystemConfig;
  recommendedInput?: InputType;
}

const EPS = 1e-7;
const DIVERGENCE_LIMIT = 1e6;

// --- Complex Arithmetic ---

export function cAdd(a: Complex, b: Complex): Complex {
  return { re: a.re + b.re, im: a.im + b.im };
}

export function cSub(a: Complex, b: Complex): Complex {
  return { re: a.re - b.re, im: a.im - b.im };
}

export function cMul(a: Complex, b: Complex): Complex {
  return {
    re: a.re * b.re - a.im * b.im,
    im: a.re * b.im + a.im * b.re,
  };
}

export function cDiv(a: Complex, b: Complex): Complex {
  const denom = b.re * b.re + b.im * b.im;
  if (denom < 1e-30) {
    return { re: 0, im: 0 };
  }
  return {
    re: (a.re * b.re + a.im * b.im) / denom,
    im: (a.im * b.re - a.re * b.im) / denom,
  };
}

export function cAbs(a: Complex): number {
  return Math.hypot(a.re, a.im);
}

function evalMonicPoly(coeffsAsc: number[], z: Complex): Complex {
  // coeffsAsc = [a0, a1, ..., a_{n-1}], leading coeff = 1
  let acc: Complex = { re: 1, im: 0 };
  for (let i = coeffsAsc.length - 1; i >= 0; i--) {
    acc = cAdd(cMul(acc, z), { re: coeffsAsc[i], im: 0 });
  }
  return acc;
}

function solveQuadratic(a1: number, a0: number): Complex[] {
  const disc = a1 * a1 - 4 * a0;
  if (disc >= 0) {
    const s = Math.sqrt(disc);
    const r1 = (-a1 + s) / 2;
    const r2 = (-a1 - s) / 2;
    return [
      { re: cleanZero(r1), im: 0 },
      { re: cleanZero(r2), im: 0 },
    ];
  }
  const re = cleanZero(-a1 / 2);
  const im = Math.sqrt(-disc) / 2;
  return [
    { re, im },
    { re, im: -im },
  ];
}

/**
 * Durand-Kerner (Weierstrass) polynomial root finder for monic cubics:
 * s^3 + a2*s^2 + a1*s + a0 = 0
 */
export function solveCubicDurandKerner(a2: number, a1: number, a0: number): Complex[] {
  // Exact shortcut if a0 == 0
  if (Math.abs(a0) < 1e-12) {
    return [{ re: 0, im: 0 }, ...solveQuadratic(a2, a1)];
  }

  const coeffs = [a0, a1, a2];
  // Estimate Cauchy radius for well-scaled initial guesses
  const radius = Math.max(1, 1 + Math.max(Math.abs(a0), Math.abs(a1), Math.abs(a2)) * 0.5);
  const shift = -a2 / 3;

  // Asymmetric angles prevent symmetry stagnation
  const roots: Complex[] = [
    { re: shift + radius * Math.cos(0.31), im: radius * Math.sin(0.31) },
    { re: shift + radius * Math.cos(0.31 + (2 * Math.PI) / 3), im: radius * Math.sin(0.31 + (2 * Math.PI) / 3) },
    { re: shift + radius * Math.cos(0.31 + (4 * Math.PI) / 3), im: radius * Math.sin(0.31 + (4 * Math.PI) / 3) },
  ];

  const maxIter = 200;
  for (let iter = 0; iter < maxIter; iter++) {
    let maxStep = 0;
    for (let i = 0; i < 3; i++) {
      const fz = evalMonicPoly(coeffs, roots[i]);
      let denom: Complex = { re: 1, im: 0 };
      for (let j = 0; j < 3; j++) {
        if (i !== j) {
          denom = cMul(denom, cSub(roots[i], roots[j]));
        }
      }
      if (cAbs(denom) < 1e-18) {
        // Small deterministic perturbation for repeated roots
        roots[i] = { re: roots[i].re + 1e-4 * (i + 1), im: roots[i].im + 1e-4 * (i - 1) };
        continue;
      }
      const delta = cDiv(fz, denom);
      roots[i] = cSub(roots[i], delta);
      maxStep = Math.max(maxStep, cAbs(delta));
    }
    if (maxStep < 1e-12) {
      break;
    }
  }

  // Polish & enforce exact real/conjugate cleanliness
  const cleaned = roots.map((r) => ({
    re: cleanZero(r.re),
    im: Math.abs(r.im) < 1e-5 ? 0 : r.im,
  }));

  // Group complex conjugates cleanly
  const complexOnes = cleaned.filter((r) => Math.abs(r.im) >= 1e-5);
  const realOnes = cleaned.filter((r) => Math.abs(r.im) < 1e-5);

  if (complexOnes.length === 2 && realOnes.length === 1) {
    const avgRe = cleanZero((complexOnes[0].re + complexOnes[1].re) / 2);
    const avgIm = (Math.abs(complexOnes[0].im) + Math.abs(complexOnes[1].im)) / 2;
    return [
      { re: avgRe, im: avgIm },
      { re: avgRe, im: -avgIm },
      { re: cleanZero(realOnes[0].re), im: 0 },
    ];
  }

  // Sort real poles from rightmost (dominant) to leftmost
  return cleaned.sort((p, q) => {
    if (Math.abs(p.im) !== Math.abs(q.im)) {
      return Math.abs(q.im) - Math.abs(p.im);
    }
    return q.re - p.re;
  });
}

export function cleanZero(v: number): number {
  return Math.abs(v) < 1e-9 ? 0 : v;
}

// --- Canonical Transfer Function & Pole Computation ---

export function getCanonicalTF(config: SystemConfig): CanonicalTF {
  if (config.order === 1) {
    const { K, p1 } = config.first;
    // G(s) = (K / tau) / (s + 1/tau) = (-K * p1) / (s - p1)
    // Special case if p1 === 0 (pure integrator): G(s) = K / s
    if (Math.abs(p1) < 1e-9) {
      return { order: 1, b0: K, a: [0] };
    }
    return {
      order: 1,
      b0: -K * p1,
      a: [-p1],
    };
  }

  if (config.order === 2) {
    const { b0, a1, a0 } = config.second;
    return {
      order: 2,
      b0,
      a: [a0, a1],
    };
  }

  const { b0, a2, a1, a0 } = config.third;
  return {
    order: 3,
    b0,
    a: [a0, a1, a2],
  };
}

export function getDominantSecondOrderTF(config: SystemConfig): CanonicalTF | null {
  if (config.order !== 3) return null;
  const { K, wn, zeta } = config.third;
  if (!Number.isFinite(wn) || wn <= 0) return null;
  return {
    order: 2,
    b0: K * wn * wn,
    a: [wn * wn, 2 * zeta * wn],
  };
}

export function getPoles(tf: CanonicalTF): Complex[] {
  if (tf.order === 1) {
    return [{ re: cleanZero(-tf.a[0]), im: 0 }];
  }
  if (tf.order === 2) {
    return solveQuadratic(tf.a[1], tf.a[0]);
  }
  return solveCubicDurandKerner(tf.a[2], tf.a[1], tf.a[0]);
}

// --- Bidirectional Parameter Sync Helpers ---

export function updateFirstFromK(config: SystemConfig, K: number): SystemConfig {
  return {
    ...config,
    first: { ...config.first, K },
  };
}

export function updateFirstFromTau(config: SystemConfig, tau: number): SystemConfig {
  const safeTau = Math.abs(tau) < 1e-12 ? (tau >= 0 ? 1e-12 : -1e-12) : tau;
  return {
    ...config,
    first: {
      ...config.first,
      tau: safeTau,
      p1: -1 / safeTau,
    },
  };
}

export function updateFirstFromPole(config: SystemConfig, p1: number): SystemConfig {
  const tau = Math.abs(p1) < 1e-12 ? 1e12 : -1 / p1;
  return {
    ...config,
    first: {
      ...config.first,
      p1: cleanZero(p1),
      tau,
    },
  };
}

export function updateSecondFromStandard(
  config: SystemConfig,
  patch: Partial<{ K: number; wn: number; zeta: number }>,
): SystemConfig {
  const K = patch.K ?? config.second.K;
  const wn = Math.max(1e-12, patch.wn ?? config.second.wn);
  const zeta = patch.zeta ?? config.second.zeta;
  const a0 = wn * wn;
  const a1 = 2 * zeta * wn;
  const b0 = K * a0;
  return {
    ...config,
    second: { K, wn, zeta, b0, a1, a0 },
  };
}

export function updateSecondFromPolynomial(
  config: SystemConfig,
  patch: Partial<{ b0: number; a1: number; a0: number }>,
): SystemConfig {
  const b0 = patch.b0 ?? config.second.b0;
  const a1 = patch.a1 ?? config.second.a1;
  const a0 = patch.a0 ?? config.second.a0;

  let wn = config.second.wn;
  let zeta = config.second.zeta;
  let K = config.second.K;

  if (a0 > 1e-9) {
    wn = Math.sqrt(a0);
    zeta = a1 / (2 * wn);
    K = b0 / a0;
  } else {
    wn = Math.sqrt(Math.max(1e-6, Math.abs(a0)));
    zeta = a1 / (2 * wn);
  }

  return {
    ...config,
    second: { K, wn, zeta, b0, a1, a0 },
  };
}

export function updateSecondFromComplexPoles(
  config: SystemConfig,
  sigma: number,
  wd: number,
): SystemConfig {
  const safeWd = Math.max(0, wd);
  const a1 = cleanZero(-2 * sigma);
  const a0 = cleanZero(sigma * sigma + safeWd * safeWd);
  // Preserve DC gain K if a0 > 0, else keep b0
  const K = config.second.K;
  const b0 = a0 > 1e-6 ? K * a0 : config.second.b0;
  return updateSecondFromPolynomial(config, { b0, a1, a0 });
}

export function updateSecondFromRealPoles(
  config: SystemConfig,
  p1: number,
  p2: number,
): SystemConfig {
  const a1 = cleanZero(-(p1 + p2));
  const a0 = cleanZero(p1 * p2);
  const K = config.second.K;
  const b0 = a0 > 1e-6 ? K * a0 : config.second.b0;
  return updateSecondFromPolynomial(config, { b0, a1, a0 });
}

export function updateThirdFromCascade(
  config: SystemConfig,
  patch: Partial<{ K: number; wn: number; zeta: number; tau3: number; p3: number }>,
): SystemConfig {
  const K = patch.K ?? config.third.K;
  const wn = Math.max(1e-12, patch.wn ?? config.third.wn);
  const zeta = patch.zeta ?? config.third.zeta;

  let tau3 = config.third.tau3;
  let p3 = config.third.p3;

  if (patch.tau3 !== undefined) {
    tau3 = Math.abs(patch.tau3) < 1e-12 ? (patch.tau3 >= 0 ? 1e-12 : -1e-12) : patch.tau3;
    p3 = -1 / tau3;
  } else if (patch.p3 !== undefined) {
    p3 = Math.abs(patch.p3) < 1e-12 ? (patch.p3 >= 0 ? 1e-12 : -1e-12) : patch.p3;
    tau3 = -1 / p3;
  }

  // (tau3*s + 1)(s^2 + 2*zeta*wn*s + wn^2) / tau3 = (s - p3)(s^2 + 2*zeta*wn*s + wn^2)
  const negP3 = -p3; // = 1 / tau3
  const a2 = cleanZero(2 * zeta * wn + negP3);
  const a1 = cleanZero(wn * wn + 2 * zeta * wn * negP3);
  const a0 = cleanZero(wn * wn * negP3);
  const b0 = cleanZero(K * wn * wn * negP3);

  return {
    ...config,
    third: { K, wn, zeta, tau3, p3, b0, a2, a1, a0 },
  };
}

export function updateThirdFromPolynomial(
  config: SystemConfig,
  patch: Partial<{ b0: number; a2: number; a1: number; a0: number }>,
): SystemConfig {
  const b0 = patch.b0 ?? config.third.b0;
  const a2 = patch.a2 ?? config.third.a2;
  const a1 = patch.a1 ?? config.third.a1;
  const a0 = patch.a0 ?? config.third.a0;

  const roots = solveCubicDurandKerner(a2, a1, a0);
  // Identify one real root for p3 and remaining quadratic for (wn, zeta)
  const realRoots = roots.filter((r) => Math.abs(r.im) < 1e-5);
  let p3 = config.third.p3;
  let tau3 = config.third.tau3;
  let wn = config.third.wn;
  let zeta = config.third.zeta;
  let K = config.third.K;

  if (realRoots.length >= 1) {
    // If there is 1 real root + 2 complex roots, realRoots[0] is uniquely p3.
    // If 3 real roots, pick the fastest (most negative / largest magnitude) as p3.
    const chosen =
      realRoots.length === 1
        ? realRoots[0]
        : [...realRoots].sort((x, y) => Math.abs(y.re) - Math.abs(x.re))[0];
    p3 = chosen.re;
    tau3 = Math.abs(p3) < 1e-5 ? 1e5 : -1 / p3;

    // Synthetic division of s^3 + a2*s^2 + a1*s + a0 by (s - p3):
    // q(s) = s^2 + q1*s + q0
    const q1 = a2 + p3;
    const q0 = a1 + p3 * q1;
    if (q0 > 1e-9) {
      wn = Math.sqrt(q0);
      zeta = q1 / (2 * wn);
    }
    if (Math.abs(a0) > 1e-9) {
      K = b0 / a0;
    }
  }

  return {
    ...config,
    third: { K, wn, zeta, tau3, p3, b0, a2, a1, a0 },
  };
}

/** Update system state when a user drags a pole on the s-plane */
export function updateConfigFromPoleDrag(
  config: SystemConfig,
  poleIndex: number,
  targetRe: number,
  targetIm: number,
  axisExtent: number,
): SystemConfig {
  // Magnetic snap to jw-axis (sigma = 0) and real axis (im = 0)
  const snapThreshold = axisExtent * 0.028;
  const re = Math.abs(targetRe) < snapThreshold ? 0 : targetRe;
  const im = Math.abs(targetIm) < snapThreshold ? 0 : targetIm;

  if (config.order === 1) {
    const clampedP1 = Math.abs(re) < 0.02 ? (re >= 0 ? 0.02 : -0.02) : re;
    return updateFirstFromPole(config, clampedP1);
  }

  if (config.order === 2) {
    const currentPoles = getPoles(getCanonicalTF(config));
    const isCurrentlyComplex = Math.abs(currentPoles[0].im) > 1e-4;

    if (isCurrentlyComplex) {
      if (Math.abs(im) < snapThreshold) {
        // Snapped onto real axis -> critically damped double pole at (re, 0)
        return updateSecondFromRealPoles(config, re, re);
      }
      return updateSecondFromComplexPoles(config, re, Math.abs(im));
    } else {
      // Currently two real poles
      if (Math.abs(im) >= snapThreshold * 1.4) {
        // User pulled vertically off the real axis -> spawn complex conjugate pair
        return updateSecondFromComplexPoles(config, re, Math.abs(im));
      }
      const otherIdx = poleIndex === 0 ? 1 : 0;
      const otherRe = currentPoles[otherIdx]?.re ?? re;
      return updateSecondFromRealPoles(config, re, otherRe);
    }
  }

  // 3rd-order drag handling
  const currentPoles = getPoles(getCanonicalTF(config));
  if (currentPoles.length < 3) return config;

  const draggedPole = currentPoles[poleIndex] ?? currentPoles[0];
  const isDraggedComplex = Math.abs(draggedPole.im) > 1e-4;

  // Find partner(s)
  if (isDraggedComplex) {
    // Identify the unique real pole
    const realPole = currentPoles.find((p) => Math.abs(p.im) < 1e-4) ?? { re: config.third.p3, im: 0 };
    const p3 = Math.abs(realPole.re) < 0.02 ? -0.02 : realPole.re;
    const wd = Math.abs(im) < snapThreshold ? 0 : Math.abs(im);
    const q1 = -2 * re;
    const q0 = re * re + wd * wd;
    // Multiply (s - p3)(s^2 + q1*s + q0)
    const a2 = q1 - p3;
    const a1 = q0 - p3 * q1;
    const a0 = -p3 * q0;
    const b0 = Math.abs(a0) > 1e-6 ? config.third.K * a0 : config.third.b0;
    return updateThirdFromPolynomial(config, { b0, a2, a1, a0 });
  } else {
    // Dragging a real pole in 3rd order
    const others = currentPoles.filter((_, idx) => idx !== poleIndex);
    const othersAreComplex = others.length === 2 && Math.abs(others[0].im) > 1e-4;

    if (othersAreComplex) {
      // Dragging the isolated real pole along the real axis
      const p3 = re;
      const cRe = others[0].re;
      const cIm = Math.abs(others[0].im);
      const q1 = -2 * cRe;
      const q0 = cRe * cRe + cIm * cIm;
      const a2 = q1 - p3;
      const a1 = q0 - p3 * q1;
      const a0 = -p3 * q0;
      const b0 = Math.abs(a0) > 1e-6 ? config.third.K * a0 : config.third.b0;
      return updateThirdFromPolynomial(config, { b0, a2, a1, a0 });
    } else {
      // All 3 poles are currently real
      const pOther1 = others[0]?.re ?? -1;
      const pOther2 = others[1]?.re ?? -2;
      if (Math.abs(im) >= snapThreshold * 1.6) {
        // Pull off real axis -> pair with closest other real pole as complex conjugate pair
        const d1 = Math.abs(draggedPole.re - pOther1);
        const d2 = Math.abs(draggedPole.re - pOther2);
        const keepReal = d1 <= d2 ? pOther2 : pOther1;
        const q1 = -2 * re;
        const q0 = re * re + Math.abs(im) * Math.abs(im);
        const a2 = q1 - keepReal;
        const a1 = q0 - keepReal * q1;
        const a0 = -keepReal * q0;
        const b0 = Math.abs(a0) > 1e-6 ? config.third.K * a0 : config.third.b0;
        return updateThirdFromPolynomial(config, { b0, a2, a1, a0 });
      }
      // Move just this real pole along real axis
      const pA = re;
      const a2 = -(pA + pOther1 + pOther2);
      const a1 = pA * pOther1 + pA * pOther2 + pOther1 * pOther2;
      const a0 = -(pA * pOther1 * pOther2);
      const b0 = Math.abs(a0) > 1e-6 ? config.third.K * a0 : config.third.b0;
      return updateThirdFromPolynomial(config, { b0, a2, a1, a0 });
    }
  }
}

// --- Test Excitation Signal Evaluation ---

export function evalInputSignal(type: InputType, amplitude: number, t: number): number {
  switch (type) {
    case 'impulse':
      return 0; // Dirac delta at t = 0 handled via exact state-space initial condition
    case 'step':
      return amplitude;
    case 'ramp':
      return amplitude * t;
    case 'parabolic':
      return 0.5 * amplitude * t * t;
  }
}

// --- High-Precision Controllable Canonical State-Space RK4 Solver ---

function rk4Derivative(
  x: number[],
  a: number[],
  b0: number,
  u: number,
  out: number[],
): void {
  const n = a.length;
  for (let i = 0; i < n - 1; i++) {
    out[i] = x[i + 1];
  }
  let last = b0 * u;
  for (let i = 0; i < n; i++) {
    last -= a[i] * x[i];
  }
  out[n - 1] = last;
}

const MAX_RK4_TOTAL_STEPS = 250_000;

export function simulateLTI(
  tf: CanonicalTF,
  inputType: InputType,
  amplitude: number,
  tMax: number,
  steps = 1800,
  domTF?: CanonicalTF | null,
): SimulationResult {
  const n = tf.order;
  const safeTMax = Math.max(1e-9, tMax);
  const dtSample = safeTMax / steps;

  // Dynamically scale internal RK4 sub-stepping so |lambda|_max * h <= 0.2
  // (capped at MAX_RK4_TOTAL_STEPS to keep UI responsive at extreme parameter ratios)
  const poles = getPoles(tf);
  const domPoles = domTF ? getPoles(domTF) : [];
  const maxPoleMag = [...poles, ...domPoles].reduce((m, p) => Math.max(m, cAbs(p)), 0);
  const maxSubSteps = Math.max(1, Math.floor(MAX_RK4_TOTAL_STEPS / Math.max(1, steps)));
  const requiredSubSteps =
    maxPoleMag > 0 ? Math.ceil((dtSample * maxPoleMag) / 0.2) : 1;
  const subSteps = Math.min(maxSubSteps, Math.max(1, requiredSubSteps));
  const h = dtSample / subSteps;

  // Scale divergence threshold cleanly so high-gain stable systems (e.g., K = 100000) never falsely clamp
  const hasRhpPole = poles.some((p) => p.re > 1e-5);
  const dcMag = Math.abs(tf.a[0]) > 1e-12 ? Math.abs(tf.b0 / tf.a[0]) : Math.abs(tf.b0);
  const inputScale =
    inputType === 'parabolic'
      ? 0.5 * Math.abs(amplitude) * safeTMax * safeTMax
      : inputType === 'ramp'
        ? Math.abs(amplitude) * safeTMax
        : inputType === 'impulse'
          ? Math.abs(amplitude * tf.b0) * Math.max(1, maxPoleMag)
          : Math.abs(amplitude);
  const expectedScale = Math.max(1, inputScale * Math.max(1, dcMag));
  const clampLimit = hasRhpPole
    ? Math.max(DIVERGENCE_LIMIT, expectedScale * 1e4)
    : Math.max(1e12, expectedScale * 1e6);

  const x = new Array<number>(n).fill(0);
  // Exact Impulse Handling: zero-input response from x(0+) = [0, ..., 0, A * b0]^T
  if (inputType === 'impulse') {
    x[n - 1] = amplitude * tf.b0;
  }

  // Optional 2nd-order dominant-pole approximation simulator running in lockstep
  const hasDom = Boolean(domTF);
  const xDom = hasDom ? [0, 0] : [];
  if (hasDom && domTF && inputType === 'impulse') {
    xDom[1] = amplitude * domTF.b0;
  }

  const k1 = new Array<number>(n).fill(0);
  const k2 = new Array<number>(n).fill(0);
  const k3 = new Array<number>(n).fill(0);
  const k4 = new Array<number>(n).fill(0);
  const tmp = new Array<number>(n).fill(0);

  const dk1 = [0, 0];
  const dk2 = [0, 0];
  const dk3 = [0, 0];
  const dk4 = [0, 0];
  const dTmp = [0, 0];

  const points: SimulationPoint[] = new Array(steps + 1);
  let diverged = false;
  let divergeTime: number | null = null;
  let lastClampedY = 0;
  let yMin = Infinity;
  let yMax = -Infinity;

  const uAt = (time: number) =>
    inputType === 'impulse' ? 0 : evalInputSignal(inputType, amplitude, time);

  const recordPoint = (idx: number, t: number, yVal: number, yDomVal?: number) => {
    const rVal = evalInputSignal(inputType, amplitude, t);
    const eVal = inputType === 'impulse' ? -yVal : rVal - yVal;
    points[idx] = hasDom ? { t, y: yVal, r: rVal, e: eVal, yDom: yDomVal } : { t, y: yVal, r: rVal, e: eVal };
    if (Number.isFinite(yVal)) {
      if (yVal < yMin) yMin = yVal;
      if (yVal > yMax) yMax = yVal;
    }
  };

  recordPoint(0, 0, x[0], hasDom ? xDom[0] : undefined);

  for (let step = 1; step <= steps; step++) {
    const tStart = (step - 1) * dtSample;

    if (!diverged) {
      for (let s = 0; s < subSteps; s++) {
        const tCur = tStart + s * h;
        const u0 = uAt(tCur);
        const uMid = uAt(tCur + 0.5 * h);
        const u1 = uAt(tCur + h);

        rk4Derivative(x, tf.a, tf.b0, u0, k1);
        for (let i = 0; i < n; i++) tmp[i] = x[i] + 0.5 * h * k1[i];
        rk4Derivative(tmp, tf.a, tf.b0, uMid, k2);
        for (let i = 0; i < n; i++) tmp[i] = x[i] + 0.5 * h * k2[i];
        rk4Derivative(tmp, tf.a, tf.b0, uMid, k3);
        for (let i = 0; i < n; i++) tmp[i] = x[i] + h * k3[i];
        rk4Derivative(tmp, tf.a, tf.b0, u1, k4);

        for (let i = 0; i < n; i++) {
          x[i] += (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
        }

        if (!Number.isFinite(x[0]) || Math.abs(x[0]) > clampLimit) {
          diverged = true;
          divergeTime = tCur + h;
          lastClampedY = Math.sign(x[0] || 1) * clampLimit;
          x[0] = lastClampedY;
          break;
        }
      }
    }

    // Integrate dominant 2nd-order approximation if active
    let yDomVal: number | undefined;
    if (hasDom && domTF) {
      let domDiverged = !Number.isFinite(xDom[0]) || Math.abs(xDom[0]) > clampLimit;
      if (!domDiverged) {
        for (let s = 0; s < subSteps; s++) {
          const tCur = tStart + s * h;
          const u0 = uAt(tCur);
          const uMid = uAt(tCur + 0.5 * h);
          const u1 = uAt(tCur + h);

          rk4Derivative(xDom, domTF.a, domTF.b0, u0, dk1);
          dTmp[0] = xDom[0] + 0.5 * h * dk1[0];
          dTmp[1] = xDom[1] + 0.5 * h * dk1[1];
          rk4Derivative(dTmp, domTF.a, domTF.b0, uMid, dk2);
          dTmp[0] = xDom[0] + 0.5 * h * dk2[0];
          dTmp[1] = xDom[1] + 0.5 * h * dk2[1];
          rk4Derivative(dTmp, domTF.a, domTF.b0, uMid, dk3);
          dTmp[0] = xDom[0] + h * dk3[0];
          dTmp[1] = xDom[1] + h * dk3[1];
          rk4Derivative(dTmp, domTF.a, domTF.b0, u1, dk4);

          xDom[0] += (h / 6) * (dk1[0] + 2 * dk2[0] + 2 * dk3[0] + dk4[0]);
          xDom[1] += (h / 6) * (dk1[1] + 2 * dk2[1] + 2 * dk3[1] + dk4[1]);

          if (!Number.isFinite(xDom[0]) || Math.abs(xDom[0]) > clampLimit) {
            xDom[0] = Math.sign(xDom[0] || 1) * clampLimit;
            domDiverged = true;
            break;
          }
        }
      }
      yDomVal = xDom[0];
    }

    const tEnd = step * dtSample;
    const yOut = diverged ? lastClampedY : x[0];
    recordPoint(step, tEnd, yOut, yDomVal);
  }

  if (!Number.isFinite(yMin)) yMin = -1;
  if (!Number.isFinite(yMax)) yMax = 1;

  return {
    points,
    diverged,
    divergeTime,
    clampLimit,
    yMin,
    yMax,
  };
}

// --- Auto-Fit Simulation Duration ---

export function computeAutoFitDuration(tf: CanonicalTF): number {
  const poles = getPoles(tf);
  const maxRe = Math.max(...poles.map((p) => p.re));

  // Unstable system: show clear growth without hitting clamp immediately
  if (maxRe > EPS) {
    const tGrow = Math.max(1e-5, Math.min(1e5, 6 / maxRe));
    return roundNiceDuration(tGrow);
  }

  // Marginally stable (poles on jw axis)
  if (Math.abs(maxRe) <= EPS) {
    const maxIm = Math.max(...poles.map((p) => Math.abs(p.im)));
    if (maxIm > 1e-6) {
      // Show ~4 full cycles
      return roundNiceDuration((4 * 2 * Math.PI) / maxIm);
    }
    return 10;
  }

  // Asymptotically stable: base window on slowest (rightmost) pole
  const slowestDecay = Math.abs(maxRe);
  const settlingApprox = 4.6 / slowestDecay;
  return roundNiceDuration(Math.min(1e6, Math.max(1e-5, settlingApprox * 1.45)));
}

function roundNiceDuration(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 10;
  if (val < 0.1) return parseFloat(val.toPrecision(2));
  if (val <= 2) return Math.round(val * 20) / 20;
  if (val <= 10) return Math.round(val * 2) / 2;
  if (val <= 30) return Math.round(val);
  if (val <= 500) return Math.round(val / 5) * 5;
  return parseFloat(val.toPrecision(3));
}

// --- Initial State & Educational Presets ---

export function createDefaultConfig(): SystemConfig {
  // Default: 2nd-Order Underdamped (K=1, wn=3, zeta=0.25) -> immediately showcases s-plane + ringing
  const wn = 3.0;
  const zeta = 0.25;
  const K = 1.0;
  const tau3 = 0.1;
  const p3 = -10;
  const negP3 = 10;

  return {
    order: 2,
    first: { K: 1.0, tau: 0.5, p1: -2.0 },
    secondMode: 'standard',
    second: {
      K,
      wn,
      zeta,
      b0: K * wn * wn,
      a1: 2 * zeta * wn,
      a0: wn * wn,
    },
    thirdMode: 'cascade',
    third: {
      K: 1.0,
      wn: 2.5,
      zeta: 0.3,
      tau3,
      p3,
      b0: 1.0 * 2.5 * 2.5 * negP3,
      a2: 2 * 0.3 * 2.5 + negP3,
      a1: 2.5 * 2.5 + 2 * 0.3 * 2.5 * negP3,
      a0: 2.5 * 2.5 * negP3,
    },
  };
}

export const PRESETS: PresetDefinition[] = [
  {
    id: 'first-fast',
    label: '1st-Order: Fast (τ = 0.5s)',
    shortLabel: '1st: Fast (τ=0.5s)',
    order: 1,
    apply: (prev) => ({
      ...prev,
      order: 1,
      first: { K: 1.0, tau: 0.5, p1: -2.0 },
    }),
  },
  {
    id: 'first-slow',
    label: '1st-Order: Slow (τ = 3.0s)',
    shortLabel: '1st: Slow (τ=3.0s)',
    order: 1,
    apply: (prev) => ({
      ...prev,
      order: 1,
      first: { K: 1.0, tau: 3.0, p1: -1 / 3 },
    }),
  },
  {
    id: 'second-underdamped',
    label: '2nd-Order: Underdamped (ζ = 0.25)',
    shortLabel: '2nd: Underdamped (ζ=0.25)',
    order: 2,
    apply: (prev) =>
      updateSecondFromStandard({ ...prev, order: 2, secondMode: 'standard' }, { K: 1.0, wn: 3.0, zeta: 0.25 }),
  },
  {
    id: 'second-critical',
    label: '2nd-Order: Critically Damped (ζ = 1.0)',
    shortLabel: '2nd: Critical (ζ=1.0)',
    order: 2,
    apply: (prev) =>
      updateSecondFromStandard({ ...prev, order: 2, secondMode: 'standard' }, { K: 1.0, wn: 2.5, zeta: 1.0 }),
  },
  {
    id: 'second-overdamped',
    label: '2nd-Order: Overdamped (ζ = 2.0)',
    shortLabel: '2nd: Overdamped (ζ=2.0)',
    order: 2,
    apply: (prev) =>
      updateSecondFromStandard({ ...prev, order: 2, secondMode: 'standard' }, { K: 1.0, wn: 2.5, zeta: 2.0 }),
  },
  {
    id: 'marginal',
    label: 'Marginally Stable (ζ = 0)',
    shortLabel: 'Marginal (ζ=0)',
    order: 2,
    apply: (prev) =>
      updateSecondFromStandard({ ...prev, order: 2, secondMode: 'standard' }, { K: 1.0, wn: 2.5, zeta: 0.0 }),
  },
  {
    id: 'unstable-rhp',
    label: 'Unstable RHP Poles (σ = +0.5)',
    shortLabel: 'Unstable (σ=+0.5)',
    order: 2,
    apply: (prev) =>
      updateSecondFromComplexPoles({ ...prev, order: 2, secondMode: 'standard' }, 0.5, 2.5),
  },
  {
    id: 'third-dominant',
    label: '3rd-Order: Dominant Complex Pair',
    shortLabel: '3rd: Dominant Pair',
    order: 3,
    apply: (prev) =>
      updateThirdFromCascade(
        { ...prev, order: 3, thirdMode: 'cascade' },
        { K: 1.0, wn: 2.5, zeta: 0.3, tau3: 0.1 },
      ),
  },
];
