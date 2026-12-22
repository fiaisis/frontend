import { useEffect, useRef, useState } from 'react';

import { loadGemBank } from '../../lib/gemBanks';
import { fetchData1D, fetchErrorData } from '../../lib/plottingServiceAPI';

import type { FileConfig, GemBank, LinePlotData, PlotAxis } from '../../lib/types';

interface PlotRequest {
  fileIndex: number;
  filename: string;
  fullPath: string;
  source:
    | { bank: GemBank; experimentNumber?: number; axis: PlotAxis }
    | {
        path: string;
        errorPath?: string;
        slice?: number;
      };
}

function requestsFor(file: FileConfig, fileIndex: number, axis: PlotAxis, showErrors: boolean): PlotRequest[] {
  if (!file.enabled) return [];
  const { filename, fullPath = filename, experimentNumber, gem, path } = file;
  if (gem?.mode === 'banks') {
    return gem.banks
      .filter((bank) => gem.selected.includes(bank.number))
      .map((bank) => ({
        fileIndex,
        filename,
        fullPath,
        source: { bank, experimentNumber, axis },
      }));
  }
  if (!path) return [];
  const slices = file.selectedDatasetIs2D ? (file.selection?.length ? file.selection : [0]) : [undefined];
  return slices.map((slice) => ({
    fileIndex,
    filename,
    fullPath,
    source: { path, errorPath: showErrors ? file.errorPath : undefined, slice },
  }));
}

async function loadLine({ filename, fullPath, source }: PlotRequest): Promise<LinePlotData> {
  if ('bank' in source) {
    return loadGemBank(filename, fullPath, source.experimentNumber, source.bank, source.axis);
  }
  const { path, slice, errorPath } = source;
  const data = await fetchData1D(fullPath, path, slice);
  let errors: number[] | undefined;
  if (errorPath) {
    try {
      errors = await fetchErrorData(fullPath, errorPath, slice);
    } catch (error) {
      console.warn(`Failed to fetch error data for ${filename}:`, error);
    }
  }
  return { filename: slice === undefined ? filename : `${filename} [slice ${slice}]`, data, errors };
}

interface PlotState {
  lines: LinePlotData[];
  missing: string[];
}

interface PlotResult extends PlotState {
  loading: boolean;
  axis?: PlotAxis;
  mixed: boolean;
  setAxis: (axis: PlotAxis) => void;
}

export function usePlotData(
  files: FileConfig[],
  pageKey: string,
  showErrors: boolean,
  setError: (message: string | null) => void
): PlotResult {
  const [preferredAxis, setAxis] = useState<PlotAxis>('dSpacing');
  const [result, setResult] = useState<PlotState & { axis?: PlotAxis }>({ lines: [], missing: [] });
  const [loading, setLoading] = useState(false);
  const bankCache = useRef(new Map<string, Promise<LinePlotData>>());
  const datasetCache = useRef(new Map<string, Promise<LinePlotData>>());

  useEffect(() => {
    bankCache.current.clear();
    datasetCache.current.clear();
    setAxis('dSpacing');
  }, [pageKey]);

  const hasDatasets = files.some((file) => file.enabled && file.gem?.mode !== 'banks' && file.path);
  const hasBanks = files.some(
    (file) => file.enabled && file.gem?.mode === 'banks' && (!hasDatasets || file.gem.selected.length > 0)
  );
  const mixed = hasBanks && hasDatasets;
  const axis = hasBanks ? (mixed ? 'index' : preferredAxis) : undefined;
  // An unrelated discovery or page load must not restart in-flight curve requests.
  const selection = JSON.stringify(
    files.flatMap((file, index) => requestsFor(file, index, axis ?? 'index', showErrors))
  );

  useEffect(() => {
    let current = true;
    const requests: PlotRequest[] = JSON.parse(selection);
    const activeKeys = new Set<string>();
    const pending = requests.map((request) => {
      const key = JSON.stringify(request);
      const isBank = 'bank' in request.source;
      const cache = isBank ? bankCache.current : datasetCache.current;
      if (!isBank) activeKeys.add(key);
      let line = cache.get(key);
      if (!line) {
        line = loadLine(request);
        cache.set(key, line);
        // Let transient failures be retried when a bank is selected again.
        void line.catch(() => {
          if (cache.get(key) === line) cache.delete(key);
        });
      }
      return line;
    });
    // Ordinary datasets still refresh after deselection. Bank spectra are reused across axis changes.
    datasetCache.current.forEach((_, key, cache) => {
      if (!activeKeys.has(key)) cache.delete(key);
    });
    setLoading(pending.length > 0);
    if (!pending.length) {
      setResult({ lines: [], missing: [], axis });
      return;
    }
    setError(null);
    void Promise.allSettled(pending).then((settled) => {
      if (!current) return;
      const lines: LinePlotData[] = [];
      const missing: string[] = [];
      settled.forEach((entry, i) => {
        const { filename, source } = requests[i];
        if (entry.status === 'fulfilled') {
          lines.push({ ...entry.value, fileIndex: requests[i].fileIndex });
        } else if ('bank' in source) {
          missing.push(`${filename} · Bank ${source.bank.number}`);
        } else {
          console.error('Error fetching data:', entry.reason);
          setError('Failed to fetch data. Please check your backend connection.');
        }
      });
      setResult({ lines, missing, axis });
      setLoading(false);
    });
    return () => {
      current = false;
    };
  }, [axis, selection, setError]);
  // Never relabel the previous physical coordinates while a different axis loads.
  const visible = result.axis === axis ? result : { lines: [], missing: [] };
  return { ...visible, loading, axis, mixed, setAxis };
}
