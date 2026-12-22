import {
  discoverFileStructure,
  fetchAttributes,
  fetchData1D,
  fetchErrorData,
  fetchGemBankText,
  fetchSearchablePaths,
} from './plottingServiceAPI';

import type { GemBank, LinePlotData, PlotAxis } from './types';

const bankPath = /^\/mantid_workspace_([1-9]\d*)\/workspace\/(values|axis1|errors)$/;
const isSingleSpectrum = (shape: number[]): boolean =>
  (shape.length === 1 || (shape.length === 2 && shape[0] === 1)) && shape[shape.length - 1] > 0;

// A focused GEM bank has one spectrum. Logs and instrument metadata can contain
// thousands of other paths, so only inspect them if the user asks for Dataset mode.
export async function discoverGemBanks(filename: string, fullPath: string): Promise<GemBank[]> {
  const paths = (await fetchSearchablePaths(fullPath)).filter((path) => bankPath.test(path));
  if (!paths.length) return [];
  const { datasets } = await discoverFileStructure(filename, fullPath, paths);
  const byPath = new Map(datasets.map((dataset) => [dataset.path, dataset]));
  const signals = datasets.filter((d) => d.path.endsWith('/values') && isSingleSpectrum(d.shape));
  const banks = await Promise.all(
    signals.map(async (signal): Promise<GemBank> => {
      const number = Number(bankPath.exec(signal.path)![1]);
      const path = signal.path.replace(/values$/, 'axis1');
      const axis = byPath.get(path);
      const bank: GemBank = {
        number,
        path: signal.path,
        slice: signal.is2D ? 0 : undefined,
        errorPath: signal.errorPath,
      };
      if (axis && isSingleSpectrum(axis.shape)) {
        const { units } = await fetchAttributes(fullPath, path);
        const unit = String(units).trim().toLowerCase();
        bank.unit = unit === 'dspacing' ? 'dSpacing' : unit === 'tof' ? 'TOF' : undefined;
        bank.axisPath = path;
        bank.axisSlice = axis.is2D ? 0 : undefined;
      }
      return bank;
    })
  );
  return banks.sort((a, b) => a.number - b.number);
}

type Spectrum = Pick<LinePlotData, 'data' | 'errors'> & { x: number[] };

function parseFocusedData(text: string): Spectrum {
  const x: number[] = [];
  const data: number[] = [];
  const errors: number[] = [];
  for (const row of text.split(/\r?\n/)) {
    const line = row.trim();
    if (!line || line.startsWith('#')) continue;
    const columns = line.split(/\s+/).map(Number);
    if (columns.length !== 3 || !columns.every(Number.isFinite)) throw new Error('Invalid GEM XYE row');
    x.push(columns[0]);
    data.push(columns[1]);
    errors.push(columns[2]);
  }
  return { x, data, errors };
}

export async function loadGemBank(
  filename: string,
  fullPath: string,
  experimentNumber: number | undefined,
  bank: GemBank,
  axis: PlotAxis
): Promise<LinePlotData> {
  let spectrum: Spectrum;
  if (axis === 'index' || (axis === bank.unit && bank.axisPath)) {
    const [data, rawX, errors] = await Promise.all([
      fetchData1D(fullPath, bank.path, bank.slice),
      axis !== 'index' && bank.axisPath ? fetchData1D(fullPath, bank.axisPath, bank.axisSlice) : undefined,
      bank.errorPath ? fetchErrorData(fullPath, bank.errorPath, bank.slice).catch(() => undefined) : undefined,
    ]);
    if (
      !Array.isArray(data) ||
      !data.every(Number.isFinite) ||
      (rawX && (!Array.isArray(rawX) || !rawX.every(Number.isFinite)))
    ) {
      throw new Error('Invalid NeXus spectrum');
    }
    // Histograms store one more edge than intensity. Point data already stores the centres.
    const x =
      axis === 'index'
        ? data.map((_, i) => i)
        : rawX?.length === data.length + 1
          ? data.map((_, i) => (rawX[i] + rawX[i + 1]) / 2)
          : rawX;
    if (!x) throw new Error('Missing NeXus axis');
    spectrum = { data, x, errors };
  } else {
    // ISIS Powder writes the TOF group to .nxs and a separate XYE file for each
    // unit and bank. Use all three columns together, never mix their bin grids.
    const stem = /^(GEM\d+)\.nxs$/i.exec(filename)?.[1];
    if (!stem || experimentNumber === undefined) throw new Error('Missing GEM run identifier');
    const suffix = axis === 'dSpacing' ? 'd' : 'TOF';
    spectrum = parseFocusedData(await fetchGemBankText(experimentNumber, `${stem}-b_${bank.number}-${suffix}.dat`));
  }
  const { x, data, errors } = spectrum;
  if (
    !data.length ||
    x.length !== data.length ||
    (errors && (errors.length !== data.length || !errors.every(Number.isFinite)))
  ) {
    throw new Error('Invalid GEM spectrum length or uncertainties');
  }
  return { filename, bank: bank.number, axis, ...spectrum };
}
