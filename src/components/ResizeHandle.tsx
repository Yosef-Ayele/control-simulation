import React from 'react';

interface ResizeHandleProps {
  orientation: 'vertical' | 'horizontal';
  isDragging: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onDoubleClick: () => void;
  onKeyboardStep?: (deltaPx: number) => void;
  ariaValueNow: number;
  ariaValueMin: number;
  ariaValueMax: number;
  ariaLabel: string;
}

export function ResizeHandle({
  orientation,
  isDragging,
  onPointerDown,
  onDoubleClick,
  onKeyboardStep,
  ariaValueNow,
  ariaValueMin,
  ariaValueMax,
  ariaLabel,
}: ResizeHandleProps) {
  const isVertical = orientation === 'vertical';

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onKeyboardStep) return;
    if (isVertical) {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        onKeyboardStep(24);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onKeyboardStep(-24);
      }
    } else {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        onKeyboardStep(24);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onKeyboardStep(-24);
      }
    }
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={orientation}
      aria-label={ariaLabel}
      aria-valuenow={Math.round(ariaValueNow)}
      aria-valuemin={Math.round(ariaValueMin)}
      aria-valuemax={Math.round(ariaValueMax)}
      title="Drag to resize · Double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onKeyDown={handleKeyDown}
      className={`group relative shrink-0 touch-none select-none flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]/70 transition-colors ${
        isVertical
          ? 'w-2.5 cursor-col-resize'
          : 'h-2.5 w-full cursor-row-resize'
      } ${
        isDragging
          ? 'bg-[#38BDF8]/15'
          : 'bg-slate-100/80 dark:bg-[#0D1322] hover:bg-[#38BDF8]/10'
      }`}
    >
      {/* Continuous hairline divider */}
      <div
        className={`pointer-events-none transition-colors ${
          isVertical ? 'w-px h-full' : 'h-px w-full'
        } ${
          isDragging
            ? 'bg-[#38BDF8]'
            : 'bg-slate-200 dark:bg-slate-800 group-hover:bg-[#38BDF8]/75'
        }`}
      />

      {/* Tactile centered grip indicator */}
      <div
        className={`pointer-events-none absolute rounded-full transition-all duration-150 ${
          isVertical
            ? isDragging
              ? 'w-1 h-14 bg-[#38BDF8] shadow-[0_0_10px_rgba(56,189,248,0.65)]'
              : 'w-1 h-10 bg-slate-300 dark:bg-slate-600 group-hover:h-12 group-hover:bg-[#38BDF8]'
            : isDragging
              ? 'h-1 w-16 bg-[#38BDF8] shadow-[0_0_10px_rgba(56,189,248,0.65)]'
              : 'h-1 w-12 bg-slate-300 dark:bg-slate-600 group-hover:w-14 group-hover:bg-[#38BDF8]'
        }`}
      />
    </div>
  );
}
