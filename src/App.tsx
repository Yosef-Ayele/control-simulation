import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Moon, PanelBottom, PanelLeft, PanelRight, Sun } from 'lucide-react';
import {
  DockPosition,
  InputType,
  PRESETS,
  SystemConfig,
  computeAutoFitDuration,
  createDefaultConfig,
  getCanonicalTF,
  getDominantSecondOrderTF,
  simulateLTI,
  updateConfigFromPoleDrag,
} from './math/ltiEngine';
import { analyzeSystem } from './math/metrics';
import { ControlPanel } from './components/ControlPanel';
import { ResizeHandle } from './components/ResizeHandle';
import { SPlanePlot } from './components/SPlanePlot';
import { TimeResponsePlot } from './components/TimeResponsePlot';
import { TelemetryStrip } from './components/TelemetryStrip';

const DEFAULT_SIDEBAR_WIDTH = 368;
const MIN_SIDEBAR_WIDTH = 220;
const MAX_SIDEBAR_RATIO = 0.65;

const DEFAULT_BOTTOM_HEIGHT = 290;
const MIN_BOTTOM_HEIGHT = 160;
const MAX_BOTTOM_RATIO = 0.75;

function clampSidebarWidth(width: number): number {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const maxW = Math.max(MIN_SIDEBAR_WIDTH, Math.floor(vw * MAX_SIDEBAR_RATIO));
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxW, Math.round(width)));
}

function clampBottomHeight(height: number): number {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
  const maxH = Math.max(MIN_BOTTOM_HEIGHT, Math.floor(vh * MAX_BOTTOM_RATIO));
  return Math.max(MIN_BOTTOM_HEIGHT, Math.min(maxH, Math.round(height)));
}

export default function App() {
  const [darkMode, setDarkMode] = useState(true);
  const [dock, setDock] = useState<DockPosition>('left');
  const [sidebarWidth, setSidebarWidth] = useState<number>(DEFAULT_SIDEBAR_WIDTH);
  const [bottomHeight, setBottomHeight] = useState<number>(DEFAULT_BOTTOM_HEIGHT);
  const [isResizing, setIsResizing] = useState<boolean>(false);

  const [config, setConfig] = useState<SystemConfig>(() => createDefaultConfig());
  const [inputType, setInputType] = useState<InputType>('step');
  const [amplitude, setAmplitude] = useState<number>(1.0);
  const [tMax, setTMax] = useState<number>(10);
  const [showDomApprox, setShowDomApprox] = useState<boolean>(true);
  const [activePresetId, setActivePresetId] = useState<string | null>('second-underdamped');
  const [plotResetKey, setPlotResetKey] = useState<number>(0);

  const resizeSessionRef = useRef<{
    dock: DockPosition;
    startCoord: number;
    startSize: number;
    pointerId: number;
  } | null>(null);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Keep persisted panel dimensions clamped cleanly if browser viewport is resized
  useEffect(() => {
    const onWindowResize = () => {
      setSidebarWidth((w) => clampSidebarWidth(w));
      setBottomHeight((h) => clampBottomHeight(h));
    };
    window.addEventListener('resize', onWindowResize);
    return () => window.removeEventListener('resize', onWindowResize);
  }, []);

  // Global pointer tracking during active panel drag-to-resize (mouse & touch)
  useEffect(() => {
    if (!isResizing) return;

    const handlePointerMove = (e: PointerEvent) => {
      const session = resizeSessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;

      if (session.dock === 'left') {
        const delta = e.clientX - session.startCoord;
        setSidebarWidth(clampSidebarWidth(session.startSize + delta));
      } else if (session.dock === 'right') {
        const delta = session.startCoord - e.clientX;
        setSidebarWidth(clampSidebarWidth(session.startSize + delta));
      } else {
        const delta = session.startCoord - e.clientY;
        setBottomHeight(clampBottomHeight(session.startSize + delta));
      }
    };

    const endResize = (e: PointerEvent) => {
      const session = resizeSessionRef.current;
      if (session && e.pointerId !== session.pointerId) return;
      resizeSessionRef.current = null;
      setIsResizing(false);
    };

    const prevCursor = document.body.style.cursor;
    document.body.classList.add('select-none');
    document.body.style.cursor = dock === 'bottom' ? 'row-resize' : 'col-resize';

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', endResize);
    window.addEventListener('pointercancel', endResize);

    return () => {
      document.body.classList.remove('select-none');
      document.body.style.cursor = prevCursor;
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', endResize);
      window.removeEventListener('pointercancel', endResize);
    };
  }, [isResizing, dock]);

  const handleStartResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      resizeSessionRef.current = {
        dock,
        startCoord: dock === 'bottom' ? e.clientY : e.clientX,
        startSize: dock === 'bottom' ? bottomHeight : sidebarWidth,
        pointerId: e.pointerId,
      };
      setIsResizing(true);
    },
    [dock, sidebarWidth, bottomHeight],
  );

  const handleResetPanelSize = useCallback(() => {
    if (dock === 'bottom') {
      setBottomHeight(clampBottomHeight(DEFAULT_BOTTOM_HEIGHT));
    } else {
      setSidebarWidth(clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH));
    }
  }, [dock]);

  const handleKeyboardResize = useCallback(
    (deltaPx: number) => {
      if (dock === 'bottom') {
        setBottomHeight((h) => clampBottomHeight(h + deltaPx));
      } else if (dock === 'left') {
        setSidebarWidth((w) => clampSidebarWidth(w + deltaPx));
      } else {
        setSidebarWidth((w) => clampSidebarWidth(w - deltaPx));
      }
    },
    [dock],
  );

  const canonicalTF = useMemo(() => getCanonicalTF(config), [config]);

  const dominantSecondOrderTF = useMemo(
    () =>
      config.order === 3 && config.thirdMode === 'cascade' && showDomApprox
        ? getDominantSecondOrderTF(config)
        : null,
    [config, showDomApprox],
  );

  const simulation = useMemo(
    () => simulateLTI(canonicalTF, inputType, amplitude, tMax, 1800, dominantSecondOrderTF),
    [canonicalTF, inputType, amplitude, tMax, dominantSecondOrderTF],
  );

  const telemetry = useMemo(
    () => analyzeSystem(config, canonicalTF, inputType, amplitude, tMax),
    [config, canonicalTF, inputType, amplitude, tMax],
  );

  const handleConfigChange = useCallback((next: SystemConfig) => {
    setConfig(next);
    setActivePresetId(null);
  }, []);

  const handlePoleDrag = useCallback(
    (poleIndex: number, targetRe: number, targetIm: number, axisExtent: number) => {
      setConfig((prev) => updateConfigFromPoleDrag(prev, poleIndex, targetRe, targetIm, axisExtent));
      setActivePresetId(null);
    },
    [],
  );

  const handleAutoFitWindow = useCallback(() => {
    setTMax(computeAutoFitDuration(canonicalTF));
    setPlotResetKey((k) => k + 1);
  }, [canonicalTF]);

  const handleApplyPreset = useCallback((presetId: string) => {
    const preset = PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setConfig((prev) => {
      const next = preset.apply(prev);
      const nextTF = getCanonicalTF(next);
      setTMax(computeAutoFitDuration(nextTF));
      return next;
    });
    setActivePresetId(presetId);
    setPlotResetKey((k) => k + 1);
    if (preset.id === 'third-dominant') {
      setShowDomApprox(true);
    }
  }, []);

  const handleResetDefaults = useCallback(() => {
    const def = createDefaultConfig();
    setConfig(def);
    setInputType('step');
    setAmplitude(1.0);
    setTMax(10);
    setShowDomApprox(true);
    setActivePresetId('second-underdamped');
    setPlotResetKey((k) => k + 1);
  }, []);

  const maxSidebarW =
    typeof window !== 'undefined'
      ? Math.max(MIN_SIDEBAR_WIDTH, Math.floor(window.innerWidth * MAX_SIDEBAR_RATIO))
      : 936;
  const maxBottomH =
    typeof window !== 'undefined'
      ? Math.max(MIN_BOTTOM_HEIGHT, Math.floor(window.innerHeight * MAX_BOTTOM_RATIO))
      : 675;

  const controlPanelElement = (
    <ControlPanel
      config={config}
      tf={canonicalTF}
      inputType={inputType}
      amplitude={amplitude}
      tMax={tMax}
      showDomApprox={showDomApprox}
      dock={dock}
      sidebarWidth={sidebarWidth}
      bottomHeight={bottomHeight}
      isResizing={isResizing}
      onConfigChange={handleConfigChange}
      onInputTypeChange={setInputType}
      onAmplitudeChange={setAmplitude}
      onTMaxChange={setTMax}
      onAutoFitWindow={handleAutoFitWindow}
      onToggleDomApprox={() => setShowDomApprox((v) => !v)}
      onResetDefaults={handleResetDefaults}
    />
  );

  const verticalSplitter = (
    <div className="hidden md:flex shrink-0">
      <ResizeHandle
        orientation="vertical"
        isDragging={isResizing}
        onPointerDown={handleStartResize}
        onDoubleClick={handleResetPanelSize}
        onKeyboardStep={handleKeyboardResize}
        ariaValueNow={sidebarWidth}
        ariaValueMin={MIN_SIDEBAR_WIDTH}
        ariaValueMax={maxSidebarW}
        ariaLabel="Resize system parameters panel width"
      />
    </div>
  );

  const horizontalSplitter = (
    <ResizeHandle
      orientation="horizontal"
      isDragging={isResizing}
      onPointerDown={handleStartResize}
      onDoubleClick={handleResetPanelSize}
      onKeyboardStep={handleKeyboardResize}
      ariaValueNow={bottomHeight}
      ariaValueMin={MIN_BOTTOM_HEIGHT}
      ariaValueMax={maxBottomH}
      ariaLabel="Resize system parameters panel height"
    />
  );

  return (
    <div
      className={`${
        dock === 'bottom' ? 'h-screen overflow-hidden' : 'min-h-screen md:h-screen md:overflow-hidden'
      } flex flex-col bg-slate-50 text-slate-900 dark:bg-[#0B0F19] dark:text-slate-100 transition-colors duration-150`}
    >
      {/* Top Application Toolbar */}
      <header className="sticky top-0 z-30 h-14 px-4 lg:px-6 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-[#0B0F19]/90 backdrop-blur-md flex items-center justify-between gap-4 shrink-0">
        {/* Zone 1: Wordmark */}
        <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-950 dark:text-white whitespace-nowrap shrink-0">
          LTI System Studio
        </h1>

        {/* Zone 2: Dock Position Switcher */}
        <div
          role="group"
          aria-label="Control panel dock position"
          className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-slate-100 dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 shrink-0"
        >
          {(
            [
              { id: 'left', label: 'Left', icon: PanelLeft },
              { id: 'right', label: 'Right', icon: PanelRight },
              { id: 'bottom', label: 'Bottom', icon: PanelBottom },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = dock === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setDock(id)}
                aria-pressed={active}
                title={`Dock controls on ${label.toLowerCase()}`}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Zone 3: Theme Switcher */}
        <button
          type="button"
          onClick={() => setDarkMode((v) => !v)}
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
        >
          {darkMode ? (
            <>
              <Sun className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">Light</span>
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5 text-sky-600" />
              <span className="hidden sm:inline">Dark</span>
            </>
          )}
        </button>
      </header>

      {/* Non-Intrusive Quick-Explore Educational Presets Bar */}
      <nav
        aria-label="Educational System Presets"
        className="border-b border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-[#0F1524] px-4 lg:px-6 py-2 flex items-center gap-2 overflow-x-auto thin-scrollbar shrink-0"
      >
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 pr-1">
          Presets
        </span>
        {PRESETS.map((preset) => {
          const active = activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleApplyPreset(preset.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-sky-500/12 border-sky-500/45 text-sky-700 dark:text-sky-300'
                  : 'bg-slate-50 dark:bg-[#111827] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </nav>

      {/* Main Synchronized Resizable Laboratory Workspace */}
      <div
        className={`flex-1 min-h-0 flex ${
          dock === 'bottom'
            ? 'flex-col overflow-hidden'
            : 'flex-col md:flex-row md:overflow-hidden'
        }`}
      >
        {dock === 'left' && (
          <>
            {controlPanelElement}
            {verticalSplitter}
          </>
        )}

        <main className="@container flex-1 min-w-0 min-h-0 overflow-y-auto thin-scrollbar p-4 lg:p-5 space-y-4">
          {/* Synchronized s-Plane & Time-Domain Visualizations (adapts to available main container width) */}
          <div className="grid grid-cols-1 @[760px]:grid-cols-12 gap-4 items-stretch">
            <div className="@[760px]:col-span-5 flex flex-col min-w-0">
              <SPlanePlot
                poles={telemetry.poles}
                onPoleDrag={handlePoleDrag}
                resetKey={plotResetKey}
              />
            </div>
            <div className="@[760px]:col-span-7 flex flex-col min-w-0">
              <TimeResponsePlot
                simulation={simulation}
                inputType={inputType}
                amplitude={amplitude}
                tMax={tMax}
                stepAnnotations={telemetry.stepAnnotations}
                showDomApprox={Boolean(dominantSecondOrderTF)}
                resetKey={plotResetKey}
              />
            </div>
          </div>

          {/* Analytical Telemetry & Pole-to-Response Insights */}
          <TelemetryStrip telemetry={telemetry} inputType={inputType} />
        </main>

        {dock === 'right' && (
          <>
            {verticalSplitter}
            {controlPanelElement}
          </>
        )}

        {dock === 'bottom' && (
          <>
            {horizontalSplitter}
            {controlPanelElement}
          </>
        )}
      </div>
    </div>
  );
}
