import { beforeEach, expect, test, vi } from 'vitest';

import { discoverGemBanks, loadGemBank } from './gemBanks';

import type { GemBank } from './types';

const get = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ h5Api: { get } }));

const filename = 'GEM104005.nxs';
const file = '/GEM/RBNumber/RB12345/autoreduced/' + filename;
const root = (id: number): string => `/mantid_workspace_${id}/workspace/`;
const bank: GemBank = {
  number: 3,
  path: root(3) + 'values',
  slice: 0,
  errorPath: root(3) + 'errors',
  axisPath: root(3) + 'axis1',
  unit: 'TOF',
};

beforeEach(() => {
  get.mockReset();
});

test('discovers numeric banks in order and only inspects focused Mantid data', async () => {
  const paths = [10, 3, 1, 2].flatMap((id) => ['values', 'errors', 'axis1'].map((name) => root(id) + name));
  get.mockImplementation(async (url, { params: { path } }) => {
    if (url === '/paths/') return { data: [...paths, root(1) + 'axis2', '/mantid_workspace_3/logs/x/values'] };
    if (url === '/attr/') return { data: { units: path.startsWith(root(3)) ? 'TOF' : ['dSpacing'] } };
    const shape = path.startsWith(root(2))
      ? [4, 3]
      : path.startsWith(root(10))
        ? [3]
        : path.endsWith('axis1') && path.startsWith(root(3))
          ? [4]
          : [1, 3];
    return { data: { kind: 'dataset', type: { class: 1 }, shape, attributes: [] } };
  });
  const banks = await discoverGemBanks(filename, file);
  expect(banks.map((b) => b.number)).toEqual([1, 3, 10]);
  expect(banks[0]).toMatchObject({ unit: 'dSpacing', axisSlice: 0, slice: 0 });
  expect(banks[1]).toEqual(bank);
  expect(banks[2].slice).toBeUndefined();
  expect(get.mock.calls.filter(([url]) => url === '/meta/').map(([, config]) => config.params.path)).toEqual(paths);
});

test('leaves other layouts to ordinary dataset discovery', async () => {
  get.mockResolvedValueOnce({ data: ['/entry/data', '/mantid_workspace_0/workspace/values'] });
  expect(await discoverGemBanks(filename, file)).toEqual([]);
  expect(get).toHaveBeenCalledTimes(1);
});

test('keeps an index-only bank discoverable when no axis is stored', async () => {
  get
    .mockResolvedValueOnce({ data: [bank.path] })
    .mockResolvedValueOnce({ data: { kind: 'dataset', type: { class: 1 }, shape: [3] } });
  expect(await discoverGemBanks(filename, file)).toEqual([{ number: 3, path: bank.path }]);
});

test('loads histogram centres, intensity and matching errors from the native NeXus bank', async () => {
  get
    .mockResolvedValueOnce({ data: [3, 8] })
    .mockResolvedValueOnce({ data: [100, 120, 180] })
    .mockResolvedValueOnce({ data: [1, 2] });
  expect(await loadGemBank(filename, file, 12345, bank, 'TOF')).toEqual({
    filename,
    bank: 3,
    axis: 'TOF',
    data: [3, 8],
    x: [110, 150],
    errors: [1, 2],
  });
  expect(get.mock.calls.map(([, config]) => config.params)).toEqual([
    { file, path: bank.path, selection: '0' },
    { file, path: bank.axisPath },
    { file, path: bank.errorPath, selection: '0' },
  ]);
});

test('prefers native d-spacing point coordinates and tolerates missing error bars', async () => {
  get.mockResolvedValueOnce({ data: [2, 7] }).mockResolvedValueOnce({ data: [0.3, 0.7] });
  const line = await loadGemBank(
    filename,
    file,
    12345,
    { ...bank, unit: 'dSpacing', errorPath: undefined },
    'dSpacing'
  );
  expect(line.x).toEqual([0.3, 0.7]);
  expect(line.errors).toBeUndefined();
  expect(get).toHaveBeenCalledTimes(2);
});

test('index uses the NeXus signal without a physical axis request', async () => {
  get.mockResolvedValueOnce({ data: [3, 4] });
  const line = await loadGemBank(filename, file, 12345, { number: 1, path: bank.path }, 'index');
  expect(line.x).toEqual([0, 1]);
  expect(get).toHaveBeenCalledTimes(1);
});

test.each([
  ['dSpacing', 'd'],
  ['TOF', 'TOF'],
] as const)('uses all three columns of the %s text file together', async (axis, suffix) => {
  get.mockResolvedValueOnce({ data: '# X Y E\r\n 0.5    1.25  2e-2\n1.1\t-2\t0.04\n' });
  const line = await loadGemBank(filename, file, 12345, { ...bank, unit: undefined }, axis);
  expect(line).toMatchObject({ axis, bank: 3, x: [0.5, 1.1], data: [1.25, -2], errors: [0.02, 0.04] });
  expect(get).toHaveBeenCalledWith('/text/instrument/GEM/experiment_number/12345', {
    responseType: 'text',
    params: { filename: `GEM104005-b_3-${suffix}.dat` },
  });
});

test.each(['', '0.1 1', '1 nan 0', '1 2 0.1\n2 invalid 0.2'])('rejects malformed bank text %j', async (data) => {
  get.mockResolvedValueOnce({ data });
  await expect(loadGemBank(filename, file, 12345, bank, 'dSpacing')).rejects.toThrow();
});

test.each([
  [[1, 2], [1], [1, 1]],
  [[1, 2], [1, 2], [1]],
  [
    [1, 2],
    [1, null, 3],
    [1, 1],
  ],
  [[[1, 2]], [1], [1]],
])('rejects inconsistent NeXus arrays %j', async (values, axis, errors) => {
  get
    .mockResolvedValueOnce({ data: values })
    .mockResolvedValueOnce({ data: axis })
    .mockResolvedValueOnce({ data: errors });
  await expect(loadGemBank(filename, file, 12345, bank, 'TOF')).rejects.toThrow();
});

test('does not guess the text filename for unrelated outputs', async () => {
  await expect(loadGemBank('merged.nxs', file, 12345, bank, 'dSpacing')).rejects.toThrow('Missing GEM run identifier');
  expect(get).not.toHaveBeenCalled();
});
