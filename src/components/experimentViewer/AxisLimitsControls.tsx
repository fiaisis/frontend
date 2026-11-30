import { Btn, Menu, Separator } from '@h5web/lib';
import { Box, useTheme } from '@mui/material';
import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { MdFilterAlt, MdRestore } from 'react-icons/md';

import {
  type AxisLimits,
  AUTO_LIMITS,
  describeLimits,
  formatLimit,
  getBinCentres,
  getExtent,
  getLimitsError,
  hasLimits,
  type LimitsByAxis,
  parseLimit,
} from './axisLimits';
import styles from './AxisLimitsControls.module.css';
import inputStyles from '../../h5web/packages/lib/src/toolbar/controls/CellWidthInput.module.css';

/**
 * Toolbar equivalent of H5Web's colour-scale limits widget, for the *axes* of the heatmap: type the
 * range to plot along x and y, and the signal is cropped to it before H5Web plots it (see
 * `axisLimits.ts`). Each end can be left empty — or set to `auto` — to leave it to the data, exactly
 * like the colour bar's limits.
 *
 * Limits are remembered per axis scale dataset, so switching the y axis from `K` to `E` gives `E` its
 * own fresh pair instead of reusing `K`'s, and switching back restores them. They live in the
 * container, not in H5Web's persisted config, because they describe what is plotted rather than how.
 */

/** One plotted axis, with the scale needed to check and label the limits. */
export interface LimitsAxis {
  /** Path of the axis scale dataset, which the limits are remembered against. */
  path: string;
  /** Axis name with its units, e.g. `H (rtu)`. */
  label: string;
  /** The axis scale itself; without it there is nothing to crop against. */
  values: ArrayLike<number> | undefined;
  /** Pixels along this axis, which a scale has to match to be limitable. */
  count: number;
}

interface Props {
  toolbarContainer: HTMLDivElement | undefined;
  xAxis: LimitsAxis | undefined;
  yAxis: LimitsAxis | undefined;
  limits: LimitsByAxis;
  onLimitsChange: (axisPath: string, limits: AxisLimits) => void;
}

const BOUNDS = ['min', 'max'] as const;
type Bound = (typeof BOUNDS)[number];

const BOUND_WORDS: Record<Bound, string> = { min: 'lower', max: 'upper' };
const LIMIT_HINT = 'Leave empty (or type "auto") to let the data set this limit';

const draftKey = (path: string, bound: Bound): string => `${path}:${bound}`;

const AxisLimitsControls: React.FC<Props> = ({
  toolbarContainer,
  xAxis,
  yAxis,
  limits,
  onLimitsChange,
}): JSX.Element | null => {
  const theme = useTheme();

  // What is typed, and why a keystroke was refused; both are per field and are dropped on blur.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  const axes = useMemo(() => [xAxis, yAxis].filter((axis): axis is LimitsAxis => axis !== undefined), [xAxis, yAxis]);

  if (!toolbarContainer || axes.length === 0) {
    return null;
  }

  const clearDraft = (path: string): void => {
    setDrafts((prev) => {
      const next = { ...prev };
      BOUNDS.forEach((bound) => delete next[draftKey(path, bound)]);
      return next;
    });
    setErrors((prev) => {
      const next = { ...prev };
      BOUNDS.forEach((bound) => delete next[draftKey(path, bound)]);
      return next;
    });
  };
  /**
   * What one end of one axis currently says: the text being typed if there is any, so that both ends
   * can be filled in without waiting for the parent to echo the first one back.
   */
  const getDraft = (axis: LimitsAxis, bound: Bound): number | null | undefined => {
    const text = drafts[draftKey(axis.path, bound)];
    return text === undefined ? (limits[axis.path]?.[bound] ?? null) : parseLimit(text);
  };

  const applyDraft = (axis: LimitsAxis, bound: Bound, text: string): void => {
    const key = draftKey(axis.path, bound);
    const other: Bound = bound === 'min' ? 'max' : 'min';

    const parsed = parseLimit(text);
    if (parsed === undefined) {
      setErrors((prev) => ({
        ...prev,
        [key]: `Enter a number for the ${BOUND_WORDS[bound]} limit, or leave it empty.`,
      }));
      return;
    }

    const otherValue = getDraft(axis, other);
    if (otherValue === undefined) {
      return; // the other end is the invalid one, and already says so
    }

    const nextLimits: AxisLimits =
      bound === 'min' ? { min: parsed, max: otherValue } : { min: otherValue, max: parsed };

    if (!hasLimits(nextLimits)) {
      setErrors((prev) => ({ ...prev, [key]: '' }));
      onLimitsChange(axis.path, nextLimits); // both ends handed back to the data
      return;
    }

    /* A field takes whatever the user types, whatever the file happens to say about that axis: the
     * reason a window cannot be taken from a scale that does not line up with its pixels, or that does
     * not run in order, is said here rather than enforced by disabling the control. This is a control
     * for every NeXus heatmap, not an opinion about one instrument's axes. */
    const bins = getBinCentres(axis.values, axis.count);
    const status = describeLimits(axis.label, axis.values, nextLimits, axis.count);
    const error = !bins || !status.canLimit ? status.detail : getLimitsError(axis.label, bins.centres, nextLimits);

    setErrors((prev) => ({ ...prev, [key]: error ?? '' }));
    if (!error) {
      onLimitsChange(axis.path, nextLimits);
    }
  };

  return createPortal(
    <div className={styles.wrapper}>
      <Separator />

      <Menu label="Limits" Icon={MdFilterAlt}>
        {axes.map((axis) => {
          const axisLimits = limits[axis.path] ?? AUTO_LIMITS;
          const extent = getExtent(axis.values);
          const status = describeLimits(axis.label, axis.values, axisLimits, axis.count);
          const error = BOUNDS.map((bound) => errors[draftKey(axis.path, bound)]).find(Boolean);

          return (
            <div key={axis.path} className={styles.group}>
              <div className={styles.heading}>
                <span className={styles.axis}>
                  {axis.path === xAxis?.path ? 'x' : 'y'}: {axis.label}
                </span>

                <Btn
                  label={`Reset ${axis.label} limits`}
                  Icon={MdRestore}
                  iconOnly
                  small
                  disabled={!hasLimits(limits[axis.path])}
                  onClick={() => {
                    clearDraft(axis.path);
                    onLimitsChange(axis.path, AUTO_LIMITS);
                  }}
                />
              </div>

              <div className={styles.fields}>
                {BOUNDS.map((bound) => {
                  const key = draftKey(axis.path, bound);
                  const committed = formatLimit(axisLimits[bound]);
                  const value = drafts[key] ?? committed;

                  return (
                    <React.Fragment key={bound}>
                      {bound === 'max' && <span className={styles.dash}>–</span>}
                      <input
                        className={inputStyles.input}
                        type="text"
                        inputMode="decimal"
                        spellCheck={false}
                        autoComplete="off"
                        value={value}
                        placeholder={extent ? String(bound === 'min' ? extent[0] : extent[1]) : undefined}
                        data-modified={axisLimits[bound] !== null || undefined}
                        aria-label={`${BOUND_WORDS[bound]} ${axis.label} limit`}
                        title={LIMIT_HINT}
                        onChange={(event) => {
                          const { value: text } = event.target;
                          setDrafts((prev) => ({ ...prev, [key]: text }));
                          applyDraft(axis, bound, text);
                        }}
                        onBlur={() => clearDraft(axis.path)}
                      />
                    </React.Fragment>
                  );
                })}
              </div>

              {error && (
                <Box role="alert" sx={{ mt: 0.5, color: theme.palette.error.main, fontSize: '0.8rem' }}>
                  {error}
                </Box>
              )}

              <p className={styles.status}>{status.detail}</p>
            </div>
          );
        })}

        <p className={styles.hint}>Limits crop what is plotted; the colour bar still scales itself.</p>
      </Menu>
    </div>,
    toolbarContainer
  );
};

export default AxisLimitsControls;
