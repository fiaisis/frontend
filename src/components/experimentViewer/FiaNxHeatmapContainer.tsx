import { getSliceSelection } from '@h5web/lib';
import {
  assertDatasetValue,
  assertGroup,
  assertMinDims,
  assertNumericLikeType,
  hasComplexType,
} from '@h5web/shared/guards';
import {
  type ArrayShape,
  type ArrayValue,
  type ComplexType,
  type Dataset,
  type NumericLikeType,
  type NumericType,
} from '@h5web/shared/hdf5-models';
import { type AxisMapping } from '@h5web/shared/nexus-models';
import { type DimensionMapping } from '@h5web/shared/vis-models';
import React, { useMemo, useState } from 'react';

import { type AxisDisplay, getAxisDisplays } from './axisLabels';
import { type AxisLimits, cropToLimits, type LimitsByAxis } from './axisLimits';
import AxisLimitsControls, { type LimitsAxis } from './AxisLimitsControls';
import { limitsScope, useAxisLimits } from './axisLimitsStore';
import FiaDimensionMapper from './FiaDimensionMapper';
import { useDimMappingState } from '../../h5web/packages/app/src/dim-mapping-store';
import { useDataContext } from '../../h5web/packages/app/src/providers/DataProvider';
import MappedComplexHeatmapVis from '../../h5web/packages/app/src/vis-packs/core/complex/MappedComplexHeatmapVis';
import { useHeatmapConfig } from '../../h5web/packages/app/src/vis-packs/core/heatmap/config';
import MappedHeatmapVis from '../../h5web/packages/app/src/vis-packs/core/heatmap/MappedHeatmapVis';
import { toNumArray } from '../../h5web/packages/app/src/vis-packs/core/utils';
import { type VisContainerProps } from '../../h5web/packages/app/src/vis-packs/models';
import {
  useNxData,
  useNxHeatmapDataToFetch,
  useNxValuesCached,
} from '../../h5web/packages/app/src/vis-packs/nexus/hooks';
import { type AxisDef, type SilxStyle } from '../../h5web/packages/app/src/vis-packs/nexus/models';
import NxHeatmapSignalPicker from '../../h5web/packages/app/src/vis-packs/nexus/NxHeatmapSignalPicker';
import NxValuesFetcher from '../../h5web/packages/app/src/vis-packs/nexus/NxValuesFetcher';
import { guessKeepRatio } from '../../h5web/packages/app/src/vis-packs/nexus/utils';
import VisBoundary from '../../h5web/packages/app/src/vis-packs/VisBoundary';
import visualizerStyles from '../../h5web/packages/app/src/visualizer/Visualizer.module.css';

/** The ends of a cropped axis scale, enough to tell one plotted window from another. */
function edgeOf(values: ArrayValue<NumericType> | undefined): string {
  return values && values.length > 0 ? `${values[0]}..${values[values.length - 1]}` : 'index';
}

/**
 * What the plot is keyed on: the signal and the pair of axes plotted along x and y.
 *
 * Changing either remounts the plot — which re-decides H5Web's suggested heatmap options and refits the
 * view, as it should when entirely different quantities are plotted. Moving a slice slider changes
 * neither, so panning and zooming survive it.
 */
export function getHeatmapVisKey(
  signalPath: string,
  xAxisDef: AxisDef | undefined,
  yAxisDef: AxisDef | undefined
): string {
  return [signalPath, xAxisDef?.dataset.path, yAxisDef?.dataset.path].join('|');
}

/** The name H5Web gives the axis title, from the FIA button label and the scale's units. */
function getLimitsAxis(
  def: AxisDef | undefined,
  display: AxisDisplay | undefined,
  values: ArrayValue<NumericType> | undefined,
  count: number
): LimitsAxis | undefined {
  if (!def) {
    return undefined;
  }

  const name = display?.short ?? def.label;
  const label = def.unit ? `${name} (${def.unit})` : name;

  return { path: def.dataset.path, label, values: toNumArray(values), count };
}

interface VisProps {
  dataset: Dataset<ArrayShape, NumericLikeType | ComplexType>;
  value: ArrayValue<NumericLikeType | ComplexType>;
  dims: number[];
  dimMapping: DimensionMapping;
  axisLabels: (string | undefined)[];
  axisValues: AxisMapping<ArrayValue<NumericType>>;
  dimLabels: (AxisDisplay | undefined)[];
  title: string;
  toolbarContainer: HTMLDivElement | undefined;
  xAxisDef: AxisDef | undefined;
  yAxisDef: AxisDef | undefined;
  silxStyle: SilxStyle;
  limits: LimitsByAxis;
  onLimitsChange: (axisPath: string, axisLimits: AxisLimits) => void;
}

/**
 * The plot of the NX heatmap, with H5Web's heatmap options and FIA's axis limits.
 *
 * Two things happen here that H5Web's own container does in the container itself:
 *
 * 1. The options suggested to `useHeatmapConfig`. H5Web reads those suggestions only on its first
 *    render (`useMap` initialises a ref once), so `keepRatio: guessKeepRatio(x, y)` — "keep the aspect
 *    ratio when both axes share units" — is captured for whichever axes were plotted when the dataset
 *    was opened and then reused for every other axis pair. That is why an `H`/`K` heatmap (both `rtu`)
 *    keeps equal `meV`-to-`rtu` scaling after its y axis is switched to `E`: the plot is then drawn one
 *    meV per rtu, so the heat map collapses to a narrow strip and the x axis stretches far past the
 *    data. `FiaNxHeatmapContainer` keys this component on the signal and the axis pair, so the guesses
 *    — and the viewport, which is what the stretched axis really is — are made afresh whenever what is
 *    plotted changes.
 * 2. Cropping to the typed axis limits (see `AxisLimitsControls`), which H5Web has no equivalent of:
 *    it fits its axes to whatever it is given and only lets the *signal* domain be typed.
 */
function FiaHeatmapVis(props: VisProps): JSX.Element {
  const {
    dataset,
    value,
    dims,
    dimMapping,
    axisLabels,
    axisValues,
    dimLabels,
    title,
    toolbarContainer,
    xAxisDef,
    yAxisDef,
    silxStyle,
    limits,
    onLimitsChange,
  } = props;

  const config = useHeatmapConfig({
    scaleType: silxStyle.signalScaleType,
    keepRatio: guessKeepRatio(xAxisDef, yAxisDef),
  });

  const xDim = dimMapping.indexOf('x');
  const yDim = dimMapping.indexOf('y');

  const xLimits = (xAxisDef && limits[xAxisDef.dataset.path]) || undefined;
  const yLimits = (yAxisDef && limits[yAxisDef.dataset.path]) || undefined;

  const {
    value: croppedValue,
    dims: croppedDims,
    axisValues: croppedAxisValues,
  } = useMemo(
    () => cropToLimits({ value, dims, dimMapping, axisValues, xLimits, yLimits }),
    [value, dims, dimMapping, axisValues, xLimits, yLimits]
  );

  /* A new window deserves a new fit: H5Web leaves its camera wherever the last one left it, which
   * would otherwise show the crop off-centre, or still stretched over the range it was cropped from.
   * Keying the plot on the window rebuilds the view, while leaving the toolbar — and the fields being
   * typed in — alone. The window is described by the cropped shape and the ends of the cropped scales,
   * so a limit that changes nothing (invalid, or wider than the data) does not flicker the plot. */
  const viewKey = [croppedDims.join(','), edgeOf(croppedAxisValues[xDim]), edgeOf(croppedAxisValues[yDim])].join('|');

  const controls = (
    <AxisLimitsControls
      toolbarContainer={toolbarContainer}
      xAxis={getLimitsAxis(xAxisDef, dimLabels[xDim], axisValues[xDim], dims[xDim])}
      yAxis={getLimitsAxis(yAxisDef, dimLabels[yDim], axisValues[yDim], dims[yDim])}
      limits={limits}
      onLimitsChange={onLimitsChange}
    />
  );

  if (hasComplexType(dataset)) {
    assertDatasetValue(value, dataset);

    return (
      <>
        {controls}
        <MappedComplexHeatmapVis
          key={viewKey}
          value={croppedValue as ArrayValue<ComplexType>}
          dims={croppedDims}
          dimMapping={dimMapping}
          axisLabels={axisLabels}
          axisValues={croppedAxisValues}
          title={title}
          toolbarContainer={toolbarContainer}
          config={config}
        />
      </>
    );
  }

  assertNumericLikeType(dataset);
  assertDatasetValue(value, dataset);

  return (
    <>
      {controls}
      {/* The shape of the dataset follows the crop, since that is what the fetched values now hold.
          Exporting still downloads the whole slice selection rather than the plotted window. */}
      <MappedHeatmapVis
        key={viewKey}
        dataset={{ ...dataset, shape: croppedDims }}
        value={croppedValue as ArrayValue<NumericLikeType>}
        dimMapping={dimMapping}
        axisLabels={axisLabels}
        axisValues={croppedAxisValues}
        title={title}
        toolbarContainer={toolbarContainer}
        config={config}
      />
    </>
  );
}

/**
 * H5Web's NX heatmap container, unchanged except that the dimension mapper is `FiaDimensionMapper`,
 * which labels each dimension with its own name instead of `D<index>`, and that the plot itself is
 * `FiaHeatmapVis` (see above). Axis titles, tooltips and the signal picker behave exactly as before.
 *
 * Upstream: packages/app/src/vis-packs/nexus/containers/NxHeatmapContainer.tsx @ h5web v17.0.0-beta.1
 */
function FiaNxHeatmapContainer(props: VisContainerProps): JSX.Element {
  const { entity, toolbarContainer } = props;
  assertGroup(entity);

  const { attrValuesStore, filepath } = useDataContext();
  const nxData = useNxData(entity);

  const { signalDef, axisDefs, auxDefs, defaultSlice, silxStyle } = nxData;
  const [selectedDef, setSelectedDef] = useState(signalDef);
  const { dataset: selectedDataset } = selectedDef;

  /* Typed axis limits, one window per axis scale, kept outside the render tree: a live file being
   * rewritten suspends this visualization while it is refetched, and state held in this component would
   * be discarded along with it. See `axisLimitsStore.ts`. */
  const [limits, handleLimitsChange] = useAxisLimits(limitsScope(filepath, selectedDef.dataset.path));

  assertMinDims(selectedDataset, 2);
  const { shape: dims } = selectedDataset;
  const [dimMapping, setDimMapping] = useDimMappingState({ dims, axesCount: 2, defaultSlice });

  const axisLabels = axisDefs.map((def) => def?.label);
  const dimLabels = getAxisDisplays(axisDefs, attrValuesStore);
  const xAxisDef = axisDefs[dimMapping.indexOf('x')];
  const yAxisDef = axisDefs[dimMapping.indexOf('y')];

  const nxDataToFetch = useNxHeatmapDataToFetch(nxData, selectedDef);

  return (
    <>
      {auxDefs.length > 0 && (
        <NxHeatmapSignalPicker
          definitions={[signalDef, ...auxDefs]}
          value={selectedDef}
          onChange={setSelectedDef}
          toolbarContainer={toolbarContainer}
        />
      )}

      <FiaDimensionMapper
        className={visualizerStyles.dimMapper}
        dims={dims}
        dimLabels={dimLabels}
        dimMapping={dimMapping}
        canSliceFast={useNxValuesCached(nxData)}
        onChange={setDimMapping}
      />

      <VisBoundary resetKey={dimMapping}>
        <NxValuesFetcher
          nxData={nxDataToFetch}
          selection={getSliceSelection(dimMapping)}
          render={(nxValues) => {
            const { signal, axisValues, title } = nxValues;

            return (
              <FiaHeatmapVis
                // Re-decide H5Web's suggested options, and refit the view, when the plotted axes change.
                key={getHeatmapVisKey(selectedDef.dataset.path, xAxisDef, yAxisDef)}
                dataset={selectedDataset}
                value={signal}
                dims={dims}
                dimMapping={dimMapping}
                axisLabels={axisLabels}
                axisValues={axisValues}
                dimLabels={dimLabels}
                title={title}
                toolbarContainer={toolbarContainer}
                xAxisDef={xAxisDef}
                yAxisDef={yAxisDef}
                silxStyle={silxStyle}
                limits={limits}
                onLimitsChange={handleLimitsChange}
              />
            );
          }}
        />
      </VisBoundary>
    </>
  );
}

export { FiaHeatmapVis };

export default FiaNxHeatmapContainer;
