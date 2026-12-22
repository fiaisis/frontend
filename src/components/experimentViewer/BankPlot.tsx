import {
  DataCurve,
  DefaultInteractions,
  extendDomain,
  getCombinedDomain,
  getDomain,
  getValueToIndexScale,
  ResetZoomButton,
  TooltipMesh,
  VisCanvas,
} from '@h5web/lib';
import { formatTooltipErr, formatTooltipVal } from '@h5web/shared/vis-utils';
import { Box, Typography, useTheme } from '@mui/material';
import ndarray from 'ndarray';
import React, { useMemo } from 'react';

import { AXIS_LABELS } from '../../lib/types';

import type { LinePlotData, PlotAxis } from '../../lib/types';
import type { AxisScaleType, CurveType, Domain, Interpolation } from '@h5web/lib';

interface BankPlotProps {
  lines: LinePlotData[];
  axis: PlotAxis;
  yDomain: Domain;
  xScale: AxisScaleType;
  yScale: AxisScaleType;
  curveType: CurveType;
  interpolation: Interpolation;
  showGrid: boolean;
  showErrors: boolean;
}

const hues = [214, 16, 156, 320, 266, 42];

export default function BankPlot({
  lines,
  axis,
  yDomain,
  xScale,
  yScale,
  curveType,
  interpolation,
  showGrid,
  showErrors,
}: BankPlotProps): JSX.Element {
  const { palette } = useTheme();
  const curves = useMemo(
    () =>
      lines.map((line) => {
        const x = line.x ?? line.data.map((_, index) => index);
        const label = line.bank ? `${line.filename} · Bank ${line.bank}` : line.filename;
        const hue = (hues[((line.bank ?? 1) - 1) % hues.length] + 29 * (line.fileIndex ?? 0)) % 360;
        const color = `hsl(${hue}, 74%, ${palette.mode === 'dark' ? 68 : 39}%)`;
        return { ...line, x, label, color, nearest: getValueToIndexScale(x, true) };
      }),
    [lines, palette.mode]
  );

  const xDomain = getCombinedDomain(curves.map(({ x }) => getDomain(ndarray(x), xScale)));
  const label = AXIS_LABELS[axis];
  if (!xDomain) return <Typography>Choose a different X scale to show these banks.</Typography>;

  return (
    <Box data-keep-canvas-colors sx={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
      <Box
        component="ul"
        aria-label="Plotted curves"
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          columnGap: 2,
          rowGap: 0.5,
          m: 0,
          px: 2,
          py: 1,
          maxHeight: '25%',
          overflowY: 'auto',
        }}
      >
        {curves.map((curve) => (
          <Typography
            component="li"
            key={curve.label}
            variant="caption"
            sx={{ display: 'flex', alignItems: 'center', gap: 0.75, overflowWrap: 'anywhere' }}
          >
            <Box component="span" sx={{ width: 16, height: 3, flexShrink: 0, bgcolor: curve.color }} />
            {curve.label}
          </Typography>
        ))}
      </Box>
      {/* LineVis shares the primary x array across auxiliaries. Mantid banks have independent grids. */}
      <VisCanvas
        abscissaConfig={{
          label,
          visDomain: extendDomain(xDomain, 0.01, xScale),
          scaleType: xScale,
          showGrid,
          isIndexAxis: axis === 'index',
        }}
        ordinateConfig={{ visDomain: extendDomain(yDomain, 0.05, yScale), scaleType: yScale, showGrid }}
      >
        <DefaultInteractions />
        <ResetZoomButton />
        <TooltipMesh
          guides="vertical"
          renderTooltip={(cursor) => (
            <>
              {label}
              {curves.map((curve) => {
                const { x, data, errors, nearest } = curve;
                const index = nearest(cursor);
                if (cursor < Math.min(x[0], x[x.length - 1]) || cursor > Math.max(x[0], x[x.length - 1])) return null;
                return (
                  <div key={curve.label}>
                    <span style={{ color: curve.color }}>■ </span>
                    {curve.label} at {formatTooltipVal(x[index])} = <strong>{formatTooltipVal(data[index])}</strong>
                    {showErrors && errors && ` ±${formatTooltipErr(errors[index])}`}
                  </div>
                );
              })}
            </>
          )}
        />
        {curves.map((curve) => (
          <DataCurve
            key={curve.label}
            abscissas={curve.x}
            ordinates={curve.data}
            errors={showErrors ? curve.errors : undefined}
            color={curve.color}
            curveType={curveType}
            interpolation={interpolation}
          />
        ))}
      </VisCanvas>
    </Box>
  );
}
