import {
  CurveType,
  DomainWidget,
  getDomain,
  Interpolation,
  LineVis,
  Menu,
  RadioGroup,
  ScaleSelector,
  ScaleType,
  Selector,
  Separator,
  ToggleBtn,
  Toolbar,
  useSafeDomain,
} from '@h5web/lib';
import { Alert, Box, Paper, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import ndarray from 'ndarray';
import React, { useLayoutEffect, useMemo, useReducer, useState } from 'react';
import { MdAutoGraph, MdGridOn } from 'react-icons/md';

import BankPlot from './BankPlot';
import { getViewerPlotSx } from './styles';
import ErrorsIcon from '../../h5web/packages/app/src/vis-packs/core/line/ErrorsIcon';
import { AXIS_LABELS } from '../../lib/types';
import { getJobTableChromeColors } from '../jobs/constants';

import type { LinePlotData, PlotAxis } from '../../lib/types';
import type { AxisScaleType, CustomDomain, Domain } from '@h5web/lib';

const DEFAULT_DOMAIN: Domain = [0.1, 1];
const AXIS_SCALE_OPTIONS: AxisScaleType[] = [ScaleType.Linear, ScaleType.Log, ScaleType.SymLog];

const CURVE_TYPE_LABELS: Record<CurveType, string> = {
  [CurveType.LineOnly]: 'Line',
  [CurveType.GlyphsOnly]: 'Points',
  [CurveType.LineAndGlyphs]: 'Line + Points',
};

const INTERPOLATION_LABELS: Record<Interpolation, string> = {
  [Interpolation.Linear]: 'Linear',
  [Interpolation.Constant]: 'Constant',
};

interface PlotViewerProps {
  linePlotData: LinePlotData[];
  bankAxis?: PlotAxis;
  onAxisChange?: (axis: PlotAxis) => void;
  missingBanks?: string[];
  mixed?: boolean;
  showErrors: boolean;
  onShowErrorsChange: (showErrors: boolean) => void;
  emptyTitle?: string;
  emptyMessage?: string;
}

const PlotViewer: React.FC<PlotViewerProps> = ({
  linePlotData,
  bankAxis,
  onAxisChange,
  missingBanks = [],
  mixed,
  showErrors,
  onShowErrorsChange,
  emptyTitle = 'Select a file to view 1D data',
  emptyMessage = 'Choose a file from the File tree to plot its available 1D datasets.',
}): JSX.Element => {
  const theme = useTheme();
  const viewerChrome = getJobTableChromeColors(theme.palette.mode);
  const hasData = linePlotData.length > 0;
  const [, refreshPlotColors] = useReducer((version: number) => version + 1, 0);

  // H5Web reads computed CSS colors during render, before theme styles commit.
  // Read them again after the DOM updates without remounting the plot and losing zoom.
  useLayoutEffect(() => {
    refreshPlotColors();
  }, [theme]);

  // State for line plot controls
  const [lineShowGrid, setLineShowGrid] = useState(true);
  const [xScaleType, setXScaleType] = useState<AxisScaleType>(ScaleType.Linear);
  const [yScaleType, setYScaleType] = useState<AxisScaleType>(ScaleType.Linear);
  const [customYDomain, setCustomYDomain] = useState<CustomDomain>([null, null]);
  const [curveType, setCurveType] = useState<CurveType>(CurveType.LineOnly);
  const [interpolation, setInterpolation] = useState<Interpolation>(Interpolation.Linear);

  // Sort data by domain size (largest first) to ensure the file with the biggest domain is primary
  // This prevents crashes when auxiliary data has a larger domain than primary
  const sortedData = hasData && !bankAxis ? [...linePlotData].sort((a, b) => b.data.length - a.data.length) : [];

  // Render line plots - largest domain as primary, rest as auxiliaries
  const primaryData = sortedData[0];
  const primaryLength = primaryData?.data.length ?? DEFAULT_DOMAIN.length;
  const primaryArray = ndarray(primaryData?.data ?? DEFAULT_DOMAIN, [primaryLength]);

  // Create error array if available and showErrors is true
  const primaryErrorsArray =
    showErrors && primaryData?.errors ? ndarray(primaryData.errors, [primaryData.errors.length]) : undefined;

  // Create auxiliaries for additional lines with error bars
  // Pad auxiliary arrays with NaN to match primary length (NaN values won't render)
  const auxiliaries = primaryData
    ? sortedData.slice(1).map((data) => {
        // Pad data array with NaN if shorter than primary
        const paddedData = new Float32Array(primaryLength);
        paddedData.set(data.data);
        if (data.data.length < primaryLength) {
          paddedData.fill(NaN, data.data.length);
        }

        // Pad errors array with NaN if available and shorter than primary
        let paddedErrors: Float32Array | undefined;
        if (showErrors && data.errors) {
          paddedErrors = new Float32Array(primaryLength);
          paddedErrors.set(data.errors);
          if (data.errors.length < primaryLength) {
            paddedErrors.fill(NaN, data.errors.length);
          }
        }

        return {
          array: ndarray(paddedData, [primaryLength]),
          label: data.filename,
          color: data.color,
          errors: paddedErrors ? ndarray(paddedErrors, [primaryLength]) : undefined,
        };
      })
    : [];

  const autoDomain = useMemo(() => {
    let combined: Domain | undefined;
    for (const { data, errors } of linePlotData) {
      const domain = getDomain(ndarray(data), yScaleType, showErrors && errors ? ndarray(errors) : undefined);
      if (!domain) continue;
      combined = combined ? [Math.min(combined[0], domain[0]), Math.max(combined[1], domain[1])] : domain;
    }
    return combined ?? DEFAULT_DOMAIN;
  }, [linePlotData, showErrors, yScaleType]);
  const effectiveYDomain = useMemo<Domain>(
    () => [customYDomain[0] ?? autoDomain[0], customYDomain[1] ?? autoDomain[1]],
    [autoDomain, customYDomain]
  );
  const [safeYDomain] = useSafeDomain(effectiveYDomain, autoDomain, yScaleType);

  return (
    <Box
      sx={{
        ...getViewerPlotSx(theme),
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        width: '100%',
        overflow: 'hidden',
      }}
    >
      <Paper
        elevation={0}
        sx={{
          display: 'flex',
          position: 'relative',
          zIndex: 11, // Keep the axis menu usable above the canvas and loading overlay.
          borderRadius: 0,
          flexShrink: 0,
          backgroundColor: viewerChrome.header,
          color: viewerChrome.text,
        }}
      >
        {bankAxis && onAxisChange && (
          <Box sx={{ display: 'flex', pl: 1, whiteSpace: 'nowrap', fontSize: '0.875rem' }}>
            <Selector<PlotAxis>
              label="X-axis"
              value={bankAxis}
              options={['dSpacing', 'TOF', 'index']}
              disabled={mixed}
              renderOption={(axis) => AXIS_LABELS[axis]}
              onChange={onAxisChange}
            />
          </Box>
        )}
        <Box
          component="fieldset"
          disabled={!hasData}
          {...(!hasData ? { inert: '' } : {})}
          aria-label="1D plot controls"
          sx={{ display: 'flex', flex: 1, border: 0, p: 0, m: 0, minWidth: 0 }}
          className="toolbar"
        >
          <Toolbar>
            <DomainWidget
              dataDomain={autoDomain}
              customDomain={customYDomain}
              scaleType={yScaleType}
              disabled={!hasData}
              onCustomDomainChange={setCustomYDomain}
            />
            <Separator />
            {/* Y-axis scale selector */}
            <ScaleSelector
              value={yScaleType}
              onScaleChange={setYScaleType}
              options={AXIS_SCALE_OPTIONS}
              label="Y scale"
            />
            <Separator />
            {/* X-axis scale selector */}
            <ScaleSelector
              value={xScaleType}
              onScaleChange={setXScaleType}
              options={AXIS_SCALE_OPTIONS}
              label="X scale"
            />
            <Separator />
            <ToggleBtn
              label="Grid"
              Icon={MdGridOn}
              value={lineShowGrid}
              onToggle={() => setLineShowGrid(!lineShowGrid)}
            />
            <Separator />
            <ToggleBtn
              label="Error bars"
              Icon={ErrorsIcon}
              value={showErrors}
              onToggle={() => onShowErrorsChange(!showErrors)}
            />
            <Separator />
            <Menu label="Aspect" Icon={MdAutoGraph}>
              <RadioGroup
                name="curve-type"
                label="Curve type"
                value={curveType}
                options={Object.values(CurveType) as CurveType[]}
                optionsLabels={CURVE_TYPE_LABELS}
                onChange={setCurveType}
              />
              <RadioGroup
                name="interpolation"
                label="Interpolation"
                value={interpolation}
                options={Object.values(Interpolation) as Interpolation[]}
                optionsLabels={INTERPOLATION_LABELS}
                disabled={curveType === CurveType.GlyphsOnly}
                onChange={setInterpolation}
              />
            </Menu>
          </Toolbar>
        </Box>
      </Paper>
      {mixed && <Alert severity="info">Using Index because the selection includes ordinary datasets.</Alert>}
      {bankAxis && missingBanks.length > 0 && (
        <Alert severity="warning" sx={{ maxHeight: '25%', overflowY: 'auto', flexShrink: 0 }}>
          {AXIS_LABELS[bankAxis]} unavailable for {missingBanks.join(', ')}. Try a different X-axis.
        </Alert>
      )}
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
        {bankAxis && hasData ? (
          <BankPlot
            lines={linePlotData}
            axis={bankAxis}
            yDomain={safeYDomain}
            xScale={xScaleType}
            yScale={yScaleType}
            curveType={curveType}
            interpolation={interpolation}
            showGrid={lineShowGrid}
            showErrors={showErrors}
          />
        ) : primaryData ? (
          <LineVis
            dataArray={primaryArray}
            domain={safeYDomain}
            errorsArray={primaryErrorsArray}
            showErrors={showErrors}
            auxiliaries={auxiliaries.length > 0 ? auxiliaries : undefined}
            showGrid={lineShowGrid}
            scaleType={yScaleType}
            curveType={curveType}
            interpolation={interpolation}
            abscissaParams={{ label: 'Index', scaleType: xScaleType }}
          />
        ) : (
          <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', p: 3 }}>
            <Box sx={{ textAlign: 'center' }}>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
                {bankAxis
                  ? missingBanks.length
                    ? 'No banks available on this axis'
                    : 'Select a bank to plot'
                  : emptyTitle}
              </Typography>
              <Typography variant="body2" sx={{ color: alpha(viewerChrome.text, 0.75) }}>
                {bankAxis
                  ? missingBanks.length
                    ? 'Choose another X-axis above.'
                    : 'Choose one or more banks in the file tree.'
                  : emptyMessage}
              </Typography>
            </Box>
          </Box>
        )}
      </Box>
    </Box>
  );
};

export default PlotViewer;
