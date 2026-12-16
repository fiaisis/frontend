import { Alert, Box, Button, Slider, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import React from 'react';

import { h5webControlSx } from './h5webControls';
import { suggestWindow, voxelShare } from './intensityModel';
import IntensityWindowPanel from './IntensityWindowPanel';
import { applyProgress, applyUpload, emptyAccount } from './loadingModel';
import { DEFAULT_RENDER_SETTINGS, VolumeRenderer } from './renderer';
import { floatDomainToStored, formatDomainValue } from './scale';
import { sliceDisplayRange, sliceFraction, sliceIndexFromFraction } from './slicePlane';
import SliceScrubber from './SliceScrubber';
import VolumeLoadingBar from './VolumeLoadingBar';

import type { AirInfo, WindowSuggestion } from './intensityModel';
import type { ProgressAccount } from './loadingModel';
import type { VolumeFrameStats } from './renderer';
import type { SliceRange, SliceSide } from './slicePlane';
import type { LevelName, VolumeFailure, VolumeHistogram } from './types';
import type { VolumeViewState } from './useVolumeAsset';
import type { JobTableChromeColors } from '../../jobs/constants';
import type { Domain } from '@h5web/shared/vis-models';

/**
 * The 3D side of the IMAT stack viewer.
 *
 * This is the whole 3D experience in one place: the canvas, the loading bar, the intensity window, the render
 * controls and the provenance strip. It is loaded lazily from `IMATViewer` so that three.js and the shaders
 * never reach a user who stays in 2D.
 *
 * Two behaviours are worth knowing before reading the code:
 *
 *   - levels are uploaded as they arrive. The preview is a 3 MB transfer and the full level is a 26 MB one, so
 *     the picture appears about ten times sooner than if the view waited for everything;
 *   - the intensity window is a shader uniform. Moving it redraws; it does not re-download, re-upload, or
 *     touch the voxel array, which is the reason the volume is stored 16-bit rather than pre-windowed.
 */

export type ImatVolumePanelProps = {
  volume: VolumeViewState;
  chrome: JobTableChromeColors;
  /** Run label for messages, e.g. `IMAT00040959`. */
  runLabel: string | null;
};

const QUALITY_STEPS = { low: 128, medium: 256, high: 384 } as const;
type Quality = keyof typeof QUALITY_STEPS;

const LEVEL_LABELS: Record<LevelName, string> = { preview: 'Quick', volume: 'Full' };

/**
 * A caption for a group of toggle buttons. The accessible names were always there, which is not the same as a
 * sighted user knowing what `Quick / Full` or `Low / Medium / High` are choices about.
 */
const GroupCaption: React.FC<{ label: string; chrome: JobTableChromeColors }> = ({ label, chrome }) => (
  <Typography
    variant="caption"
    sx={{
      color: alpha(chrome.text, 0.6),
      textTransform: 'uppercase',
      letterSpacing: '0.06em',
      whiteSpace: 'nowrap',
      mr: -0.75,
    }}
  >
    {label}
  </Typography>
);

function failureTitle(failure: VolumeFailure | null): string {
  switch (failure) {
    case 'forbidden':
      return 'You do not have access to this experiment';
    case 'unauthorized':
      return 'Your session has expired';
    case 'missing':
      return 'This run has no 3D preview';
    default:
      return 'The 3D preview could not be loaded';
  }
}

/** The part of a path that names a scan. The mount prefix is the same on every machine and tells you nothing. */
function shortenSource(source: string): string {
  const parts = source.split('/').filter(Boolean);
  return parts.length > 0 ? parts.slice(-2).join('/') : source;
}

const ImatVolumePanel: React.FC<ImatVolumePanelProps> = ({ volume, chrome, runLabel }) => {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [renderer, setRenderer] = React.useState<VolumeRenderer | null>(null);
  const [fatal, setFatal] = React.useState<string | null>(null);
  // Bumping this throws away the WebGL context and builds another one. A refused texture upload is not
  // something the user can do anything about except ask for a fresh context, and without this the only way
  // out of a failed render is leaving the view.
  const [renderGeneration, setRenderGeneration] = React.useState(0);
  const [stats, setStats] = React.useState<VolumeFrameStats | null>(null);
  const [account, setAccount] = React.useState<ProgressAccount>(emptyAccount);
  const [level, setLevel] = React.useState<LevelName>('preview');
  const [quality, setQuality] = React.useState<Quality>('medium');
  const [colormap, setColormap] = React.useState(1);
  const [density, setDensity] = React.useState(DEFAULT_RENDER_SETTINGS.density);
  const [gain, setGain] = React.useState(DEFAULT_RENDER_SETTINGS.gain);
  const [voxelZ, setVoxelZ] = React.useState(1);
  /**
   * The cut plane. A fraction through the volume rather than a slice index, because the number of planes
   * doubles and halves when the resolution level changes and the plane is meant to stay where it was.
   */
  const [sliceOn, setSliceOn] = React.useState(false);
  const [sliceFractionValue, setSliceFractionValue] = React.useState(0.5);
  const [sliceHidden, setSliceHidden] = React.useState<SliceSide>('above');
  const [sliceOpacity, setSliceOpacity] = React.useState(1);
  const [sliceRange, setSliceRange] = React.useState<SliceRange>('window');

  const { asset, levels, progress, status } = volume;

  // The window is kept in the reconstruction's own units, because that is what the 2D viewer shows and what
  // the histogram's edges are measured in.
  const [intensityWindow, setIntensityWindow] = React.useState<Domain>(asset?.meta.window ?? [0, 1]);
  const [invert, setInvert] = React.useState<boolean>(asset?.meta.invert ?? false);

  const scale = React.useMemo(
    () => ({ offset: asset?.meta.scaleOffset ?? 0, factor: asset?.meta.scaleFactor ?? 1 }),
    [asset]
  );
  const dataDomain = React.useMemo<Domain>(() => asset?.meta.dataDomain ?? [0, 1], [asset]);

  // The histogram is counted in the reconstruction's own units, not in the texture's 16-bit storage units, and
  // the asset's `edges` dataset says so: it runs from `min` to `max` rather than from 0 to 65535, which is what
  // `VolumeHistogram` in `types.ts` documents too. Leaving it alone is correct, and it used not to be. This
  // used to run every edge through `storedToFloat`, which is right once and a double conversion twice: on
  // `IMAT00041047` that squeezed 1024 bins spanning 0.023 into an interval 8e-9 wide, so the whole distribution
  // drew on one pixel of the axis. The voxels are the only thing in the asset that is in stored units, and the
  // window is converted to them at the renderer boundary below.
  const histogram = React.useMemo<VolumeHistogram | null>(() => {
    const raw = asset?.histogram;
    if (!raw || raw.counts.length === 0) return null;
    return { counts: raw.counts, edges: Float32Array.from(raw.edges) };
  }, [asset]);

  const air = React.useMemo<AirInfo | null>(
    () =>
      asset
        ? {
            // Same story as the histogram: the writer measures the medium on the values it is about to write.
            value: asset.meta.background,
            fraction: asset.meta.backgroundFraction,
            // The writer flips the display when dense material is dimmer than the medium, which is the same
            // fact as which side of the air the sample is on.
            sampleAbove: !asset.meta.invert,
          }
        : null,
    [asset]
  );

  const auto = React.useMemo<WindowSuggestion | null>(
    () => (asset ? suggestWindow(histogram, air, dataDomain, asset.meta.window) : null),
    [asset, histogram, air, dataDomain]
  );

  const voxelFraction = React.useMemo(() => voxelShare(histogram, intensityWindow), [histogram, intensityWindow]);

  // Create the renderer once the canvas exists; a browser without WebGL is a message, not a crash.
  React.useLayoutEffect(() => {
    const host = containerRef.current;
    if (!host) return undefined;

    let created: VolumeRenderer | null = null;
    try {
      created = new VolumeRenderer(host);
    } catch (error) {
      setFatal(
        `This browser could not start 3D rendering (${error instanceof Error ? error.message : 'unknown reason'}). ` +
          'The 2D slice viewer works without it.'
      );
      return undefined;
    }

    created.onFirstFrame = (frameStats) => {
      setStats(frameStats);
      // The upload phase is finished when the first frame has been drawn with the new bytes in it.
      setAccount((current) => {
        const total = current.requests.upload?.total ?? current.requests.upload?.completed ?? 0;
        return applyUpload(current, total, total);
      });
    };

    created.onStats = setStats;

    setRenderer(created);
    return () => {
      created?.dispose();
      setRenderer(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the generation is the re-entry point. The
    // renderer is built from the container element and nothing else, and re-running this on prop changes
    // would throw away the context, the uploads and the camera of anyone whose component merely re-rendered.
  }, [renderGeneration]);

  // Fold the loader's byte progress into the same account as the upload phase.
  React.useEffect(() => {
    if (progress) setAccount((current) => applyProgress(current, progress));
  }, [progress]);

  // A different run starts the bar again, including the lookup that happens before any bytes move.
  React.useEffect(() => {
    setAccount((current) =>
      volume.availability === 'unknown' && status === 'idle'
        ? applyProgress(current, { key: 'discover', phase: 'discover', loaded: 0, total: null })
        : current
    );
  }, [volume.availability, status]);

  // New asset: start again, and open on a window fitted to the sample rather than to its range.
  const loadedFor = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!asset) return;
    if (loadedFor.current === asset.file) return;
    loadedFor.current = asset.file;
    setIntensityWindow(auto?.window ?? asset.meta.window);
    setInvert(asset.meta.invert);
    setStats(null);
  }, [asset, auto]);

  // Upload whatever has arrived, in arrival order.
  const framedFor = React.useRef<string | null>(null);
  const retryRender = React.useCallback(() => {
    setFatal(null);
    setStats(null);
    // The new renderer has no framing, and the effect that supplies it keys off the asset file name, so that
    // mark has to be cleared or the retry shows an empty box instead of the volume.
    framedFor.current = null;
    setRenderGeneration((generation) => generation + 1);
  }, []);
  React.useEffect(() => {
    if (!renderer || !asset) return;

    try {
      levels.forEach(({ name, level: data }) => {
        if (!renderer.hasLevel(name)) renderer.setLevel(name, data);
      });

      const wanted: LevelName = renderer.hasLevel('volume') ? 'volume' : 'preview';
      if (renderer.activeLevelName !== wanted && renderer.hasLevel(wanted)) {
        renderer.setActiveLevel(wanted);
        setLevel(wanted);
      }

      if (!renderer.hasLevel('volume')) {
        // Still waiting for the full level: show the upload of what is on screen rather than nothing.
        const previewBytes = asset.preview.uncompressedBytes;
        setAccount((current) => (current.requests.upload ? current : applyUpload(current, 0, previewBytes)));
      }

      // Frame it once, when the first level lands. Reframing on every arrival would yank the view away from
      // anyone who had already started rotating it while the rest downloaded.
      if (framedFor.current !== asset.file) {
        framedFor.current = asset.file;
        renderer.focus();
      }

      renderer.setWindow(floatDomainToStored(intensityWindow, scale), invert);
    } catch (error) {
      setFatal(error instanceof Error ? error.message : 'The volume could not be displayed.');
    }
    // Window and invert have their own effect; re-running `setWindow` here is harmless and keeps a freshly
    // uploaded level consistent with the window the user has already moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderer, asset, levels]);

  React.useEffect(() => {
    renderer?.setWindow(floatDomainToStored(intensityWindow, scale), invert);
  }, [renderer, intensityWindow, invert, scale]);

  React.useEffect(() => {
    renderer?.setRenderSettings({
      colormap,
      density,
      gain,
      gradient: DEFAULT_RENDER_SETTINGS.gradient,
      steps: QUALITY_STEPS[quality],
      // Low quality is what people reach for when the machine is struggling, so it drops the eight texel
      // fetches per sample to one as well as shortening the ray.
      smooth: quality !== 'low',
    });
  }, [renderer, colormap, density, gain, quality]);

  React.useEffect(() => {
    renderer?.setVoxelZRatio(voxelZ);
  }, [renderer, voxelZ]);

  // The plane belongs to the level on screen - 128 planes at quick, 256 at full - but going through a fraction
  // means a disagreement between this component and the renderer about which level is bound can only ever move
  // the plane by half a plane of the coarser level, not by a factor of two.
  const sliceCount = asset ? (level === 'volume' ? asset.volume.shape[0] : asset.preview.shape[0]) : 0;
  const sliceStride = asset ? (level === 'volume' ? asset.meta.downsample : asset.meta.previewDownsample)[0] : 1;
  const sliceSource = asset ? asset.meta.sourceShape[0] : 0;
  const sliceIndex = sliceCount > 0 ? sliceIndexFromFraction(sliceFractionValue, sliceCount) : 0;
  // The slice's value range, in stored units, decided independently of the volume's window: a reviewer can be
  // looking at the whole run on the plane while the volume stays windowed to the feature they are chasing.
  const sliceWindow = React.useMemo(
    () => floatDomainToStored(sliceDisplayRange(sliceRange, intensityWindow, dataDomain), scale),
    [sliceRange, intensityWindow, dataDomain, scale]
  );

  React.useEffect(() => {
    if (!renderer) return;
    renderer.setSlicePlane(
      sliceOn && sliceCount > 1
        ? { index: sliceIndex, count: sliceCount, hidden: sliceHidden, opacity: sliceOpacity, window: sliceWindow }
        : null
    );
  }, [renderer, sliceOn, sliceIndex, sliceCount, sliceHidden, sliceOpacity, sliceWindow]);

  React.useEffect(() => {
    if (renderer && level !== renderer.activeLevelName) renderer.setActiveLevel(level);
  }, [renderer, level]);

  const problem =
    status === 'missing' || status === 'forbidden' || status === 'error'
      ? { title: failureTitle(volume.failure), message: volume.message, retry: status === 'error' }
      : volume.availability === 'missing'
        ? { title: failureTitle('missing'), message: volume.availabilityHint, retry: false }
        : volume.availability === 'forbidden'
          ? { title: failureTitle('forbidden'), message: volume.availabilityHint, retry: false }
          : null;

  // The bar sits over the canvas until something has actually been drawn - which happens as soon as the
  // quick level lands, roughly ten times sooner than the full one - and then moves to the side panel so the
  // rest of the download stays visible without covering the picture.
  const hasFrame = stats !== null;
  const showBar = !hasFrame && !problem && !fatal;
  const showSideBar = hasFrame && status === 'loading';

  const controlSx = {
    borderRadius: 0,
    borderColor: chrome.border,
    color: chrome.text,
    textTransform: 'none' as const,
    '&.Mui-selected': {
      color: chrome.accent,
      backgroundColor: alpha(chrome.accent, 0.12),
      boxShadow: `inset 0 -2px 0 ${chrome.accent}`,
      fontWeight: 700,
    },
    '&.Mui-disabled': { color: alpha(chrome.text, 0.42) },
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0, overflow: 'hidden' }}>
      <Box
        component="section"
        aria-label="3D viewer controls"
        sx={{
          ...h5webControlSx(chrome),
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 1.5,
          p: 1.25,
          border: `1px solid ${chrome.border}`,
          backgroundColor: chrome.surface,
          borderRadius: 0,
        }}
      >
        <GroupCaption label="Resolution" chrome={chrome} />
        <ToggleButtonGroup
          size="small"
          value={level}
          exclusive
          onChange={(_e, next) => next && setLevel(next)}
          aria-label="Resolution"
          disabled={status !== 'ready'}
        >
          {(['preview', 'volume'] as LevelName[]).map((name) => (
            <ToggleButton key={name} value={name} disabled={!renderer?.hasLevel(name)} sx={controlSx}>
              {LEVEL_LABELS[name]}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>

        <GroupCaption label="Quality" chrome={chrome} />
        <ToggleButtonGroup
          size="small"
          value={quality}
          exclusive
          onChange={(_e, next) => next && setQuality(next)}
          aria-label="Render quality"
        >
          {(['low', 'medium', 'high'] as Quality[]).map((name) => (
            <ToggleButton key={name} value={name} sx={controlSx}>
              {name[0]?.toUpperCase() + name.slice(1)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>

        <GroupCaption label="Colour" chrome={chrome} />
        <ToggleButtonGroup
          size="small"
          value={colormap}
          exclusive
          onChange={(_e, next) => typeof next === 'number' && setColormap(next)}
          aria-label="Colour"
        >
          {[
            { value: 0, label: 'Grey' },
            { value: 1, label: 'Viridis' },
            { value: 2, label: 'Hot' },
          ].map((option) => (
            <ToggleButton key={option.value} value={option.value} sx={controlSx}>
              {option.label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>

        {/* Beside the colour map rather than under the window: which end of the window reads as bright is a
            rendering choice like the palette, and it is the control people look for when the sample comes up as
            a black blob in a white fog. The window itself stays in the panel on the right. */}
        <Tooltip title="Flip which end of the window is bright">
          <ToggleButton
            value="invert"
            size="small"
            aria-label="Invert"
            selected={invert}
            disabled={!asset}
            onChange={() => setInvert(!invert)}
            sx={controlSx}
          >
            Invert
          </ToggleButton>
        </Tooltip>

        <Box sx={{ flex: '1 1 auto' }} />

        <Tooltip title="Frame the volume again">
          <span>
            <Button
              size="small"
              variant="outlined"
              disabled={!asset}
              onClick={() => renderer?.focus()}
              sx={{ borderRadius: 0, borderColor: chrome.border, color: chrome.text }}
            >
              Reset view
            </Button>
          </span>
        </Tooltip>
      </Box>

      {problem ? (
        <Alert
          severity={problem.retry ? 'error' : 'warning'}
          sx={{ mt: '-1px', borderRadius: 0 }}
          action={
            problem.retry ? (
              <Button size="small" onClick={volume.retry} sx={{ color: chrome.accent }}>
                Try again
              </Button>
            ) : null
          }
        >
          <strong>{problem.title}</strong>
          {problem.message ? <Box sx={{ mt: 0.5, fontSize: '0.8125rem' }}>{problem.message}</Box> : null}
        </Alert>
      ) : null}

      {fatal ? (
        <Alert
          severity="error"
          sx={{ mt: '-1px', borderRadius: 0 }}
          action={
            <Button size="small" color="inherit" onClick={retryRender}>
              Try again
            </Button>
          }
        >
          {fatal}
        </Alert>
      ) : null}

      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', lg: 'row' }, flex: 1, minHeight: 0, minWidth: 0 }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0, minWidth: 0 }}>
          {/* Canvas and its overlays in one box, the scrubber underneath: the strip is part of the view, and
              putting it beside the canvas would take width from the picture it moves through. */}
          <Box sx={{ position: 'relative', flex: '1 1 auto', minHeight: { xs: 320, lg: 0 }, minWidth: 0 }}>
            <Box ref={containerRef} sx={{ position: 'absolute', inset: 0, backgroundColor: '#10151c' }} />

            {showBar ? (
              <Box
                sx={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  p: 2,
                }}
              >
                <Box sx={{ width: 'min(460px, 100%)' }}>
                  <VolumeLoadingBar account={account} chrome={chrome} />
                </Box>
              </Box>
            ) : null}

            {!showBar && !problem && !fatal ? (
              <Box
                role="group"
                aria-label="Camera"
                sx={{
                  position: 'absolute',
                  left: 1,
                  bottom: 1,
                  display: 'flex',
                  gap: 0.5,
                  flexWrap: 'wrap',
                  maxWidth: '70%',
                }}
              >
                {[
                  { label: 'Rotate left', action: () => renderer?.orbit(-Math.PI / 12, 0) },
                  { label: 'Rotate right', action: () => renderer?.orbit(Math.PI / 12, 0) },
                  { label: 'Tilt up', action: () => renderer?.orbit(0, -Math.PI / 16) },
                  { label: 'Tilt down', action: () => renderer?.orbit(0, Math.PI / 16) },
                  { label: 'Zoom in', action: () => renderer?.zoomBy(0.85) },
                  { label: 'Zoom out', action: () => renderer?.zoomBy(1.18) },
                ].map((control) => (
                  <Button
                    key={control.label}
                    size="small"
                    onClick={control.action}
                    sx={{
                      minWidth: 0,
                      px: 1,
                      borderRadius: 0,
                      fontSize: '0.6875rem',
                      color: chrome.text,
                      border: `1px solid ${chrome.border}`,
                      backgroundColor: alpha(chrome.surface, 0.85),
                      '&:hover': { borderColor: chrome.accent, color: chrome.accent },
                    }}
                  >
                    {control.label}
                  </Button>
                ))}
              </Box>
            ) : null}
          </Box>

          <SliceScrubber
            chrome={chrome}
            enabled={sliceOn}
            index={sliceIndex}
            count={sliceCount}
            stride={sliceStride}
            sourceCount={sliceSource}
            hidden={sliceHidden}
            opacity={sliceOpacity}
            range={sliceRange}
            onEnabledChange={setSliceOn}
            onIndexChange={(index) => setSliceFractionValue(sliceFraction(index, Math.max(1, sliceCount)))}
            onHiddenChange={setSliceHidden}
            onOpacityChange={setSliceOpacity}
            onRangeChange={setSliceRange}
            disabled={!asset}
          />
        </Box>

        <Box
          sx={{
            width: { xs: '100%', lg: 348 },
            flexShrink: 0,
            border: `1px solid ${chrome.border}`,
            borderLeftWidth: { lg: 0 },
            borderTopWidth: { xs: 0, lg: 1 },
            backgroundColor: chrome.surface,
            color: chrome.text,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 1,
            p: 1,
            boxSizing: 'border-box',
            minWidth: 0,
          }}
        >
          <IntensityWindowPanel
            histogram={histogram}
            dataDomain={dataDomain}
            suggested={asset?.meta.window ?? dataDomain}
            autoWindow={auto?.window ?? dataDomain}
            autoReason={auto?.reason ?? 'no histogram in this asset'}
            voxelFraction={voxelFraction}
            air={air?.value ?? null}
            intensityWindow={intensityWindow}
            onWindowChange={setIntensityWindow}
            chrome={chrome}
            disabled={!asset}
          />

          {showSideBar ? <VolumeLoadingBar account={account} chrome={chrome} /> : null}

          <Box sx={{ px: 0.25 }}>
            <Typography variant="overline" sx={{ fontWeight: 700, letterSpacing: '0.06em' }}>
              Rendering
            </Typography>
            <Box sx={{ display: 'grid', gap: 0.5, '& .MuiSlider-root': { color: chrome.accent } }}>
              <Typography variant="caption" sx={{ color: alpha(chrome.text, 0.6) }}>
                Density
              </Typography>
              <Slider
                aria-label="Volume density"
                size="small"
                min={0.05}
                max={3}
                step={0.05}
                value={density}
                onChange={(_e, value) => setDensity(value as number)}
                valueLabelDisplay="auto"
                valueLabelFormat={(value) => `${Number(value).toFixed(2)}x`}
                disabled={!asset}
              />
              <Typography variant="caption" sx={{ color: alpha(chrome.text, 0.6) }}>
                Brightness
              </Typography>
              <Slider
                aria-label="Brightness"
                size="small"
                min={0.1}
                max={3}
                step={0.05}
                value={gain}
                onChange={(_e, value) => setGain(value as number)}
                valueLabelDisplay="auto"
                valueLabelFormat={(value) => `${Number(value).toFixed(2)}x`}
                disabled={!asset}
              />
              <Typography variant="caption" sx={{ color: alpha(chrome.text, 0.6) }}>
                Slice spacing
              </Typography>
              <Slider
                aria-label="Slice spacing"
                size="small"
                min={0.25}
                max={4}
                step={0.05}
                value={voxelZ}
                onChange={(_e, value) => setVoxelZ(value as number)}
                valueLabelDisplay="auto"
                valueLabelFormat={(value) => `${Number(value).toFixed(2)} x slice`}
                disabled={!asset}
              />
              <Typography variant="caption" sx={{ color: alpha(chrome.text, 0.6) }}>
                Slice spacing stretches the stack along z. The asset does not carry voxel sizes, so this is yours to
                set; 1 means one slice is as thick as one detector pixel.
              </Typography>
            </Box>
          </Box>

          <Box
            component="dl"
            sx={{
              m: 0,
              fontSize: '0.75rem',
              display: 'grid',
              gridTemplateColumns: 'auto minmax(0, 1fr)',
              gap: '2px 8px',
            }}
          >
            {(
              [
                ['Run', runLabel ?? 'unknown'],
                ['Slices', asset ? `${asset.meta.sourceSlices ?? asset.meta.sourceShape[0]}` : '—'],
                [
                  'Preview',
                  asset ? `${asset.volume.shape.join(' x ')} from ${asset.meta.sourceShape.join(' x ')}` : '—',
                ],
                ['Stride', asset ? asset.meta.downsample.join(', ') : '—'],
                [
                  'Recon',
                  asset ? [asset.meta.algorithm, asset.meta.filterName].filter(Boolean).join(' / ') || '—' : '—',
                ],
                // Named separately from the run because they can disagree, and the disagreement is the whole
                // story: a Flat_After job re-reconstructs the tomographic series beside it with the new flat.
                ['Projections', asset?.meta.projectionsSource ? shortenSource(asset.meta.projectionsSource) : '—'],
                ['Window', `${formatDomainValue(intensityWindow[0])} to ${formatDomainValue(intensityWindow[1])}`],
                [
                  'Voxels on GPU',
                  stats ? `${(stats.voxels / 1e6).toFixed(1)} M, ${stats.textureBytes.toLocaleString()} B` : '—',
                ],
                ['Texture', stats ? stats.textureFormat : '—'],
                ['Upload', stats?.uploadMs !== null && stats ? `${stats.uploadMs.toFixed(0)} ms` : '—'],
                ['First frame', stats?.firstDrawMs !== null && stats ? `${stats.firstDrawMs.toFixed(0)} ms` : '—'],
                [
                  'Frame',
                  stats ? `${stats.resolutionScale.toFixed(1)}\u00d7 at ${stats.drawMs.toFixed(0)} ms` : '\u2014',
                ],
              ] as [string, string][]
            ).map(([term, value]) => (
              <React.Fragment key={term}>
                <Box component="dt" sx={{ color: alpha(chrome.text, 0.65) }}>
                  {term}
                </Box>
                <Box component="dd" sx={{ m: 0, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
                  {value}
                </Box>
              </React.Fragment>
            ))}
          </Box>

          {asset?.meta.voxelSizeUnits && asset.meta.voxelSizeUnits !== 'unknown' ? (
            <Typography variant="caption" sx={{ color: alpha(chrome.text, 0.6) }}>
              Voxel units: {asset.meta.voxelSizeUnits}
            </Typography>
          ) : null}
        </Box>
      </Box>
    </Box>
  );
};

export default ImatVolumePanel;
