import { CurveType, Interpolation, ScaleType } from '@h5web/lib';
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';

import BankPlot from './BankPlot';

import type { LinePlotData } from '../../lib/types';
import type { DataCurveProps, TooltipMeshProps, VisCanvasProps } from '@h5web/lib';

const { canvas, curve } = vi.hoisted(() => ({ canvas: vi.fn(), curve: vi.fn() }));

// Keep H5Web's real scales, domains and formatting. Replace only the WebGL canvas and its children.
vi.mock('@h5web/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@h5web/lib')>()),
  VisCanvas: ({ children, ...props }: React.PropsWithChildren<VisCanvasProps>) => {
    canvas(props);
    return <div>{children}</div>;
  },
  DataCurve: (props: DataCurveProps) => {
    curve(props);
    return null;
  },
  TooltipMesh: ({ renderTooltip }: TooltipMeshProps) => <div data-testid="tooltip">{renderTooltip(3, 0)}</div>,
  ResetZoomButton: () => null,
  DefaultInteractions: () => null,
}));

const lines: LinePlotData[] = [
  { filename: 'GEM1.nxs', bank: 1, x: [1, 2.9, 5], data: [1, 20, 3], errors: [1, 2, 1] },
  { filename: 'GEM1.nxs', bank: 4, x: [2, 3.2, 4, 7], data: [2, 8, 9, 10] },
  { filename: 'GEM2.nxs', fileIndex: 1, bank: 4, x: [6, 7], data: [3, 4] },
];

const props: React.ComponentProps<typeof BankPlot> = {
  lines,
  axis: 'dSpacing',
  yDomain: [0, 22],
  xScale: ScaleType.Linear,
  yScale: ScaleType.Linear,
  curveType: CurveType.LineAndGlyphs,
  interpolation: Interpolation.Linear,
  showGrid: true,
  showErrors: true,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test('plots independent abscissas on a combined domain and finds each bank’s closest point in range', () => {
  const { rerender } = render(<BankPlot {...props} />);
  const { abscissaConfig, ordinateConfig } = canvas.mock.calls[0][0];
  expect(abscissaConfig.label).toBe('D-spacing (Å)');
  expect(abscissaConfig.visDomain[0]).toBeLessThan(1);
  expect(abscissaConfig.visDomain[1]).toBeGreaterThan(7);
  expect(ordinateConfig.visDomain[1]).toBeGreaterThan(22);
  expect(curve).toHaveBeenCalledTimes(3);
  expect(curve.mock.calls[0][0]).toMatchObject({ abscissas: [1, 2.9, 5], ordinates: [1, 20, 3], errors: [1, 2, 1] });
  expect(curve.mock.calls[1][0].abscissas).toEqual([2, 3.2, 4, 7]);
  expect(new Set(curve.mock.calls.map(([item]) => item.color)).size).toBe(3);
  expect(screen.getByTestId('tooltip')).toHaveTextContent('GEM1.nxs · Bank 1 at 2.9 = 20 ±2');
  expect(screen.getByTestId('tooltip')).toHaveTextContent('Bank 4 at 3.2 = 8');
  expect(screen.getByTestId('tooltip')).not.toHaveTextContent('GEM2');
  const color = curve.mock.calls[1][0].color;
  rerender(<BankPlot {...props} lines={[lines[1]]} showErrors={false} />);
  expect(curve.mock.calls.at(-1)?.[0].color).toBe(color);
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
});

test('plots ordinary curves on index coordinates in a mixed selection and hides uncertainties', () => {
  render(
    <BankPlot
      {...props}
      lines={[{ filename: 'data.nxs', data: [2, 3, 4, 5], errors: [1, 1, 1, 1] }]}
      axis="index"
      showErrors={false}
    />
  );
  expect(canvas.mock.calls[0][0].abscissaConfig.isIndexAxis).toBe(true);
  expect(curve.mock.calls[0][0].abscissas).toEqual([0, 1, 2, 3]);
  expect(curve.mock.calls[0][0].errors).toBeUndefined();
  expect(screen.getByTestId('tooltip')).not.toHaveTextContent('±');
});

test('handles a logarithmic x scale with no positive coordinates', () => {
  render(<BankPlot {...props} xScale={ScaleType.Log} lines={[{ filename: 'data.nxs', x: [-1, 0], data: [1, 2] }]} />);
  expect(screen.getByText(/different X scale/)).toBeInTheDocument();
  expect(canvas).not.toHaveBeenCalled();
});
