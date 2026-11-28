import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import { PoleInfo, formatNum } from '../math/metrics';
import { MathFormula } from './MathFormula';

interface SPlanePlotProps {
  poles: PoleInfo[];
  onPoleDrag: (poleIndex: number, targetRe: number, targetIm: number, axisExtent: number) => void;
  resetKey?: number;
}

interface SPlaneViewport {
  centerRe: number;
  centerIm: number;
  halfIm: number;
}

const PAD = { top: 24, right: 24, bottom: 38, left: 52 };
const DAMPING_GUIDES = [0.2, 0.5, 0.707];

function computeNiceStep(extent: number, targetDivisions = 4): number {
  const rough = extent / Math.max(2, targetDivisions);
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(rough, 1e-12))));
  const frac = rough / pow;
  if (frac <= 1.5) return 1 * pow;
  if (frac <= 3) return 2 * pow;
  if (frac <= 7) return 5 * pow;
  return 10 * pow;
}

function formatPlaneTick(v: number): string {
  if (Math.abs(v) < 1e-12) return '0';
  if (Math.abs(v) >= 1e4 || Math.abs(v) < 1e-2) {
    return v.toExponential(1);
  }
  return parseFloat(v.toPrecision(4)).toString();
}

export function SPlanePlot({ poles, onPoleDrag, resetKey = 0 }: SPlanePlotProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [size, setSize] = useState({ width: 460, height: 360 });
  const [isExpanded, setIsExpanded] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [customView, setCustomView] = useState<SPlaneViewport | null>(null);

  const [draggingPoleIdx, setDraggingPoleIdx] = useState<number | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  // Active pointer tracking for multi-touch pinch-to-zoom & single-pointer pan
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startView: SPlaneViewport;
  } | null>(null);
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    startView: SPlaneViewport;
  } | null>(null);

  // Reset custom view when a preset is applied
  useEffect(() => {
    if (resetKey > 0) {
      setCustomView(null);
    }
  }, [resetKey]);

  // Escape key & body scroll lock when expanded full-screen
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

  // Dynamically measure canvas container so SVG fits both normal and full-screen viewports crisply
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

  const svgW = Math.max(240, size.width);
  const svgH = Math.max(220, size.height);
  const plotW = Math.max(100, svgW - PAD.left - PAD.right);
  const plotH = Math.max(100, svgH - PAD.top - PAD.bottom);
  const aspect = plotW / plotH;

  // Auto-computed default viewport (adapts cleanly from 1e-4 to 1e6+ pole magnitudes)
  const autoView = useMemo<SPlaneViewport>(() => {
    const maxCoord = poles.reduce(
      (acc, p) => Math.max(acc, Math.abs(p.sigma), Math.abs(p.pole.im)),
      0,
    );
    const rawHalf = maxCoord > 0 ? maxCoord * 1.38 : 3.5;
    const halfIm = rawHalf >= 3.5 ? parseFloat(rawHalf.toPrecision(2)) : Math.max(1e-4, parseFloat(rawHalf.toPrecision(2)));
    const maxPosRe = poles.reduce((acc, p) => Math.max(acc, p.sigma), 0);
    const centerRe = maxPosRe > halfIm * 0.35 ? 0 : -halfIm * aspect * 0.28;
    return { centerRe, centerIm: 0, halfIm };
  }, [poles, aspect]);

  const minHalfIm = Math.min(0.25, Math.max(1e-6, autoView.halfIm * 0.01));
  const maxHalfIm = Math.max(120, autoView.halfIm * 8);
  const zoomBoundsRef = useRef({ min: minHalfIm, max: maxHalfIm });
  zoomBoundsRef.current = { min: minHalfIm, max: maxHalfIm };

  // Freeze viewport while actively dragging a pole so axes never jump under cursor
  const frozenViewRef = useRef<SPlaneViewport>(autoView);
  const activeView: SPlaneViewport =
    draggingPoleIdx !== null
      ? frozenViewRef.current
      : customView ?? autoView;

  const activeViewRef = useRef<SPlaneViewport>(activeView);
  activeViewRef.current = activeView;

  const halfRe = activeView.halfIm * aspect;
  const reMin = activeView.centerRe - halfRe;
  const reMax = activeView.centerRe + halfRe;
  const imMin = activeView.centerIm - activeView.halfIm;
  const imMax = activeView.centerIm + activeView.halfIm;
  const pxPerUnit = plotH / (2 * activeView.halfIm);

  const toX = useCallback(
    (re: number) => PAD.left + ((re - reMin) / (reMax - reMin)) * plotW,
    [reMin, reMax, plotW],
  );
  const toY = useCallback(
    (im: number) => PAD.top + ((imMax - im) / (imMax - imMin)) * plotH,
    [imMin, imMax, plotH],
  );

  const originX = toX(0);
  const originY = toY(0);

  const gridStep = computeNiceStep(activeView.halfIm, isExpanded ? 5.5 : 3.5);

  const reTicks = useMemo(() => {
    const ticks: number[] = [];
    const start = Math.ceil(reMin / gridStep) * gridStep;
    for (let v = start; v <= reMax + 1e-6; v += gridStep) {
      ticks.push(Math.abs(v) < 1e-7 ? 0 : parseFloat(v.toFixed(4)));
    }
    return ticks;
  }, [reMin, reMax, gridStep]);

  const imTicks = useMemo(() => {
    const ticks: number[] = [];
    const start = Math.ceil(imMin / gridStep) * gridStep;
    for (let v = start; v <= imMax + 1e-6; v += gridStep) {
      ticks.push(Math.abs(v) < 1e-7 ? 0 : parseFloat(v.toFixed(4)));
    }
    return ticks;
  }, [imMin, imMax, gridStep]);

  const wnCircles = useMemo(() => {
    const radii: number[] = [];
    const maxR = Math.max(
      Math.hypot(reMin, imMin),
      Math.hypot(reMin, imMax),
      Math.hypot(reMax, imMin),
      Math.hypot(reMax, imMax),
    );
    const maxCount = 24;
    let count = 0;
    for (let r = gridStep; r <= maxR && count < maxCount; r += gridStep, count++) {
      radii.push(r);
    }
    return radii;
  }, [gridStep, reMin, reMax, imMin, imMax]);

  const upperComplexPole = useMemo(
    () => poles.find((p) => p.pole.im > 1e-3 && p.sigma < -1e-4) ?? null,
    [poles],
  );

  // Non-passive wheel listener for smooth trackpad pinch & mouse wheel zoom centered on cursor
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
      const curAspect = curPlotW / curPlotH;

      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const fx = Math.max(0, Math.min(1, (sx - PAD.left) / curPlotW));
      const fy = Math.max(0, Math.min(1, (sy - PAD.top) / curPlotH));

      const curHalfRe = cur.halfIm * curAspect;
      const cursorRe = cur.centerRe - curHalfRe + fx * (2 * curHalfRe);
      const cursorIm = cur.centerIm + cur.halfIm - fy * (2 * cur.halfIm);

      const intensity = e.ctrlKey ? 0.009 : 0.0014;
      const factor = Math.max(0.75, Math.min(1.35, Math.exp(e.deltaY * intensity)));
      const { min: minH, max: maxH } = zoomBoundsRef.current;
      const nextHalfIm = Math.max(minH, Math.min(maxH, cur.halfIm * factor));
      const nextHalfRe = nextHalfIm * curAspect;

      const nextReMin = cursorRe - fx * (2 * nextHalfRe);
      const nextImMax = cursorIm + fy * (2 * nextHalfIm);

      setCustomView({
        centerRe: nextReMin + nextHalfRe,
        centerIm: nextImMax - nextHalfIm,
        halfIm: nextHalfIm,
      });
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  const clientToLocal = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
      width: rect.width,
      height: rect.height,
    };
  };

  const localToComplex = (x: number, y: number, view: SPlaneViewport) => {
    const clampedX = Math.max(PAD.left, Math.min(svgW - PAD.right, x));
    const clampedY = Math.max(PAD.top, Math.min(svgH - PAD.bottom, y));
    const vHalfRe = view.halfIm * aspect;
    const re = view.centerRe - vHalfRe + ((clampedX - PAD.left) / plotW) * (2 * vHalfRe);
    const im = view.centerIm + view.halfIm - ((clampedY - PAD.top) / plotH) * (2 * view.halfIm);
    return { re, im };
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
    setDraggingPoleIdx(null);
  };

  const handlePolePointerDown = (idx: number, e: React.PointerEvent<SVGGElement>) => {
    e.stopPropagation();
    const loc = clientToLocal(e.clientX, e.clientY);
    if (!loc) return;

    pointersRef.current.set(e.pointerId, { x: loc.x, y: loc.y });
    svgRef.current?.setPointerCapture(e.pointerId);

    // If a second finger landed, switch cleanly to pinch-zoom
    if (pointersRef.current.size >= 2) {
      startPinchFromActivePointers();
      return;
    }

    frozenViewRef.current = activeViewRef.current;
    setDraggingPoleIdx(idx);
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const loc = clientToLocal(e.clientX, e.clientY);
    if (!loc) return;

    pointersRef.current.set(e.pointerId, { x: loc.x, y: loc.y });
    e.currentTarget.setPointerCapture(e.pointerId);

    if (pointersRef.current.size >= 2) {
      startPinchFromActivePointers();
      return;
    }

    // Single pointer on empty plot background -> begin panning
    panStartRef.current = {
      pointerId: e.pointerId,
      startX: loc.x,
      startY: loc.y,
      startView: activeViewRef.current,
    };
    setIsPanning(true);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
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
      const { min: minH, max: maxH } = zoomBoundsRef.current;
      const nextHalfIm = Math.max(minH, Math.min(maxH, startView.halfIm * scale));
      const startHalfRe = startView.halfIm * aspect;
      const nextHalfRe = nextHalfIm * aspect;

      const f0x = (startMidX - PAD.left) / plotW;
      const f0y = (startMidY - PAD.top) / plotH;
      const f1x = (curMidX - PAD.left) / plotW;
      const f1y = (curMidY - PAD.top) / plotH;

      const anchorRe = startView.centerRe - startHalfRe + f0x * (2 * startHalfRe);
      const anchorIm = startView.centerIm + startView.halfIm - f0y * (2 * startView.halfIm);

      const nextReMin = anchorRe - f1x * (2 * nextHalfRe);
      const nextImMax = anchorIm + f1y * (2 * nextHalfIm);

      setCustomView({
        centerRe: nextReMin + nextHalfRe,
        centerIm: nextImMax - nextHalfIm,
        halfIm: nextHalfIm,
      });
      return;
    }

    // 2. Pole dragging
    if (draggingPoleIdx !== null) {
      const coords = localToComplex(loc.x, loc.y, frozenViewRef.current);
      onPoleDrag(draggingPoleIdx, coords.re, coords.im, frozenViewRef.current.halfIm);
      return;
    }

    // 3. Single-pointer background panning
    if (panStartRef.current && panStartRef.current.pointerId === e.pointerId) {
      const { startX, startY, startView } = panStartRef.current;
      const dx = loc.x - startX;
      const dy = loc.y - startY;
      const unitsPerPx = (2 * startView.halfIm) / plotH;

      setCustomView({
        centerRe: startView.centerRe - dx * unitsPerPx,
        centerIm: startView.centerIm + dy * unitsPerPx,
        halfIm: startView.halfIm,
      });
    }
  };

  const handleSvgPointerUpOrCancel = (e: React.PointerEvent<SVGSVGElement>) => {
    pointersRef.current.delete(e.pointerId);

    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    if (pointersRef.current.size === 1) {
      // Transition cleanly back to pan if one finger remains after a pinch
      const [[remId, remPt]] = Array.from(pointersRef.current.entries());
      panStartRef.current = {
        pointerId: remId,
        startX: remPt.x,
        startY: remPt.y,
        startView: activeViewRef.current,
      };
      setIsPanning(true);
    } else if (pointersRef.current.size === 0) {
      panStartRef.current = null;
      setIsPanning(false);
      setDraggingPoleIdx(null);
    }
  };

  const poleColor = (region: 'lhp' | 'jw' | 'rhp') => {
    if (region === 'rhp') return '#F43F5E';
    if (region === 'jw') return '#F59E0B';
    return '#10B981';
  };

  const angleArcData = useMemo(() => {
    if (!upperComplexPole) return null;
    const px = toX(upperComplexPole.sigma);
    const py = toY(upperComplexPole.pole.im);
    const distPx = Math.hypot(px - originX, py - originY);
    if (distPx < 24) return null;

    const arcR = Math.min(48, distPx * 0.42);
    const zeta = Math.max(0, Math.min(1, upperComplexPole.zeta ?? 0));
    const thetaRad = Math.acos(zeta);
    const thetaDeg = (thetaRad * 180) / Math.PI;

    const startX = originX - arcR;
    const startY = originY;
    const endX = originX - arcR * Math.cos(thetaRad);
    const endY = originY - arcR * Math.sin(thetaRad);
    const midAngle = thetaRad / 2;
    const labelX = originX - (arcR + 14) * Math.cos(midAngle);
    const labelY = originY - (arcR + 14) * Math.sin(midAngle);

    return {
      path: `M ${startX} ${startY} A ${arcR} ${arcR} 0 0 1 ${endX} ${endY}`,
      rayX: px,
      rayY: py,
      wnRadiusPx: upperComplexPole.wn * pxPerUnit,
      thetaDeg,
      labelX,
      labelY,
    };
  }, [upperComplexPole, originX, originY, pxPerUnit, toX, toY]);

  const isCustomView = customView !== null;

  return (
    <div
      className={
        isExpanded
          ? 'fixed inset-0 z-50 bg-white dark:bg-[#111827] flex flex-col overflow-hidden'
          : 'bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden flex-1'
      }
    >
      {/* Plot Header */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            Complex s-Plane (Pole Map)
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            Drag poles (<span className="font-mono font-semibold">×</span>) · Pinch or scroll to zoom · Drag background to pan
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowGuides((v) => !v)}
            aria-pressed={showGuides}
            title="Toggle ζ damping rays and ωn circles"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
              showGuides
                ? 'bg-sky-500/10 border-sky-500/40 text-sky-700 dark:text-sky-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Compass className="w-3 h-3" />
            <span>Guides</span>
          </button>

          <button
            type="button"
            onClick={() => setCustomView(null)}
            disabled={!isCustomView}
            title="Reset s-plane axes to auto bounds"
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
            title={isExpanded ? 'Restore layout (Esc)' : 'Expand s-Plane full-screen'}
            aria-label={isExpanded ? 'Restore s-Plane panel' : 'Expand s-Plane full-screen'}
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

      {/* Interactive SVG Canvas */}
      <div
        ref={containerRef}
        className={`relative bg-slate-50/70 dark:bg-[#0B0F19] touch-none select-none overflow-hidden ${
          isExpanded ? 'flex-1 min-h-0' : 'h-[360px] xl:h-[380px]'
        }`}
      >
        <svg
          ref={svgRef}
          width={svgW}
          height={svgH}
          viewBox={`0 0 ${svgW} ${svgH}`}
          className={`block w-full h-full touch-none select-none ${
            draggingPoleIdx !== null || isPanning ? 'cursor-grabbing' : 'cursor-grab'
          }`}
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUpOrCancel}
          onPointerCancel={handleSvgPointerUpOrCancel}
        >
          <defs>
            <clipPath id="splane-clip">
              <rect x={PAD.left} y={PAD.top} width={plotW} height={plotH} />
            </clipPath>
          </defs>

          <g clipPath="url(#splane-clip)">
            {/* LHP Stable Tint */}
            <rect
              x={PAD.left}
              y={PAD.top}
              width={Math.max(0, Math.min(plotW, originX - PAD.left))}
              height={plotH}
              className="fill-emerald-500/[0.045] dark:fill-emerald-500/[0.055]"
            />
            {/* RHP Unstable Tint */}
            <rect
              x={Math.max(PAD.left, originX)}
              y={PAD.top}
              width={Math.max(0, PAD.left + plotW - Math.max(PAD.left, originX))}
              height={plotH}
              className="fill-rose-500/[0.06] dark:fill-rose-500/[0.08]"
            />

            {/* Orthogonal Coordinate Grid */}
            {reTicks.map((v) => (
              <line
                key={`gx-${v}`}
                x1={toX(v)}
                y1={PAD.top}
                x2={toX(v)}
                y2={PAD.top + plotH}
                className="stroke-slate-200 dark:stroke-slate-800/80"
                strokeWidth={1}
              />
            ))}
            {imTicks.map((v) => (
              <line
                key={`gy-${v}`}
                x1={PAD.left}
                y1={toY(v)}
                x2={PAD.left + plotW}
                y2={toY(v)}
                className="stroke-slate-200 dark:stroke-slate-800/80"
                strokeWidth={1}
              />
            ))}

            {/* Geometric Guides: Constant wn Circles & Constant zeta Rays */}
            {showGuides && (
              <g>
                {wnCircles.map((r) => (
                  <circle
                    key={`wn-${r}`}
                    cx={originX}
                    cy={originY}
                    r={r * pxPerUnit}
                    fill="none"
                    className="stroke-slate-300/80 dark:stroke-slate-700/60"
                    strokeWidth={1}
                    strokeDasharray="3 4"
                  />
                ))}

                {DAMPING_GUIDES.map((z) => {
                  const theta = Math.acos(z);
                  const rayLen = Math.hypot(plotW, plotH) * 2;
                  const dx = -Math.cos(theta) * rayLen;
                  const dy = Math.sin(theta) * rayLen;
                  const labelDist = Math.min(plotW, plotH) * 0.34;
                  const lx = originX - Math.cos(theta) * labelDist;
                  const ly = originY - Math.sin(theta) * labelDist;
                  return (
                    <g key={`zeta-${z}`}>
                      <line
                        x1={originX}
                        y1={originY}
                        x2={originX + dx}
                        y2={originY - dy}
                        className="stroke-sky-500/35 dark:stroke-sky-400/25"
                        strokeWidth={1}
                        strokeDasharray="4 4"
                      />
                      <line
                        x1={originX}
                        y1={originY}
                        x2={originX + dx}
                        y2={originY + dy}
                        className="stroke-sky-500/35 dark:stroke-sky-400/25"
                        strokeWidth={1}
                        strokeDasharray="4 4"
                      />
                      {lx > PAD.left + 16 &&
                        lx < PAD.left + plotW - 16 &&
                        ly > PAD.top + 14 &&
                        ly < PAD.top + plotH - 14 && (
                          <text
                            x={lx}
                            y={ly - 4}
                            className="fill-sky-600/80 dark:fill-sky-400/65 text-[9.5px] font-mono"
                            textAnchor="middle"
                          >
                            ζ={z}
                          </text>
                        )}
                    </g>
                  );
                })}

                {/* Active Complex Pole Vector, Active wn Circle & Damping Angle Arc */}
                {angleArcData && (
                  <g>
                    <circle
                      cx={originX}
                      cy={originY}
                      r={angleArcData.wnRadiusPx}
                      fill="none"
                      className="stroke-sky-500/45 dark:stroke-sky-400/40"
                      strokeWidth={1.15}
                      strokeDasharray="5 3"
                    />
                    <line
                      x1={originX}
                      y1={originY}
                      x2={angleArcData.rayX}
                      y2={angleArcData.rayY}
                      className="stroke-sky-500/70 dark:stroke-sky-400/65"
                      strokeWidth={1.25}
                      strokeDasharray="3 3"
                    />
                    <path
                      d={angleArcData.path}
                      fill="none"
                      className="stroke-sky-500 dark:stroke-sky-400"
                      strokeWidth={1.5}
                    />
                    <text
                      x={angleArcData.labelX}
                      y={angleArcData.labelY}
                      className="fill-sky-600 dark:fill-sky-300 text-[9.5px] font-mono font-medium"
                      textAnchor="middle"
                      dominantBaseline="middle"
                    >
                      θ={angleArcData.thetaDeg.toFixed(0)}°
                    </text>
                  </g>
                )}
              </g>
            )}

            {/* Real Axis (sigma) */}
            <line
              x1={PAD.left}
              y1={originY}
              x2={PAD.left + plotW}
              y2={originY}
              className="stroke-slate-400 dark:stroke-slate-500"
              strokeWidth={1.35}
            />

            {/* Bold Imaginary Axis (j*omega — Stability Boundary) */}
            <line
              x1={originX}
              y1={PAD.top}
              x2={originX}
              y2={PAD.top + plotH}
              className="stroke-amber-500/80 dark:stroke-amber-400/75"
              strokeWidth={1.8}
            />

            {/* Region Labels */}
            <text
              x={PAD.left + 8}
              y={PAD.top + 15}
              className="fill-emerald-700/75 dark:fill-emerald-400/70 text-[10px] font-medium"
            >
              LHP · Stable (σ &lt; 0)
            </text>
            <text
              x={PAD.left + plotW - 8}
              y={PAD.top + 15}
              textAnchor="end"
              className="fill-rose-700/75 dark:fill-rose-400/75 text-[10px] font-medium"
            >
              RHP · Unstable (σ &gt; 0)
            </text>

            {/* Draggable Pole Markers (×) */}
            {poles.map((p) => {
              const cx = toX(p.pole.re);
              const cy = toY(p.pole.im);
              const color = poleColor(p.region);
              const isActive = draggingPoleIdx === p.index || hoveredIdx === p.index;
              const arm = isActive ? 8 : 6.5;

              return (
                <g
                  key={p.label}
                  transform={`translate(${cx}, ${cy})`}
                  onPointerDown={(e) => handlePolePointerDown(p.index, e)}
                  onPointerEnter={() => setHoveredIdx(p.index)}
                  onPointerLeave={() => setHoveredIdx(null)}
                  className={draggingPoleIdx === p.index ? 'cursor-grabbing' : 'cursor-grab'}
                >
                  <circle r={18} fill="transparent" />
                  <circle
                    r={isActive ? 13 : 10}
                    fill={color}
                    fillOpacity={isActive ? 0.22 : 0.1}
                    stroke={color}
                    strokeOpacity={isActive ? 0.65 : 0.25}
                    strokeWidth={1}
                  />
                  <line
                    x1={-arm}
                    y1={-arm}
                    x2={arm}
                    y2={arm}
                    stroke={color}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                  />
                  <line
                    x1={-arm}
                    y1={arm}
                    x2={arm}
                    y2={-arm}
                    stroke={color}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                  />
                  <text
                    x={10}
                    y={p.pole.im < -1e-4 ? 14 : -10}
                    fill={color}
                    className="text-[10.5px] font-mono font-semibold pointer-events-none"
                  >
                    {p.label}
                  </text>
                </g>
              );
            })}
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

          {/* X-Axis Tick Labels (Real σ) */}
          {reTicks.map((v) => (
            <text
              key={`tx-${v}`}
              x={toX(v)}
              y={PAD.top + plotH + 14}
              textAnchor="middle"
              className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
            >
              {formatPlaneTick(v)}
            </text>
          ))}

          {/* Y-Axis Tick Labels (Imaginary jω) */}
          {imTicks.map((v) => (
            <text
              key={`ty-${v}`}
              x={PAD.left - 8}
              y={toY(v) + 3.5}
              textAnchor="end"
              className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
            >
              {Math.abs(v) < 1e-12 ? '0' : `${formatPlaneTick(v)}j`}
            </text>
          ))}

          {/* Axis Titles */}
          <text
            x={PAD.left + plotW / 2}
            y={svgH - 6}
            textAnchor="middle"
            className="fill-slate-600 dark:fill-slate-300 text-[11px] font-medium"
          >
            Real Axis (σ)
          </text>
          <text
            x={13}
            y={PAD.top + plotH / 2}
            textAnchor="middle"
            transform={`rotate(-90, 13, ${PAD.top + plotH / 2})`}
            className="fill-slate-600 dark:fill-slate-300 text-[11px] font-medium"
          >
            Imaginary Axis (jω)
          </text>
        </svg>
      </div>

      {/* Numerical Pole Readout Table */}
      <div className="border-t border-slate-200 dark:border-slate-800 px-4 py-2.5 bg-white dark:bg-[#111827] overflow-x-auto thin-scrollbar shrink-0">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/80">
              <th className="py-1 pr-2 font-medium">Pole</th>
              <th className="py-1 px-2 font-medium">Location</th>
              <th className="py-1 px-2 font-medium text-right">
                <MathFormula latex="\sigma" />
              </th>
              <th className="py-1 px-2 font-medium text-right">
                <MathFormula latex="\omega_d" />
              </th>
              <th className="py-1 px-2 font-medium text-right">
                <MathFormula latex="\omega_n" />
              </th>
              <th className="py-1 px-2 font-medium text-right">
                <MathFormula latex="\zeta" />
              </th>
              <th className="py-1 pl-2 font-medium text-right">
                <MathFormula latex="\tau" />
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-mono text-[11.5px] tabular-nums">
            {poles.map((p) => {
              const colorClass =
                p.region === 'rhp'
                  ? 'text-rose-600 dark:text-rose-400'
                  : p.region === 'jw'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400';

              const coordStr =
                p.wd > 1e-4
                  ? `${formatNum(p.sigma, 2)} ${p.pole.im >= 0 ? '+' : '−'} j${formatNum(p.wd, 2)}`
                  : formatNum(p.sigma, 3);

              return (
                <tr key={p.label} className="text-slate-700 dark:text-slate-200">
                  <td className={`py-1.5 pr-2 font-semibold ${colorClass}`}>{p.label}</td>
                  <td className="py-1.5 px-2 whitespace-nowrap">{coordStr}</td>
                  <td className="py-1.5 px-2 text-right">{formatNum(p.sigma, 2)}</td>
                  <td className="py-1.5 px-2 text-right">{formatNum(p.wd, 2)}</td>
                  <td className="py-1.5 px-2 text-right">{formatNum(p.wn, 2)}</td>
                  <td className="py-1.5 px-2 text-right">
                    {p.zeta !== null ? formatNum(p.zeta, 3) : '—'}
                  </td>
                  <td className="py-1.5 pl-2 text-right">
                    {p.tau !== null && Math.abs(p.tau) < 1e4 ? `${formatNum(p.tau, 2)}s` : '∞'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
