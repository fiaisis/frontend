// ============= H5 Viewer Types =============
// Types for HDF5 data visualization

import type { DataArray1D } from './plottingServiceAPI';
import type { DType } from '@h5web/app';

export const reductionStates = ['ERROR', 'UNSUCCESSFUL', 'SUCCESSFUL', 'NOT_STARTED'] as const;

export type ReductionState = (typeof reductionStates)[number];

export interface Job {
  id: number;
  start: string;
  end: string;
  state: ReductionState;
  status_message: string;
  runner_image: string;
  type: string;
  inputs: {
    [key: string]: string | number | boolean | null;
  };
  outputs: string;
  stacktrace: string;
  script: {
    value: string;
  };
  run: {
    experiment_number: number;
    filename: string;
    run_start: string;
    run_end: string;
    title: string;
    users: string;
    good_frames: number;
    raw_frames: number;
    instrument_name: string;
  };
}

export interface JobQueryFilters {
  experiment_number_in?: number[];
  title?: string;
  job_state_in?: string[];
  filename?: string;
  instrument_in?: string[];
  job_start_before?: string;
  job_start_after?: string;
  job_end_before?: string;
  job_end_after?: string;
  run_start_before?: string;
  run_start_after?: string;
  run_end_before?: string;
  run_end_after?: string;
  experiment_number_after?: number;
  experiment_number_before?: number;
}

export type MantidVersionMap = Record<string, string>;

// Discovered dataset information from H5 files
export interface DatasetInfo {
  path: string;
  shape: number[];
  dtype: DType;
  errorPath?: string;
  is1D: boolean;
  is2D: boolean;
  isPrimary?: boolean; // Whether this dataset has a 'signal' attribute (primary data)
}

export const AXIS_LABELS = {
  dSpacing: 'D-spacing (Å)',
  TOF: 'Time of flight (µs)',
  index: 'Index',
};

export type PlotAxis = keyof typeof AXIS_LABELS;

export interface GemBank {
  number: number;
  path: string;
  slice?: number;
  errorPath?: string;
  axisPath?: string;
  axisSlice?: number;
  unit?: Exclude<PlotAxis, 'index'>;
}

// File configuration for H5 data fetching and visualization
export interface FileConfig {
  filename: string;
  instrument?: string;
  experimentNumber?: number;
  gem?: {
    banks: GemBank[];
    selected: number[];
    mode: 'banks' | 'dataset';
  };
  fullPath?: string; // Full path from the plotting API
  path?: string; // Selected dataset path (undefined until user selects)
  errorPath?: string; // Path to error dataset if available
  enabled: boolean; // Whether this file is selected for discovery
  selection?: number[]; // Selection indices for slicing (for 2D→1D plots) - supports multiple slices
  selectionInputMode?: 'text' | 'chips'; // UI mode for selection input

  // Discovered datasets from h5grove
  discoveredDatasets?: DatasetInfo[]; // All numeric datasets found in the file
  isDiscovered?: boolean; // Whether datasets have been discovered
  selectedDatasetIs2D?: boolean; // Whether the selected dataset is 2D (for slice support)
}

// Data point for line plotting
export interface LinePlotData {
  filename: string;
  data: DataArray1D;
  errors?: DataArray1D;
  color?: string;
  bank?: number;
  fileIndex?: number;
  x?: DataArray1D;
  axis?: PlotAxis;
}

// Filter for the h5 files to include
export const outputFilter = ['.h5', '.hdf5', '.nxs', '.nxspe'];
