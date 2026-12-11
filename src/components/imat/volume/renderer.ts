/**
 * The 3D view: a ray-marched volume of the reconstruction.
 *
 * Two decisions shape everything below, and both are expensive to undo:
 *
 *   - the texture holds the asset's 16-bit values and the window lives in the shader, so moving the window
 *     costs a uniform write and a redraw instead of a JavaScript pass over every voxel;
 *   - frames are drawn on demand, not in a permanent requestAnimationFrame loop, because this canvas shares
 *     a tab with the stack viewer and a hot loop there would burn a core while nobody is looking.
 *
 * There is one representation here, not two: no isosurface. Reduction stopped baking one (see `reduce.py`),
 * and assets already on the mount still carry the group with nothing drawing it. The volume and the wireframe
 * box around it are the whole picture.
 *
 * Coordinate frame: three.js `x` is the volume's fastest axis (x), `y` is `y`, `z` is `z` (the slice axis).
 * A `Data3DTexture` fills width-fastest from a flat array, which is exactly the C order the asset stores, so
 * the upload is a straight copy.
 */

import * as THREE from 'three';
// The `examples/jsm` path, not `three/addons`, because this project's `moduleResolution: node` ignores
// package export maps and so cannot see the `addons` alias when it looks for type declarations.
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import { clampSliceIndex, clipForSlice, sliceTextureZ } from './slicePlane';
import { VOLUME_FRAGMENT_SHADER, VOLUME_VERTEX_SHADER } from './volumeShaders';

import type { SliceSide } from './slicePlane';
import type { LevelName, VolumeLevel } from './types';
import type { Domain } from '@h5web/shared/vis-models';

/** The cut plane, as the panel states it and the shader receives it. */
export type SlicePlaneSettings = {
  /** Plane within the level on screen, 0-based. */
  index: number;
  /** Planes in that level, which changes with the resolution - hence the caller keeping a fraction instead. */
  count: number;
  /** Which side of the plane is thrown away. */
  hidden: SliceSide;
  /** 1 hides the volume behind it completely; less lets it through by that much. */
  opacity: number;
  /**
   * Value range the plane is stretched across, in stored 16-bit units, and deliberately its own: leaving it
   * equal to the volume's window is what "windowed" means, and widening it to the run's full range is what
   * letting someone see a whole slice without re-windowing the volume means.
   */
  window: Domain;
};

export type VolumeRenderSettings = {
  /** Extinction scale for the ray march. */
  density: number;
  /** How much the local intensity gradient contributes to opacity, i.e. how much edges stand out. */
  gradient: number;
  /** 0 grayscale, 1 viridis, 2 hot metal - the same order as the shader's `uColormap`. */
  colormap: number;
  /** Multiplied onto final alpha; the control people reach for when the volume looks washed out. */
  gain: number;
  /** Ray samples per pixel. */
  steps: number;
  /**
   * Interpolate between voxels in the shader. The volume texture is an integer format, so nothing filters it
   * for free: smooth costs eight texel fetches per sample, and this is the knob that trades that for a
   * blockier picture when the hardware needs the relief.
   */
  smooth: boolean;
};

export const DEFAULT_RENDER_SETTINGS: VolumeRenderSettings = {
  density: 0.9,
  gradient: 0.35,
  colormap: 1,
  gain: 1,
  steps: 256,
  smooth: true,
};

/**
 * Adaptive resolution bounds and the frame times that move between them.
 *
 * A 256-step ray march of sixteen million voxels costs hundreds of milliseconds a frame on software WebGL and
 * a few on a real GPU, and the difference between those is the difference between a viewer that responds to
 * the window slider and one that appears to freeze. So the canvas measures its own draws and rasterises at a
 * fraction of its CSS size while frames are expensive, climbing back the moment they are not. The threshold
 * is a interaction budget, not a target: 120 ms is the point at which a drag stops feeling continuous.
 *
 * Frame times are measured to the next animation frame, which is the first moment the browser could show the
 * next one — see `draw()`. That makes the threshold mean the same thing on a discrete GPU and on software
 * rasterisation, which is the point: the same viewer should feel the same on both.
 */
const MIN_RESOLUTION_SCALE = 0.4;
const SLOW_FRAME_MS = 120;
const QUICK_FRAME_MS = 45;

/**
 * The scale to draw at next, given how long the last few frames took.
 *
 * Separate from the renderer because the whole point is the shape of this function, and a WebGL context is a
 * poor way to test it: falls away in one fifth steps to a floor, climbs back in tenths to one, and does
 * nothing at all in the band in between so it cannot oscillate.
 */
export function nextResolutionScale(medianMs: number, current: number): number {
  if (medianMs > SLOW_FRAME_MS) return Math.max(MIN_RESOLUTION_SCALE, Number((current - 0.2).toFixed(2)));
  if (medianMs < QUICK_FRAME_MS) return Math.min(1, Number((current + 0.1).toFixed(2)));
  return current;
}

export type VolumeFrameStats = {
  /** Milliseconds to upload the active level's texture, measured around `initTexture`. */
  uploadMs: number | null;
  /** Milliseconds of the first draw after that upload, which is where shader compilation lands. */
  firstDrawMs: number | null;
  /** Milliseconds of a steady-state draw. */
  drawMs: number;
  /**
   * Fraction of the canvas's CSS size being rasterised, `MIN_RESOLUTION_SCALE` to 1. Less than one means the
   * picture is deliberately soft because frames were expensive; it climbs back on its own.
   */
  resolutionScale: number;
  /** Voxels in the texture that is actually bound. */
  voxels: number;
  /** Bytes of voxel data held by the GPU. */
  textureBytes: number;
  /** How the values reach the GPU and how they are sampled, spelled out because both are surprising. */
  textureFormat: string;
};

type LevelTexture = {
  texture: THREE.Data3DTexture;
  shape: [number, number, number];
  uploadMs: number;
  /** Voxel bytes held on the GPU by this level. */
  bytes: number;
};

const STORED_MAX = 65535;

function fail(message: string): never {
  throw new Error(message);
}

export class VolumeRenderer {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly group = new THREE.Group();
  private readonly volumeMaterial: THREE.RawShaderMaterial;
  private readonly volumeMesh: THREE.Mesh;
  private readonly boxLines: THREE.LineSegments;
  private boxGeometry = new THREE.BufferGeometry();

  private readonly textures = new Map<LevelName, LevelTexture>();
  private activeLevel: LevelName | null = null;

  private settings: VolumeRenderSettings = { ...DEFAULT_RENDER_SETTINGS };
  private shape: [number, number, number] = [1, 1, 1];
  /** Per-axis crop, in texture coordinates, as the caller asked for it before the cut plane narrowed it. */
  private clipBounds: { min: [number, number, number]; max: [number, number, number] } = {
    min: [0, 0, 0],
    max: [1, 1, 1],
  };
  private slice: SlicePlaneSettings | null = null;
  /**
   * Height of a voxel along z relative to x/y. IMAT reconstructions are isotropic in the detector plane and
   * the slice spacing is not written into the asset, so this is a user setting, not metadata we do not have.
   */
  private voxelZRatio = 1;

  private frameRequested = false;
  private firstFrameReported = false;
  private pendingUploadMs: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private disposed = false;

  onFirstFrame: ((stats: VolumeFrameStats) => void) | null = null;
  /** Fired when the adaptive resolution changes, so the panel can say what it is drawing at. */
  onStats: ((stats: VolumeFrameStats) => void) | null = null;
  private lastDrawMs = 0;
  private resolutionScale = 1;
  private frameTimes: number[] = [];
  private tuningTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x10151c, 1);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
    // Looking down the slice axis with a slight tilt: you see a familiar slice, and it is obviously 3D as soon
    // as you move. Rotating the data instead of the camera would make the axes mean nothing.
    this.camera.position.set(0.9, 0.9, 1.6);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener('change', () => this.invalidate());

    this.scene.add(this.group);

    this.volumeMaterial = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VOLUME_VERTEX_SHADER,
      fragmentShader: VOLUME_FRAGMENT_SHADER,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: {
        uVolume: { value: null },
        uBoxCenter: { value: new THREE.Vector3() },
        uBoxSize: { value: new THREE.Vector3(1, 1, 1) },
        uCameraPos: { value: new THREE.Vector3() },
        uClipMin: { value: new THREE.Vector3(0, 0, 0) },
        uClipMax: { value: new THREE.Vector3(1, 1, 1) },
        uTexel: { value: new THREE.Vector3(1, 1, 1) },
        uSteps: { value: DEFAULT_RENDER_SETTINGS.steps },
        uSmooth: { value: 1 },
        uWindowLow: { value: 0 },
        uWindowHigh: { value: STORED_MAX },
        uDensity: { value: DEFAULT_RENDER_SETTINGS.density },
        uGradient: { value: DEFAULT_RENDER_SETTINGS.gradient },
        uGain: { value: 1 },
        uInvert: { value: 0 },
        uColormap: { value: DEFAULT_RENDER_SETTINGS.colormap },
        uSliceEnabled: { value: 0 },
        uSliceZ: { value: 0.5 },
        uSliceOpacity: { value: 1 },
        uSliceWindowLow: { value: 0 },
        uSliceWindowHigh: { value: STORED_MAX },
      },
    });
    this.volumeMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.volumeMaterial);
    this.volumeMesh.renderOrder = 2;
    this.group.add(this.volumeMesh);

    this.boxLines = new THREE.LineSegments(
      this.boxGeometry,
      new THREE.LineBasicMaterial({ color: 0x3fd0c9, transparent: true, opacity: 0.5 })
    );
    this.group.add(this.boxLines);

    this.resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.resize()) : null;
    this.resizeObserver?.observe(container);
    this.resize();
  }

  /** Ask for one frame. Everything downstream is driven from here, so nothing renders continuously. */
  invalidate(): void {
    if (this.disposed || this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame(() => this.draw());
  }

  private resize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    // The drawing buffer, not the element: the canvas keeps its CSS size, so a lowered scale softens the
    // picture rather than shrinking it, and the pointer and the camera never notice.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * this.resolutionScale);
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  private draw(): void {
    this.frameRequested = false;
    if (this.disposed) return;

    this.controls.update();
    this.volumeMaterial.uniforms.uCameraPos.value.copy(this.camera.position);

    const started = performance.now();
    this.renderer.render(this.scene, this.camera);
    const cpuMs = performance.now() - started;

    if (!this.firstFrameReported && this.activeLevel) {
      this.firstFrameReported = true;
      this.onFirstFrame?.({
        ...this.stats(),
        uploadMs: this.pendingUploadMs,
        firstDrawMs: cpuMs,
      });
    }
    this.lastDrawMs = cpuMs;

    // What the user waits for is the whole frame, not the part this thread blocks on. `render()` returns in a
    // couple of milliseconds whatever the device then spends, and `gl.finish()` does not help: Chromium runs
    // WebGL through a command buffer in another process, so it reports the queue as complete while the raster
    // is still going. Measured 1 ms per frame on a viewer that was visibly taking half a second to answer.
    // The next animation frame, on the other hand, cannot arrive until the compositor has taken this one, so
    // its delay is the cost that the adaptive resolution is actually about.
    requestAnimationFrame(() => {
      const frameMs = performance.now() - started;
      this.lastDrawMs = frameMs;
      this.tuneResolution(frameMs);
    });
  }

  /**
   * Shrink the drawing buffer while frames are expensive, and grow it back once they are cheap again.
   *
   * Median of the last few draws rather than the last one, because the first frame after a level swap or a
   * shader rebuild is not representative of anything. Falling back is immediate - that is the case the user
   * feels; climbing back waits for a pause of half a second so the picture does not wobble mid-drag, and each
   * step asks for one more frame, which is how it keeps climbing once nothing else is happening.
   */
  private tuneResolution(drawMs: number): void {
    if (this.disposed) return;
    this.frameTimes.push(drawMs);
    if (this.frameTimes.length > 5) this.frameTimes.shift();
    if (this.frameTimes.length < 3) return;

    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const down = nextResolutionScale(median, this.resolutionScale);
    if (median > SLOW_FRAME_MS && down !== this.resolutionScale) {
      this.setResolutionScale(down);
      this.frameTimes.length = 0;
      return;
    }
    if (median < QUICK_FRAME_MS && this.resolutionScale < 1) {
      if (this.tuningTimer !== null) return;
      this.tuningTimer = setTimeout(() => {
        this.tuningTimer = null;
        if (this.disposed || this.resolutionScale >= 1) return;
        this.setResolutionScale(nextResolutionScale(QUICK_FRAME_MS - 1, this.resolutionScale));
        this.frameTimes.length = 0;
      }, 500);
    }
  }

  private setResolutionScale(scale: number): void {
    if (Math.abs(scale - this.resolutionScale) < 0.001) return;
    this.resolutionScale = scale;
    this.resize();
    this.onStats?.(this.stats());
  }

  stats(): VolumeFrameStats {
    const level = this.activeLevel ? this.textures.get(this.activeLevel) : undefined;
    const [nz, ny, nx] = level?.shape ?? [0, 0, 0];
    return {
      uploadMs: null,
      firstDrawMs: null,
      drawMs: this.lastDrawMs,
      resolutionScale: this.resolutionScale,
      voxels: nz * ny * nx,
      textureBytes: level?.bytes ?? 0,
      textureFormat: `R16UI uint16, ${this.settings.smooth ? 'interpolated in the shader' : 'nearest texel'}`,
    };
  }

  /**
   * Upload a level into a 3D texture and keep it, so switching between the preview and the full level is a
   * pointer swap rather than another 33 MB upload.
   */
  setLevel(name: LevelName, level: VolumeLevel): void {
    const [nz, ny, nx] = level.shape;
    if (!nz || !ny || !nx) fail(`empty ${name} level`);
    if (level.data.length !== nz * ny * nx) {
      fail(`${name} level holds ${level.data.length} voxels but claims shape ${[nz, ny, nx].join('x')}`);
    }

    const existing = this.textures.get(name);
    if (existing) {
      existing.texture.dispose();
      this.textures.delete(name);
    }

    const texture = new THREE.Data3DTexture(level.data, nx, ny, nz);
    // Exact 16-bit values on every WebGL2 implementation. WebGL2 has no `R16` constant - the fixed-point
    // 16-bit formats live behind EXT_texture_norm16 - so asking for one is not a portability trade-off but a
    // guaranteed failure: `gl.R16` is undefined, three hands `undefined` to texImage3D, and the upload is
    // refused in every browser. The integer format is universal, and it cannot be hardware filtered, which
    // is what the shader's interpolation is paying for. See the header of volumeShaders.ts.
    texture.format = THREE.RedIntegerFormat;
    texture.type = THREE.UnsignedShortType;
    texture.internalFormat = 'R16UI' as THREE.PixelFormatGPU;
    // LINEAR on an integer texture is not a request for interpolation; it is a texture-completeness failure
    // that shows up much later as nothing being drawn. The filtering is done in the shader.
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.unpackAlignment = 1;
    // The default for a three.js texture, and WebGL refuses to upload a 3D texture with it set: three passes
    // `texture.flipY` to UNPACK_FLIP_Y_WEBGL whatever the target is, and flipping only exists for 2D reads.
    // The symptom is a GL 1282 on the upload and a black canvas, blamed on the driver.
    texture.flipY = false;
    texture.needsUpdate = true;

    const started = performance.now();
    const gl = this.renderer.getContext();
    // Drain first. GL errors are queued, not thrown, so without this a failure from something completely
    // unrelated - a program link, a later mesh upload - would be blamed on the texture, which is a confusing
    // thing to tell someone looking at a perfectly good volume.
    while (gl.getError() !== 0) {
      /* three.js does not check every call; anything already in the queue is not ours to report here */
    }
    this.renderer.initTexture(texture);
    const uploadMs = performance.now() - started;

    const glError = gl.getError();
    this.textures.set(name, { texture, shape: [nz, ny, nx], uploadMs, bytes: level.data.byteLength });
    if (glError !== 0) {
      texture.dispose();
      this.textures.delete(name);
      fail(
        `the graphics driver refused the volume texture (R16UI / RED_INTEGER / UNSIGNED_SHORT, GL error ${glError})`
      );
    }

    this.pendingUploadMs = uploadMs;
    this.firstFrameReported = false;
    if (name === 'preview' || this.activeLevel === null) this.setActiveLevel(name);
    else this.invalidate();
  }

  /** Drop every uploaded level, for example when a different run's asset is loaded. */
  clearLevels(): void {
    this.textures.forEach((level) => level.texture.dispose());
    this.textures.clear();
    this.activeLevel = null;
    this.volumeMaterial.uniforms.uVolume.value = null;
  }

  hasLevel(name: LevelName): boolean {
    return this.textures.has(name);
  }

  /** Which level is bound. The preview goes up first so something appears within a second. */
  setActiveLevel(name: LevelName): void {
    const level = this.textures.get(name);
    if (!level) return;

    this.activeLevel = name;
    this.shape = level.shape;
    this.volumeMaterial.uniforms.uVolume.value = level.texture;
    this.volumeMaterial.uniforms.uTexel.value.set(1 / level.shape[2], 1 / level.shape[1], 1 / level.shape[0]);
    this.applyGeometry();
    this.invalidate();
  }

  get activeLevelName(): LevelName | null {
    return this.activeLevel;
  }

  /**
   * Re-derive the box and mesh transforms from the voxel counts.
   *
   * The longest axis becomes one world unit, so the same framing works for every run, and the z axis is
   * stretched by the voxel aspect the user chose.
   */
  private applyGeometry(): void {
    const [nz, ny, nx] = this.shape;
    const normalise = 1 / Math.max(nx, ny, nz);
    const size = new THREE.Vector3(nx * normalise, ny * normalise, nz * this.voxelZRatio * normalise);

    this.volumeMesh.scale.copy(size);
    this.volumeMaterial.uniforms.uBoxSize.value.copy(size);
    this.volumeMaterial.uniforms.uBoxCenter.value.set(0, 0, 0);

    this.boxGeometry.dispose();
    this.boxGeometry = new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z));
    this.boxLines.geometry = this.boxGeometry;

    this.invalidate();
  }

  setVoxelZRatio(ratio: number): void {
    this.voxelZRatio = ratio;
    this.applyGeometry();
  }

  /**
   * Move the intensity window. This writes two uniforms; it deliberately does no work proportional to the
   * number of voxels, which is the entire point of uploading 16-bit data.
   */
  setWindow(domain: Domain, invert: boolean): void {
    const low = Math.min(domain[0], domain[1]);
    const high = Math.max(domain[0], domain[1]);
    this.volumeMaterial.uniforms.uWindowLow.value = low;
    this.volumeMaterial.uniforms.uWindowHigh.value = high;
    this.volumeMaterial.uniforms.uInvert.value = invert ? 1 : 0;
    this.invalidate();
  }

  setRenderSettings(next: Partial<VolumeRenderSettings>): void {
    this.settings = { ...this.settings, ...next };
    const uniforms = this.volumeMaterial.uniforms;
    uniforms.uDensity.value = this.settings.density;
    uniforms.uGradient.value = this.settings.gradient;
    uniforms.uGain.value = this.settings.gain;
    uniforms.uColormap.value = this.settings.colormap;
    uniforms.uSteps.value = this.settings.steps;
    uniforms.uSmooth.value = this.settings.smooth ? 1 : 0;

    this.volumeMesh.visible = true;
    this.boxLines.visible = true;
    this.invalidate();
  }

  getRenderSettings(): VolumeRenderSettings {
    return { ...this.settings };
  }

  /** Crop along one axis, in texture coordinates (0..1 of that axis). */
  setClip(axis: 'x' | 'y' | 'z', min: number, max: number): void {
    const index = { x: 0, y: 1, z: 2 }[axis];
    this.clipBounds.min[index] = min;
    this.clipBounds.max[index] = max;
    this.applyClip();
    this.invalidate();
  }

  resetClip(): void {
    this.clipBounds = { min: [0, 0, 0], max: [1, 1, 1] };
    this.applyClip();
    this.invalidate();
  }

  /**
   * Push the visible sub-box to the shader.
   *
   * Two things narrow it: the per-axis crop, and the cut plane taking one side of the slice axis away. They
   * intersect rather than overwrite, so a crop slider added later cannot leave the plane no longer hiding
   * anything, and a plane cannot silently undo a crop.
   */
  private applyClip(): void {
    const min: [number, number, number] = [...this.clipBounds.min];
    const max: [number, number, number] = [...this.clipBounds.max];

    if (this.slice) {
      const bound = clipForSlice(this.slice.index, this.slice.count, this.slice.hidden);
      if (this.slice.hidden === 'above') max[2] = Math.min(max[2], bound.max);
      else min[2] = Math.max(min[2], bound.min);
    }

    const uniforms = this.volumeMaterial.uniforms;
    uniforms.uClipMin.value.set(min[0], min[1], min[2]);
    uniforms.uClipMax.value.set(max[0], max[1], max[2]);
  }

  /**
   * Cut the volume with a plane through the slice axis and light that plane with the slice it lands on.
   *
   * There is no mesh for it: the plane is crossed and composited inside the ray march, which is the only way
   * it can occlude voxels behind it and be occluded by voxels in front - a quad of its own would be a card
   * stuck on the picture, wrong from every angle but the one facing it. See the header of volumeShaders.ts.
   *
   * `count` is therefore the plane count of the level on screen, and swapping resolution means calling this
   * again rather than moving the plane: the caller holds a fraction so the physical position survives the swap.
   * Null puts the whole volume back.
   */
  setSlicePlane(plane: SlicePlaneSettings | null): void {
    this.slice = plane
      ? {
          index: clampSliceIndex(plane.index, plane.count),
          count: Math.max(1, Math.round(plane.count)),
          hidden: plane.hidden,
          // An opacity of exactly 1 lets the march stop at the plane, so it is not rounded away from here.
          opacity: Math.min(1, Math.max(0, plane.opacity)),
          window: [Math.min(plane.window[0], plane.window[1]), Math.max(plane.window[0], plane.window[1])],
        }
      : null;

    const uniforms = this.volumeMaterial.uniforms;
    uniforms.uSliceEnabled.value = this.slice ? 1 : 0;
    if (this.slice) {
      uniforms.uSliceZ.value = sliceTextureZ(this.slice.index, this.slice.count);
      uniforms.uSliceOpacity.value = this.slice.opacity;
      uniforms.uSliceWindowLow.value = this.slice.window[0];
      uniforms.uSliceWindowHigh.value = this.slice.window[1];
    }
    this.applyClip();
    this.invalidate();
  }

  /** The cut plane in force, or null for the whole volume. */
  get slicePlane(): SlicePlaneSettings | null {
    return this.slice;
  }

  /** Frame the volume: distance from the box diagonal, view down the slice axis with a slight tilt. */
  focus(): void {
    const size = this.volumeMaterial.uniforms.uBoxSize.value as THREE.Vector3;
    const radius = Math.max(size.x, size.y, size.z);
    const distance = radius * 1.35;
    this.camera.position.set(distance * 0.5, distance * 0.5, distance * 0.95);
    this.controls.target.set(0, 0, 0);
    this.camera.near = Math.max(distance / 1000, 0.001);
    this.camera.far = distance * 20;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.invalidate();
  }

  /**
   * Move the camera around the volume by an angle, for keyboard users.
   *
   * OrbitControls is pointer-only, and "I cannot rotate the image without a mouse" is a real access problem
   * rather than a missing nicety, so rotation is exposed here as a plain operation on the camera and the view
   * offers it as buttons.
   */
  orbit(deltaAzimuth: number, deltaPolar: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta += deltaAzimuth;
    spherical.phi = Math.min(Math.PI - 0.01, Math.max(0.01, spherical.phi + deltaPolar));
    offset.setFromSpherical(spherical);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  /** Move the camera closer or further away, by a factor. */
  zoomBy(factor: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target).multiplyScalar(factor);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.tuningTimer !== null) clearTimeout(this.tuningTimer);
    this.tuningTimer = null;
    this.controls.dispose();
    this.textures.forEach((level) => level.texture.dispose());
    this.textures.clear();
    this.boxGeometry.dispose();
    this.volumeMesh.geometry.dispose();
    this.volumeMaterial.dispose();
    (this.boxLines.material as THREE.Material).dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
