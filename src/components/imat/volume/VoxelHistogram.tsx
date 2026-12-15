import * as React from 'react';

import {
  PLOT,
  PLOT_HEIGHT,
  PLOT_WIDTH,
  barsFor,
  describeHistogram,
  summarize,
  valueToX,
  xToValue,
} from './histogramScales';
import { formatDomainValue } from './scale';

import type { VolumeHistogram } from './types';
import type { JobTableChromeColors } from '../../jobs/constants';

/**
 * The voxel histogram behind the intensity window.
 *
 * Counts are drawn on a log scale for the reason spelled out in `histogramScales.ts`: a volume's distribution
 * has a background bin three orders of magnitude taller than the sample's, and on a linear axis that leaves a
 * single needle through the top of the plot and no sample in evidence at all.
 *
 * The window is the shaded band, and its edges are draggable — which also means they cannot leave the data:
 * a pointer position is mapped into the domain, so there is no such thing as dragging past the end. h5web's
 * domain editor below stays for precise entry, and is where a window *can* be typed outside the bounds, which
 * is why everything still passes through `clampWindow` on the way out of the panel.
 */

export type VoxelHistogramProps = {
  histogram: VolumeHistogram;
  dataDomain: [number, number];
  intensityWindow: [number, number];
  /** The value the reduction called the surrounding medium, marked so the discarded part is visible. */
  air: number | null;
  onEdgeChange: (edge: 'low' | 'high', value: number) => void;
  chrome: JobTableChromeColors;
  disabled?: boolean;
};

const compact = (value: number): string => {
  if (value >= 1e6) return `${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(value >= 1e4 ? 0 : 1)}k`;
  return `${Math.round(value)}`;
};

const VoxelHistogram: React.FC<VoxelHistogramProps> = ({
  histogram,
  dataDomain,
  intensityWindow,
  air,
  onEdgeChange,
  chrome,
  disabled = false,
}) => {
  const bars = React.useMemo(() => barsFor(histogram, dataDomain), [histogram, dataDomain]);
  const summary = React.useMemo(() => summarize(histogram), [histogram]);
  const lowX = valueToX(intensityWindow[0], dataDomain);
  const highX = valueToX(intensityWindow[1], dataDomain);
  const dragging = React.useRef<'low' | 'high' | null>(null);

  const valueAt = (event: React.PointerEvent<SVGSVGElement>): number => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return dataDomain[0];
    const unitsPerPixel = PLOT.width / rect.width;
    return xToValue((event.clientX - rect.left) * unitsPerPixel, dataDomain);
  };

  const begin = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (disabled) return;
    const value = valueAt(event);
    dragging.current = Math.abs(value - intensityWindow[0]) <= Math.abs(value - intensityWindow[1]) ? 'low' : 'high';
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    onEdgeChange(dragging.current, value);
  };

  const move = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (disabled || dragging.current === null) return;
    onEdgeChange(dragging.current, valueAt(event));
  };

  const end = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (dragging.current !== null && typeof event.currentTarget.releasePointerCapture === 'function') {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // jsdom and a pointer that was never captured both end up here, which is not worth an error path.
      }
    }
    dragging.current = null;
  };

  return (
    <svg
      viewBox={`0 0 ${PLOT.width} ${PLOT.height}`}
      width="100%"
      height={PLOT.height}
      role="img"
      aria-label={describeHistogram(summary, intensityWindow)}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      style={{ display: 'block', touchAction: 'none', cursor: disabled ? 'default' : 'ew-resize' }}
      data-testid="voxel-histogram"
    >
      {bars.map((bar) => (
        <rect
          key={`${bar.x.toFixed(1)}-${bar.height.toFixed(1)}`}
          x={bar.x}
          y={PLOT_HEIGHT - bar.height}
          width={bar.width}
          height={bar.height}
          // Inside the window in the accent colour, outside it muted, so the part of the distribution being
          // displayed is obvious without having to read the numbers.
          fill={bar.x >= lowX && bar.x <= highX ? chrome.accent : chrome.text}
          opacity={bar.x >= lowX && bar.x <= highX ? 0.75 : 0.3}
        />
      ))}

      <rect x={lowX} y={0} width={Math.max(0, highX - lowX)} height={PLOT_HEIGHT} fill={chrome.accent} opacity={0.12} />

      {[lowX, highX].map((x, index) => (
        <g key={x}>
          <line x1={x} y1={0} x2={x} y2={PLOT_HEIGHT} stroke={chrome.accent} strokeWidth={1.5} />
          <path d={`M ${x - 4} 0 L ${x + 4} 0 L ${x} 6 Z`} fill={chrome.accent} opacity={index === 0 ? 0.9 : 0.7} />
        </g>
      ))}

      {air !== null ? (
        <g>
          <line
            x1={valueToX(air, dataDomain)}
            y1={0}
            x2={valueToX(air, dataDomain)}
            y2={PLOT_HEIGHT}
            stroke={chrome.text}
            strokeWidth={1}
            strokeDasharray="3 3"
            opacity={0.5}
          />
          <text
            x={Math.min(valueToX(air, dataDomain) + 3, PLOT.width - 2)}
            y={10}
            fontSize={7}
            fill={chrome.text}
            opacity={0.65}
            textAnchor={valueToX(air, dataDomain) > PLOT.width - 30 ? 'end' : 'start'}
          >
            medium
          </text>
        </g>
      ) : null}

      <line
        x1={PLOT.padLeft}
        y1={PLOT_HEIGHT}
        x2={PLOT.padLeft + PLOT_WIDTH}
        y2={PLOT_HEIGHT}
        stroke={chrome.border}
        strokeWidth={1}
      />
      {summary ? (
        <text x={2} y={9} fontSize={7} fill={chrome.text} opacity={0.65}>
          {compact(summary.peak)}
        </text>
      ) : null}
      {[dataDomain[0], (dataDomain[0] + dataDomain[1]) / 2, dataDomain[1]].map((value, index) => (
        <text
          key={value}
          x={valueToX(value, dataDomain)}
          y={PLOT.height - 3}
          fontSize={7}
          fill={chrome.text}
          opacity={0.6}
          textAnchor={index === 0 ? 'start' : index === 2 ? 'end' : 'middle'}
        >
          {formatDomainValue(value)}
        </text>
      ))}
    </svg>
  );
};

export default VoxelHistogram;
