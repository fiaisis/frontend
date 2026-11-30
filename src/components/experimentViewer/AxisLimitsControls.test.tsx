import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUTO_LIMITS, type AxisLimits, type LimitsByAxis } from './axisLimits';
import AxisLimitsControls, { type LimitsAxis } from './AxisLimitsControls';

const X_AXIS: LimitsAxis = { path: '/S/H', label: 'H (rtu)', values: [10, 20, 30, 40], count: 4 };
const Y_AXIS: LimitsAxis = {
  path: '/S/E',
  label: 'Energy transfer (meV)',
  values: [0, 50, 100],
  count: 3,
};

const field = (bound: 'lower' | 'upper', axis: LimitsAxis): HTMLElement =>
  screen.getByRole('textbox', { name: `${bound} ${axis.label} limit` });

interface RenderOptions {
  toolbarContainer?: HTMLDivElement | undefined;
  xAxis?: LimitsAxis | undefined;
  yAxis?: LimitsAxis | undefined;
  limits?: LimitsByAxis;
}

const renderControls = (options: RenderOptions = {}): { onLimitsChange: ReturnType<typeof vi.fn> } => {
  const toolbarContainer =
    options.toolbarContainer === undefined ? document.createElement('div') : options.toolbarContainer;
  if (toolbarContainer) {
    document.body.appendChild(toolbarContainer); // H5Web portals its toolbar controls out of the tree
  }
  const onLimitsChange = vi.fn();

  render(
    <AxisLimitsControls
      toolbarContainer={toolbarContainer}
      xAxis={X_AXIS}
      yAxis={Y_AXIS}
      limits={{}}
      onLimitsChange={onLimitsChange}
      {...options}
    />
  );

  return { onLimitsChange };
};

/** H5Web's `Menu` renders its contents only while open, and needs `ResizeObserver` to place itself. */
const openLimits = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Limits' }));
};

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AxisLimitsControls', () => {
  test('offers nothing outside the viewer toolbar', () => {
    renderControls({ toolbarContainer: undefined });

    expect(screen.queryByRole('button', { name: 'Limits' })).not.toBeInTheDocument();
  });

  test('takes what is typed on an axis with no scale, and says why nothing was cropped', () => {
    const { onLimitsChange } = renderControls({
      xAxis: { ...X_AXIS, values: undefined },
      yAxis: undefined,
    });
    openLimits();

    fireEvent.change(field('lower', X_AXIS), { target: { value: '20' } });

    expect(field('lower', X_AXIS)).toHaveValue('20');
    expect(screen.getByRole('alert')).toHaveTextContent('H (rtu) has no scale of its own to limit');
    expect(onLimitsChange).not.toHaveBeenCalled();
  });

  test('joins the group of controls H5Web builds in the same bar', () => {
    const bar = document.createElement('div');
    const group = document.createElement('div');
    group.className = '_controls_1a2b3_12'; // what the CSS module turns the toolbar's `.controls` into
    bar.appendChild(group);

    renderControls({ toolbarContainer: bar });

    expect(group).toContainElement(screen.getByRole('button', { name: 'Limits' }));
  });

  test('takes what is typed on an axis that does not run in order, and says why', () => {
    const { onLimitsChange } = renderControls({ xAxis: { ...X_AXIS, values: [40, 10, 30, 20] } });
    openLimits();

    fireEvent.change(field('lower', X_AXIS), { target: { value: '20' } });

    expect(field('lower', X_AXIS)).toHaveValue('20');
    expect(screen.getByRole('alert')).toHaveTextContent('H (rtu) does not run in order');
    expect(onLimitsChange).not.toHaveBeenCalled();
  });

  test('says which part of each axis is being plotted', () => {
    renderControls({ limits: { [X_AXIS.path]: { min: 20, max: 30 } } });
    openLimits();

    expect(screen.getByText('2 of 4 px, 20 to 30')).toBeInTheDocument();
    expect(screen.getByText('3 of 3 px, 0 to 100')).toBeInTheDocument();
  });

  test('limits an axis whose scale is written as bin edges', () => {
    // Five edges, four pixels: what a NeXus energy axis usually looks like.
    renderControls({ xAxis: { ...X_AXIS, values: [5, 15, 25, 35, 45] } });
    openLimits();

    expect(field('lower', X_AXIS)).toBeEnabled();
    expect(screen.getByText('4 of 4 px, 10 to 40')).toBeInTheDocument();
  });

  test('shows one pair of limits per plotted axis, hinting at the range of the data', () => {
    renderControls();
    openLimits();

    expect(field('lower', X_AXIS)).toHaveAttribute('placeholder', '10');
    expect(field('upper', X_AXIS)).toHaveAttribute('placeholder', '40');
    expect(field('lower', Y_AXIS)).toHaveAttribute('placeholder', '0');
    expect(screen.getByText('x: H (rtu)')).toBeInTheDocument();
    expect(screen.getByText('y: Energy transfer (meV)')).toBeInTheDocument();
  });

  test('shows the limits that are already set, and blank ones where they are automatic', () => {
    renderControls({ limits: { [X_AXIS.path]: { min: 20, max: null } } });
    openLimits();

    expect(field('lower', X_AXIS)).toHaveValue('20');
    expect(field('upper', X_AXIS)).toHaveValue('');
  });

  test('reports the typed limits as they are typed, one end at a time', () => {
    const { onLimitsChange } = renderControls();
    openLimits();

    fireEvent.change(field('lower', X_AXIS), { target: { value: '20' } });
    expect(onLimitsChange).toHaveBeenLastCalledWith(X_AXIS.path, { min: 20, max: null });

    fireEvent.change(field('upper', X_AXIS), { target: { value: '30' } });
    expect(onLimitsChange).toHaveBeenLastCalledWith(X_AXIS.path, { min: 20, max: 30 });
  });

  test('hands one end back to the data when the field is cleared', () => {
    const { onLimitsChange } = renderControls({ limits: { [X_AXIS.path]: { min: 20, max: 30 } } });
    openLimits();

    fireEvent.change(field('upper', X_AXIS), { target: { value: '' } });
    expect(onLimitsChange).toHaveBeenCalledWith(X_AXIS.path, { min: 20, max: null });

    fireEvent.change(field('upper', X_AXIS), { target: { value: 'auto' } });
    expect(onLimitsChange).toHaveBeenLastCalledWith(X_AXIS.path, { min: 20, max: null });
  });

  test('keeps the limits as they were when a limit is not a number', () => {
    const limits: LimitsByAxis = { [X_AXIS.path]: { min: 20, max: 30 } };
    const { onLimitsChange } = renderControls({ limits });
    openLimits();

    fireEvent.change(field('lower', X_AXIS), { target: { value: 'bright pink' } });

    expect(screen.getByRole('alert')).toHaveTextContent('Enter a number for the lower limit');
    expect(onLimitsChange).not.toHaveBeenCalled();
  });

  test('keeps the limits as they were when the two ends cross over', () => {
    const limits: LimitsByAxis = { [X_AXIS.path]: { min: 20, max: 30 } };
    const { onLimitsChange } = renderControls({ limits });
    openLimits();

    fireEvent.change(field('lower', X_AXIS), { target: { value: '35' } });

    expect(screen.getByRole('alert')).toHaveTextContent('lower limit must be less than the upper limit');
    expect(onLimitsChange).not.toHaveBeenCalled();
  });

  test('says so when the limits miss the axis altogether', () => {
    const { onLimitsChange } = renderControls();
    openLimits();

    fireEvent.change(field('lower', Y_AXIS), { target: { value: '500' } });

    expect(screen.getByRole('alert')).toHaveTextContent('Energy transfer (meV) has no values in that range');
    expect(onLimitsChange).not.toHaveBeenCalled();
  });

  test('hands both ends back to the data when the axis is reset', () => {
    const limits: LimitsByAxis = { [X_AXIS.path]: { min: 20, max: 30 } };
    const { onLimitsChange } = renderControls({ limits });
    openLimits();

    const reset = screen.getByRole('button', { name: 'Reset H (rtu) limits' });
    expect(reset).toBeEnabled();
    fireEvent.click(reset);

    expect(onLimitsChange).toHaveBeenCalledWith(X_AXIS.path, AUTO_LIMITS);
  });

  test('has nothing to reset while an axis still follows the data', () => {
    renderControls({ limits: { [X_AXIS.path]: AUTO_LIMITS as AxisLimits } });
    openLimits();

    expect(screen.getByRole('button', { name: 'Reset H (rtu) limits' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset Energy transfer (meV) limits' })).toBeDisabled();
  });
});
