import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  Layers,
  Maximize2,
  Minimize2,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { InputType, SimulationResult } from '../math/ltiEngine';
import { StepAnnotations, formatNum } from '../math/metrics';

interface TimeResponsePlotProps {
  simulation: SimulationResult;
  inputType: InputType;
  amplitude: number;
  tMax: number;
  stepAnnotations: StepAnnotations | null;
  showDomApprox: boolean;
  resetKey?: number;
}

interface TimeViewport {
  tMin: number;
  tMax: number;
  yMin: number;
  yMax: number;
}

const PAD = { top: 24, right: 24, bottom: 38, left: 58 };

function computeNiceTicks(minVal: number, maxVal: number, count = 5): number[] {
  const span = maxVal - minVal;
  if (span <= 1e-12) return [minVal];
  const roughStep = span / Math.max(2, count);
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  const step = norm <= 1.5 ? 1 * mag : norm <= 3 ? 2 * mag : norm <= 7 ? 5 * mag : 10 * mag;

  const ticks: number[] = [];
  const start = Math.ceil(minVal / step) * step;
  for (let v = start; v <= maxVal + step * 1e-4; v += step) {
    ticks.push(Math.abs(v) < 1e-9 ? 0 : parseFloat(v.toPrecision(6)));
  }
  return ticks;
}

function formatAxisTick(v: number): string {
  if (Math.abs(v) < 1e-9) return '0';
  if (Math.abs(v) >= 1e4 || Math.abs(v) < 1e-2) {
    return v.toExponential(1);
  }
  return parseFloat(v.toFixed(2)).toString();
}

export function TimeResponsePlot({
  simulation,
  inputType,
  amplitude,
  tMax,
  stepAnnotations,
  showDomApprox,
  resetKey = 0,
}: TimeResponsePlotProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [size, setSize] = useState({ width: 580, height: 380 });
  const [isExpanded, setIsExpanded] = useState(false);
  const [showInput, setShowInput] = useState(true);
  const [showError, setShowError] = useState(false);
  const [showStepGuides, setShowStepGuides] = useState(true);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const [customView, setCustomView] = useState<TimeViewport | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startView: TimeViewport;
    moved: boolean;
  } | null>(null);
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    startView: TimeViewport;
  } | null>(null);

  const { points, diverged, divergeTime, clampLimit } = simulation;

  // Reset manual zoom/pan when user selects a preset or changes Tmax/input signal
  useEffect(() => {
    setCustomView(null);
  }, [resetKey, tMax, inputType]);

  // Escape key & scroll lock in full-screen mode
  useEffect(() => {
    if (!isExpanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isExpanded]);

  // Measure plot container dynamically for normal and full-screen viewports
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setSize({
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isExpanded]);

  const svgW = Math.max(260, size.width);
  const svgH = Math.max(220, size.height);
  const plotW = Math.max(100, svgW - PAD.left - PAD.right);
  const plotH = Math.max(100, svgH - PAD.top - PAD.bottom);

  // Auto-computed Y bounds across visible curves
  const autoView = useMemo<TimeViewport>(() => {
    let lo = Infinity;
    let hi = -Infinity;

    const consider = (v: number | undefined) => {
      if (v === undefined || !Number.isFinite(v)) return;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    };

    const validEnd = diverged
      ? Math.max(10, points.findIndex((p) => Math.abs(p.y) >= clampLimit))
      : points.length;
    const scanLen = validEnd === -1 ? points.length : validEnd;

    if (diverged) {
      let maxBeforeClamp = 0;
      for (let i = 0; i < scanLen; i++) {
        maxBeforeClamp = Math.max(maxBeforeClamp, Math.abs(points[i].y));
      }
      const cap = Math.min(maxBeforeClamp, Math.max(20, Math.abs(amplitude) * 25));
      lo = -cap;
      hi = cap;
    } else {
      for (let i = 0; i < points.length; i++) {
        const pt = points[i];
        consider(pt.y);
        if (showInput && inputType !== 'impulse') consider(pt.r);
        if (showError) consider(pt.e);
        if (showDomApprox && pt.yDom !== undefined) consider(pt.yDom);
      }
      if (showInput && inputType === 'impulse') {
        consider(amplitude);
        consider(0);
      }
      if (inputType === 'step' && stepAnnotations) {
        consider(stepAnnotations.bandUpper);
        consider(stepAnnotations.bandLower);
      }
      consider(0);
    }

    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      lo = -1;
      hi = 1;
    }

    const span = hi - lo;
    const pad = span < 1e-4 ? 1 : span * 0.14;
    return {
      tMin: 0,
      tMax: Math.max(1e-3, tMax),
      yMin: lo - pad,
      yMax: hi + pad,
    };
  }, [points, diverged, clampLimit, amplitude, tMax, showInput, showError, showDomApprox, inputType, stepAnnotations]);

  const activeView = customView ?? autoView;
  const activeViewRef = useRef<TimeViewport>(activeView);
  activeViewRef.current = activeView;
  const autoViewRef = useRef<TimeViewport>(autoView);
  autoViewRef.current = autoView;

  const { tMin: viewTMin, tMax: viewTMax, yMin: viewYMin, yMax: viewYMax } = activeView;

  const clampTimeViewport = useCallback((next: TimeViewport): TimeViewport => {
    const def = autoViewRef.current;
    const fullTSpan = Math.max(1e-3, def.tMax - def.tMin);
    const fullYSpan = Math.max(1e-3, def.yMax - def.yMin);

    const minTSpan = fullTSpan * 0.01;
    const maxTSpan = fullTSpan * 2.0;
    let tSpan = next.tMax - next.tMin;
    if (tSpan < minTSpan) {
      const mid = (next.tMin + next.tMax) / 2;
      next = { ...next, tMin: mid - minTSpan / 2, tMax: mid + minTSpan / 2 };
      tSpan = minTSpan;
    } else if (tSpan > maxTSpan) {
      const mid = (next.tMin + next.tMax) / 2;
      next = { ...next, tMin: mid - maxTSpan / 2, tMax: mid + maxTSpan / 2 };
      tSpan = maxTSpan;
    }

    // Keep pan within reasonable neighborhood of [0, tMax] so waveform never gets lost
    const minAllowedT = -fullTSpan * 0.15;
    const maxAllowedT = def.tMax + fullTSpan * 0.15;
    let tMinClamped = next.tMin;
    let tMaxClamped = next.tMax;
    if (tMinClamped < minAllowedT) {
      const shift = minAllowedT - tMinClamped;
      tMinClamped += shift;
      tMaxClamped += shift;
    }
    if (tMaxClamped > maxAllowedT) {
      const shift = tMaxClamped - maxAllowedT;
      tMinClamped -= shift;
      tMaxClamped -= shift;
    }
    tMinClamped = Math.max(minAllowedT, tMinClamped);
    tMaxClamped = Math.min(maxAllowedT, Math.max(tMinClamped + minTSpan, tMaxClamped));

    const minYSpan = Math.max(1e-4, fullYSpan * 0.005);
    const maxYSpan = Math.max(1e7, fullYSpan * 25);
    let yMinClamped = next.yMin;
    let yMaxClamped = next.yMax;
    const ySpan = yMaxClamped - yMinClamped;
    if (ySpan < minYSpan) {
      const mid = (yMinClamped + yMaxClamped) / 2;
      yMinClamped = mid - minYSpan / 2;
      yMaxClamped = mid + minYSpan / 2;
    } else if (ySpan > maxYSpan) {
      const mid = (yMinClamped + yMaxClamped) / 2;
      yMinClamped = mid - maxYSpan / 2;
      yMaxClamped = mid + maxYSpan / 2;
    }

    return {
      tMin: tMinClamped,
      tMax: tMaxClamped,
      yMin: yMinClamped,
      yMax: yMaxClamped,
    };
  }, []);

  // Non-passive wheel listener for smooth desktop trackpad pinch & mouse wheel zoom centered on cursor
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const cur = activeViewRef.current;
      const curPlotW = Math.max(100, rect.width - PAD.left - PAD.right);
      const curPlotH = Math.max(100, rect.height - PAD.top - PAD.bottom);

      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const fx = Math.max(0, Math.min(1, (sx - PAD.left) / curPlotW));
      const fy = Math.max(0, Math.min(1, (sy - PAD.top) / curPlotH));

      const curTSpan = cur.tMax - cur.tMin;
      const curYSpan = cur.yMax - cur.yMin;
      const cursorT = cur.tMin + fx * curTSpan;
      const cursorY = cur.yMax - fy * curYSpan;

      const intensity = e.ctrlKey ? 0.009 : 0.0014;
      const factor = Math.max(0.75, Math.min(1.35, Math.exp(e.deltaY * intensity)));

      const nextTSpan = curTSpan * factor;
      const nextYSpan = curYSpan * factor;

      const nextTMin = cursorT - fx * nextTSpan;
      const nextYMax = cursorY + fy * nextYSpan;

      setCustomView(
        clampTimeViewport({
          tMin: nextTMin,
          tMax: nextTMin + nextTSpan,
          yMin: nextYMax - nextYSpan,
          yMax: nextYMax,
        }),
      );
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [clampTimeViewport]);

  const toX = useCallback(
    (t: number) => PAD.left + ((t - viewTMin) / Math.max(1e-9, viewTMax - viewTMin)) * plotW,
    [viewTMin, viewTMax, plotW],
  );
  const toY = useCallback(
    (val: number) => {
      const span = Math.max(1e-9, viewYMax - viewYMin);
      const clamped = Math.max(viewYMin - span * 0.75, Math.min(viewYMax + span * 0.75, val));
      return PAD.top + ((viewYMax - clamped) / span) * plotH;
    },
    [viewYMin, viewYMax, plotH],
  );

  // Slice visible time range so zooming deeply renders full RK4 sample fidelity
  const visibleSlice = useMemo(() => {
    if (points.length === 0) return { start: 0, end: 0, stride: 1 };
    const totalT = Math.max(1e-9, tMax);
    const startIdx = Math.max(0, Math.floor((viewTMin / totalT) * (points.length - 1)) - 2);
    const endIdx = Math.min(points.length - 1, Math.ceil((viewTMax / totalT) * (points.length - 1)) + 2);
    const count = Math.max(1, endIdx - startIdx + 1);
    const stride = Math.max(1, Math.floor(count / Math.max(700, plotW * 1.5)));
    return { start: startIdx, end: endIdx, stride };
  }, [points.length, tMax, viewTMin, viewTMax, plotW]);

  const buildPath = useCallback(
    (selector: (pt: (typeof points)[number]) => number | undefined) => {
      const { start, end, stride } = visibleSlice;
      if (points.length === 0 || end < start) return '';
      let d = '';
      for (let i = start; i <= end; i += stride) {
        const val = selector(points[i]);
        if (val === undefined || !Number.isFinite(val)) continue;
        const x = toX(points[i].t).toFixed(2);
        const y = toY(val).toFixed(2);
        d += d === '' ? `M ${x} ${y}` : ` L ${x} ${y}`;
      }
      const last = points[end];
      if (last) {
        const val = selector(last);
        if (val !== undefined && Number.isFinite(val)) {
          d += ` L ${toX(last.t).toFixed(2)} ${toY(val).toFixed(2)}`;
        }
      }
      return d;
    },
    [points, visibleSlice, toX, toY],
  );

  const yPath = useMemo(() => buildPath((p) => p.y), [buildPath]);
  const rPath = useMemo(
    () => (showInput && inputType !== 'impulse' ? buildPath((p) => p.r) : ''),
    [buildPath, showInput, inputType],
  );
  const ePath = useMemo(() => (showError ? buildPath((p) => p.e) : ''), [buildPath, showError]);
  const domPath = useMemo(
    () => (showDomApprox ? buildPath((p) => p.yDom) : ''),
    [buildPath, showDomApprox],
  );

  const xTicks = useMemo(
    () => computeNiceTicks(viewTMin, viewTMax, isExpanded ? 9 : 6),
    [viewTMin, viewTMax, isExpanded],
  );
  const yTicks = useMemo(
    () => computeNiceTicks(viewYMin, viewYMax, isExpanded ? 7 : 5),
    [viewYMin, viewYMax, isExpanded],
  );

  const clientToLocal = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  const updateHoverFromX = (sx: number) => {
    if (sx < PAD.left || sx > PAD.left + plotW || points.length === 0) {
      setHoverIndex(null);
      return;
    }
    const cur = activeViewRef.current;
    const tAtCursor = cur.tMin + ((sx - PAD.left) / plotW) * (cur.tMax - cur.tMin);
    if (tAtCursor < 0 || tAtCursor > tMax) {
      setHoverIndex(null);
      return;
    }
    const idx = Math.round((tAtCursor / Math.max(1e-9, tMax)) * (points.length - 1));
    setHoverIndex(Math.max(0, Math.min(points.length - 1, idx)));
  };

  const startPinchFromActivePointers = () => {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length < 2) return;
    const [p1, p2] = pts;
    const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    pinchStartRef.current = {
      dist,
      midX: (p1.x + p2.x) / 2,
      midY: (p1.y + p2.y) / 2,
      startView: activeViewRef.current,
    };
    panStartRef.current = null;
    setIsPanning(false);
    setHoverIndex(null);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const loc = clientToLocal(e.clientX, e.clientY);
    if (!loc) return;

    pointersRef.current.set(e.pointerId, { x: loc.x, y: loc.y });
    e.currentTarget.setPointerCapture(e.pointerId);

    if (pointersRef.current.size >= 2) {
      startPinchFromActivePointers();
      return;
    }

    panStartRef.current = {
      pointerId: e.pointerId,
      startX: loc.x,
      startY: loc.y,
      startView: activeViewRef.current,
      moved: false,
    };

    // On touch tap, immediately show crosshair until pointer moves past pan threshold
    if (e.pointerType === 'touch') {
      updateHoverFromX(loc.x);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const loc = clientToLocal(e.clientX, e.clientY);
    if (!loc) return;

    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: loc.x, y: loc.y });
    }

    // 1. Two-finger pinch-to-zoom + midpoint pan
    if (pointersRef.current.size >= 2 && pinchStartRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const curDist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const curMidX = (p1.x + p2.x) / 2;
      const curMidY = (p1.y + p2.y) / 2;

      const { dist: startDist, midX: startMidX, midY: startMidY, startView } = pinchStartRef.current;
      const scale = startDist / curDist;

      const startTSpan = startView.tMax - startView.tMin;
      const startYSpan = startView.yMax - startView.yMin;
      const nextTSpan = startTSpan * scale;
      const nextYSpan = startYSpan * scale;

      const f0x = (startMidX - PAD.left) / plotW;
      const f0y = (startMidY - PAD.top) / plotH;
      const f1x = (curMidX - PAD.left) / plotW;
      const f1y = (curMidY - PAD.top) / plotH;

      const anchorT = startView.tMin + f0x * startTSpan;
      const anchorY = startView.yMax - f0y * startYSpan;

      const nextTMin = anchorT - f1x * nextTSpan;
      const nextYMax = anchorY + f1y * nextYSpan;

      setCustomView(
        clampTimeViewport({
          tMin: nextTMin,
          tMax: nextTMin + nextTSpan,
          yMin: nextYMax - nextYSpan,
          yMax: nextYMax,
        }),
      );
      return;
    }

    // 2. Active single-pointer drag panning (once movement exceeds 4px threshold)
    if (panStartRef.current && panStartRef.current.pointerId === e.pointerId) {
      const { startX, startY, startView, moved } = panStartRef.current;
      const dx = loc.x - startX;
      const dy = loc.y - startY;

      if (moved || Math.hypot(dx, dy) > 4) {
        panStartRef.current.moved = true;
        if (!isPanning) {
          setIsPanning(true);
          setHoverIndex(null);
        }
        const tSpan = startView.tMax - startView.tMin;
        const ySpan = startView.yMax - startView.yMin;
        const dt = -(dx / plotW) * tSpan;
        const dyVal = (dy / plotH) * ySpan;

        setCustomView(
          clampTimeViewport({
            tMin: startView.tMin + dt,
            tMax: startView.tMax + dt,
            yMin: startView.yMin + dyVal,
            yMax: startView.yMax + dyVal,
          }),
        );
        return;
      }
    }

    // 3. Free hover crosshair scrubbing (no buttons held)
    if (pointersRef.current.size === 0) {
      updateHoverFromX(loc.x);
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<SVGSVGElement>) => {
    pointersRef.current.delete(e.pointerId);

    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }

    if (pointersRef.current.size === 1) {
      const [[remId, remPt]] = Array.from(pointersRef.current.entries());
      panStartRef.current = {
        pointerId: remId,
        startX: remPt.x,
        startY: remPt.y,
        startView: activeViewRef.current,
        moved: true,
      };
      setIsPanning(true);
    } else if (pointersRef.current.size === 0) {
      const wasPanning = panStartRef.current?.moved ?? false;
      panStartRef.current = null;
      setIsPanning(false);
      // Restore crosshair at cursor on mouse release after a non-pan click
      if (!wasPanning && e.pointerType === 'mouse') {
        const loc = clientToLocal(e.clientX, e.clientY);
        if (loc) updateHoverFromX(loc.x);
      }
    }
  };

  const hoveredPoint = hoverIndex !== null && !isPanning ? points[hoverIndex] : null;
  const activeStepAnn =
    inputType === 'step' && showStepGuides && stepAnnotations && !diverged
      ? stepAnnotations
      : null;
  const isCustomView = customView !== null;

  return (
    <div
      className={
        isExpanded
          ? 'fixed inset-0 z-50 bg-white dark:bg-[#111827] flex flex-col overflow-hidden'
          : 'bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden flex-1'
      }
    >
      {/* Plot Header & Curve Toggles */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 flex items-center gap-2.5">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Time-Domain Response y(t)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Hover to probe · Pinch or scroll to zoom · Drag to pan
            </p>
          </div>
          {diverged && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-500/15 border border-rose-500/40 text-rose-700 dark:text-rose-300 text-[11px] font-semibold whitespace-nowrap">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>Unstable Response Diverging</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowInput((v) => !v)}
            aria-pressed={showInput}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
              showInput
                ? 'bg-amber-500/12 border-amber-500/40 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Eye className="w-3 h-3" />
            <span>r(t)</span>
          </button>
          <button
            type="button"
            onClick={() => setShowError((v) => !v)}
            aria-pressed={showError}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
              showError
                ? 'bg-rose-500/12 border-rose-500/40 text-rose-700 dark:text-rose-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Layers className="w-3 h-3" />
            <span>e(t)</span>
          </button>
          {inputType === 'step' && stepAnnotations && (
            <button
              type="button"
              onClick={() => setShowStepGuides((v) => !v)}
              aria-pressed={showStepGuides}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
                showStepGuides
                  ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              <span>Specs</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setCustomView(null)}
            disabled={!isCustomView}
            title="Reset time and amplitude axes to auto bounds"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
              isCustomView
                ? 'bg-sky-500/10 border-sky-500/45 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20'
                : 'border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500 cursor-default'
            }`}
          >
            <RotateCcw className="w-3 h-3" />
            <span>Auto</span>
          </button>

          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            title={isExpanded ? 'Restore layout (Esc)' : 'Expand Time-Domain Plot full-screen'}
            aria-label={isExpanded ? 'Restore Time-Domain plot' : 'Expand Time-Domain plot full-screen'}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white transition-colors text-[11px] font-medium whitespace-nowrap"
          >
            {isExpanded ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Restore</span>
              </>
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Interactive SVG Waveform */}
      <div
        ref={containerRef}
        className={`relative bg-slate-50/70 dark:bg-[#0B0F19] touch-none select-none overflow-hidden ${
          isExpanded ? 'flex-1 min-h-0' : 'flex-1 min-h-[360px] xl:min-h-[420px]'
        }`}
      >
        <svg
          ref={svgRef}
          width={svgW}
          height={svgH}
          viewBox={`0 0 ${svgW} ${svgH}`}
          className={`block w-full h-full touch-none select-none ${
            isPanning ? 'cursor-grabbing' : 'cursor-crosshair'
          }`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          onPointerLeave={() => {
            if (pointersRef.current.size === 0) {
              setHoverIndex(null);
            }
          }}
        >
          <defs>
            <clipPath id="time-plot-clip">
              <rect x={PAD.left} y={PAD.top} width={plotW} height={plotH} />
            </clipPath>
          </defs>

          <g clipPath="url(#time-plot-clip)">
            {/* Grid Lines */}
            {xTicks.map((t) => (
              <line
                key={`tx-${t}`}
                x1={toX(t)}
                y1={PAD.top}
                x2={toX(t)}
                y2={PAD.top + plotH}
                className="stroke-slate-200 dark:stroke-slate-800/80"
                strokeWidth={1}
              />
            ))}
            {yTicks.map((v) => (
              <line
                key={`ty-${v}`}
                x1={PAD.left}
                y1={toY(v)}
                x2={PAD.left + plotW}
                y2={toY(v)}
                className="stroke-slate-200 dark:stroke-slate-800/80"
                strokeWidth={1}
              />
            ))}

            {/* Zero Baseline */}
            {viewYMin < 0 && viewYMax > 0 && (
              <line
                x1={PAD.left}
                y1={toY(0)}
                x2={PAD.left + plotW}
                y2={toY(0)}
                className="stroke-slate-400/80 dark:stroke-slate-600"
                strokeWidth={1.2}
              />
            )}

            {/* Step-Response Annotations: ±2% Settling Band & y_ss */}
            {activeStepAnn && (
              <g>
                <rect
                  x={PAD.left}
                  y={Math.min(toY(activeStepAnn.bandUpper), toY(activeStepAnn.bandLower))}
                  width={plotW}
                  height={Math.max(
                    2,
                    Math.abs(toY(activeStepAnn.bandLower) - toY(activeStepAnn.bandUpper)),
                  )}
                  className="fill-emerald-500/12 dark:fill-emerald-400/12"
                />
                <line
                  x1={PAD.left}
                  y1={toY(activeStepAnn.yss)}
                  x2={PAD.left + plotW}
                  y2={toY(activeStepAnn.yss)}
                  className="stroke-emerald-600/70 dark:stroke-emerald-400/65"
                  strokeWidth={1.1}
                  strokeDasharray="4 4"
                />
                <text
                  x={PAD.left + plotW - 6}
                  y={toY(activeStepAnn.yss) - 5}
                  textAnchor="end"
                  className="fill-emerald-700 dark:fill-emerald-400 text-[9.5px] font-mono"
                >
                  y_ss={formatNum(activeStepAnn.yss, 2)} (±2%)
                </text>

                {/* Rise Time Span Marker (10% - 90%) */}
                {activeStepAnn.tr10Time !== null &&
                  activeStepAnn.tr90Time !== null &&
                  activeStepAnn.tr90Time >= viewTMin &&
                  activeStepAnn.tr10Time <= viewTMax && (
                    <g>
                      <line
                        x1={toX(activeStepAnn.tr10Time)}
                        y1={toY(0.1 * activeStepAnn.yss)}
                        x2={toX(activeStepAnn.tr90Time)}
                        y2={toY(0.1 * activeStepAnn.yss)}
                        className="stroke-sky-500/70 dark:stroke-sky-400/70"
                        strokeWidth={1.2}
                      />
                      <line
                        x1={toX(activeStepAnn.tr90Time)}
                        y1={toY(0.1 * activeStepAnn.yss)}
                        x2={toX(activeStepAnn.tr90Time)}
                        y2={toY(0.9 * activeStepAnn.yss)}
                        className="stroke-sky-500/50 dark:stroke-sky-400/50"
                        strokeWidth={1}
                        strokeDasharray="2 2"
                      />
                      <circle
                        cx={toX(activeStepAnn.tr90Time)}
                        cy={toY(0.9 * activeStepAnn.yss)}
                        r={3}
                        className="fill-sky-500 dark:fill-sky-400"
                      />
                      <text
                        x={(toX(activeStepAnn.tr10Time) + toX(activeStepAnn.tr90Time)) / 2}
                        y={toY(0.1 * activeStepAnn.yss) + 12}
                        textAnchor="middle"
                        className="fill-sky-700 dark:fill-sky-300 text-[9.5px] font-mono"
                      >
                        Tr={formatNum(activeStepAnn.tr ?? 0, 2)}s
                      </text>
                    </g>
                  )}

                {/* Peak Time Marker Tp */}
                {activeStepAnn.tp !== null &&
                  activeStepAnn.yPeak !== null &&
                  activeStepAnn.tp >= viewTMin &&
                  activeStepAnn.tp <= viewTMax && (
                    <g>
                      <line
                        x1={toX(activeStepAnn.tp)}
                        y1={toY(activeStepAnn.yPeak)}
                        x2={toX(activeStepAnn.tp)}
                        y2={PAD.top + plotH}
                        className="stroke-amber-500/65 dark:stroke-amber-400/60"
                        strokeWidth={1.1}
                        strokeDasharray="3 3"
                      />
                      <circle
                        cx={toX(activeStepAnn.tp)}
                        cy={toY(activeStepAnn.yPeak)}
                        r={3.5}
                        className="fill-amber-500 dark:fill-amber-400 stroke-white dark:stroke-[#0B0F19]"
                        strokeWidth={1.2}
                      />
                      <text
                        x={toX(activeStepAnn.tp) + 6}
                        y={Math.max(PAD.top + 14, toY(activeStepAnn.yPeak) - 6)}
                        className="fill-amber-700 dark:fill-amber-300 text-[9.5px] font-mono font-medium"
                      >
                        Tp={formatNum(activeStepAnn.tp, 2)}s ({formatNum(activeStepAnn.overshootPct ?? 0, 1)}% OS)
                      </text>
                    </g>
                  )}

                {/* Settling Time Marker Ts */}
                {activeStepAnn.ts !== null &&
                  activeStepAnn.ts > 0 &&
                  activeStepAnn.ts >= viewTMin &&
                  activeStepAnn.ts <= viewTMax && (
                    <g>
                      <line
                        x1={toX(activeStepAnn.ts)}
                        y1={PAD.top + 10}
                        x2={toX(activeStepAnn.ts)}
                        y2={PAD.top + plotH}
                        className="stroke-emerald-600/65 dark:stroke-emerald-400/60"
                        strokeWidth={1.1}
                        strokeDasharray="3 3"
                      />
                      <circle
                        cx={toX(activeStepAnn.ts)}
                        cy={toY(activeStepAnn.yss)}
                        r={3.5}
                        className="fill-emerald-500 dark:fill-emerald-400 stroke-white dark:stroke-[#0B0F19]"
                        strokeWidth={1.2}
                      />
                      <text
                        x={Math.min(PAD.left + plotW - 68, toX(activeStepAnn.ts) + 5)}
                        y={PAD.top + plotH - 8}
                        className="fill-emerald-700 dark:fill-emerald-300 text-[9.5px] font-mono font-medium"
                      >
                        Ts={formatNum(activeStepAnn.ts, 2)}s
                      </text>
                    </g>
                  )}
              </g>
            )}

            {/* Impulse Reference Dirac Arrow at t = 0 */}
            {showInput && inputType === 'impulse' && (
              <g>
                <line
                  x1={toX(0) + 1.5}
                  y1={toY(0)}
                  x2={toX(0) + 1.5}
                  y2={toY(amplitude)}
                  className="stroke-amber-500 dark:stroke-amber-400"
                  strokeWidth={2}
                />
                <polygon
                  points={
                    amplitude >= 0
                      ? `${toX(0) + 1.5},${toY(amplitude) - 2} ${toX(0) - 3},${toY(amplitude) + 7} ${toX(0) + 6},${toY(amplitude) + 7}`
                      : `${toX(0) + 1.5},${toY(amplitude) + 2} ${toX(0) - 3},${toY(amplitude) - 7} ${toX(0) + 6},${toY(amplitude) - 7}`
                  }
                  className="fill-amber-500 dark:fill-amber-400"
                />
                <text
                  x={toX(0) + 10}
                  y={toY(amplitude) + (amplitude >= 0 ? 10 : -4)}
                  className="fill-amber-600 dark:fill-amber-400 text-[9.5px] font-mono"
                >
                  A·δ(t)
                </text>
              </g>
            )}

            {/* Reference Input Curve r(t) */}
            {rPath && (
              <path
                d={rPath}
                fill="none"
                className="stroke-amber-500/80 dark:stroke-amber-400/75"
                strokeWidth={1.5}
                strokeDasharray="6 4"
              />
            )}

            {/* Error Signal Curve e(t) */}
            {ePath && (
              <path
                d={ePath}
                fill="none"
                className="stroke-rose-500/80 dark:stroke-rose-400/80"
                strokeWidth={1.4}
                strokeDasharray="3 3"
              />
            )}

            {/* 2nd-Order Dominant-Pole Approximation Curve (3rd-Order Cascade) */}
            {domPath && (
              <path
                d={domPath}
                fill="none"
                className="stroke-emerald-500 dark:stroke-emerald-400"
                strokeWidth={1.75}
                strokeDasharray="5 3"
              />
            )}

            {/* Primary Output Waveform y(t) */}
            <path
              d={yPath}
              fill="none"
              className={
                diverged
                  ? 'stroke-rose-500 dark:stroke-rose-400'
                  : 'stroke-sky-600 dark:stroke-sky-400'
              }
              strokeWidth={2.25}
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Divergence Vertical Marker */}
            {diverged &&
              divergeTime !== null &&
              divergeTime >= viewTMin &&
              divergeTime <= viewTMax && (
                <g>
                  <line
                    x1={toX(divergeTime)}
                    y1={PAD.top}
                    x2={toX(divergeTime)}
                    y2={PAD.top + plotH}
                    className="stroke-rose-500/80"
                    strokeWidth={1.25}
                    strokeDasharray="4 3"
                  />
                  <text
                    x={Math.max(PAD.left + 8, toX(divergeTime) - 6)}
                    y={PAD.top + 16}
                    textAnchor="end"
                    className="fill-rose-600 dark:fill-rose-400 text-[10px] font-mono font-semibold"
                  >
                    |y| &gt; 10⁶ @ {formatNum(divergeTime, 2)}s
                  </text>
                </g>
              )}

            {/* Interactive Crosshair & Snap Dots */}
            {hoveredPoint && (
              <g className="pointer-events-none">
                <line
                  x1={toX(hoveredPoint.t)}
                  y1={PAD.top}
                  x2={toX(hoveredPoint.t)}
                  y2={PAD.top + plotH}
                  className="stroke-slate-400 dark:stroke-slate-500"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                {showInput && inputType !== 'impulse' && (
                  <circle
                    cx={toX(hoveredPoint.t)}
                    cy={toY(hoveredPoint.r)}
                    r={3.5}
                    className="fill-amber-500 dark:fill-amber-400 stroke-white dark:stroke-[#0B0F19]"
                    strokeWidth={1.2}
                  />
                )}
                {showError && (
                  <circle
                    cx={toX(hoveredPoint.t)}
                    cy={toY(hoveredPoint.e)}
                    r={3.5}
                    className="fill-rose-500 dark:fill-rose-400 stroke-white dark:stroke-[#0B0F19]"
                    strokeWidth={1.2}
                  />
                )}
                {showDomApprox && hoveredPoint.yDom !== undefined && (
                  <circle
                    cx={toX(hoveredPoint.t)}
                    cy={toY(hoveredPoint.yDom)}
                    r={3.5}
                    className="fill-emerald-500 dark:fill-emerald-400 stroke-white dark:stroke-[#0B0F19]"
                    strokeWidth={1.2}
                  />
                )}
                <circle
                  cx={toX(hoveredPoint.t)}
                  cy={toY(hoveredPoint.y)}
                  r={4.5}
                  className={
                    diverged
                      ? 'fill-rose-500 stroke-white dark:stroke-[#0B0F19]'
                      : 'fill-sky-600 dark:fill-sky-400 stroke-white dark:stroke-[#0B0F19]'
                  }
                  strokeWidth={1.5}
                />
              </g>
            )}
          </g>

          {/* Plot Border */}
          <rect
            x={PAD.left}
            y={PAD.top}
            width={plotW}
            height={plotH}
            fill="none"
            className="stroke-slate-200 dark:stroke-slate-800"
            strokeWidth={1}
          />

          {/* X-Axis Labels */}
          {xTicks.map((t) => (
            <text
              key={`lx-${t}`}
              x={toX(t)}
              y={PAD.top + plotH + 15}
              textAnchor="middle"
              className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
            >
              {formatAxisTick(t)}
            </text>
          ))}

          {/* Y-Axis Labels */}
          {yTicks.map((v) => (
            <text
              key={`ly-${v}`}
              x={PAD.left - 8}
              y={toY(v) + 3.5}
              textAnchor="end"
              className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
            >
              {formatAxisTick(v)}
            </text>
          ))}

          {/* Axis Titles */}
          <text
            x={PAD.left + plotW / 2}
            y={svgH - 6}
            textAnchor="middle"
            className="fill-slate-600 dark:fill-slate-300 text-[11px] font-medium"
          >
            Time t (seconds)
          </text>
          <text
            x={14}
            y={PAD.top + plotH / 2}
            textAnchor="middle"
            transform={`rotate(-90, 14, ${PAD.top + plotH / 2})`}
            className="fill-slate-600 dark:fill-slate-300 text-[11px] font-medium"
          >
            Amplitude
          </text>
        </svg>

        {/* Floating Crosshair Readout HUD */}
        {hoveredPoint && (
          <div
            className={`pointer-events-none absolute top-4 ${
              hoveredPoint.t > viewTMin + (viewTMax - viewTMin) * 0.58 ? 'left-16' : 'right-6'
            } rounded-lg bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm border border-slate-200 dark:border-slate-700 shadow-sm px-3 py-2 font-mono text-[11px] tabular-nums space-y-1`}
          >
            <div className="flex items-center justify-between gap-4 text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 pb-1">
              <span>t</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {formatNum(hoveredPoint.t, 3)} s
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-sky-600 dark:text-sky-400 font-medium">y(t)</span>
              <span className="text-slate-900 dark:text-slate-100">
                {diverged && Math.abs(hoveredPoint.y) >= clampLimit
                  ? 'Clamped (Diverged)'
                  : formatNum(hoveredPoint.y, 4)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-amber-600 dark:text-amber-400 font-medium">r(t)</span>
              <span className="text-slate-700 dark:text-slate-300">
                {inputType === 'impulse'
                  ? hoveredPoint.t === 0
                    ? `${formatNum(amplitude, 2)}·δ(0)`
                    : '0.0000'
                  : formatNum(hoveredPoint.r, 4)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-rose-600 dark:text-rose-400 font-medium">e(t)</span>
              <span className="text-slate-700 dark:text-slate-300">
                {formatNum(hoveredPoint.e, 4)}
              </span>
            </div>
            {showDomApprox && hoveredPoint.yDom !== undefined && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">y_dom</span>
                <span className="text-slate-700 dark:text-slate-300">
                  {formatNum(hoveredPoint.yDom, 4)}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Crisp Curve Legend Footer */}
      <div className="border-t border-slate-200 dark:border-slate-800 px-4 py-2 bg-white dark:bg-[#111827] flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400 shrink-0">
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`w-4 h-0.5 rounded-full ${
              diverged ? 'bg-rose-500' : 'bg-sky-600 dark:bg-sky-400'
            }`}
          />
          <span className="font-mono text-slate-800 dark:text-slate-200">y(t)</span>
          <span>Output</span>
        </span>
        {showInput && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0 border-t-2 border-dashed border-amber-500 dark:border-amber-400" />
            <span className="font-mono text-slate-800 dark:text-slate-200">r(t)</span>
            <span>Reference</span>
          </span>
        )}
        {showError && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0 border-t-2 border-dotted border-rose-500 dark:border-rose-400" />
            <span className="font-mono text-slate-800 dark:text-slate-200">e(t)</span>
            <span>Error</span>
          </span>
        )}
        {showDomApprox && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0 border-t-2 border-dashed border-emerald-500 dark:border-emerald-400" />
            <span className="font-mono text-slate-800 dark:text-slate-200">y_dom(t)</span>
            <span>2nd-Order Approx.</span>
          </span>
        )}
      </div>
    </div>
  );
}
