/**
 * GLSL for the ray-marched volume.
 *
 * The data is uploaded as it is stored in the asset - 16-bit unsigned integers in an `R16UI` texture - and the
 * intensity window is applied here, per sample. That is the whole reason for the 16-bit upload: moving the
 * window then costs a few uniform writes and a redraw, instead of a pass over 16 million voxels in
 * JavaScript, which measured 70-260 ms per slider move on the LOD1 preview. An 8-bit upload would be cheaper
 * still and useless: the window a reviewer works in is about 1000 stored units wide, which is four of 256
 * grey levels.
 *
 * `R16UI`, and interpolation by hand, because WebGL2 has no `R16`. The fixed-point 16-bit formats are only
 * reachable through `EXT_texture_norm16` - Chrome and Edge have it, Safari 16 mostly, Firefox only from 159,
 * and software WebGL does not offer it at all - so an `R16` request is not a fallback question but a
 * guaranteed failure: `gl.R16` is `undefined`, and the upload is refused identically in every browser. The
 * integer format is universal and exact, and cannot be filtered by hardware, so `storedAt` trilinears eight
 * texels itself. `R16F` was rejected rather than chosen: its 10-bit mantissa quantises a ~1000-unit FBP
 * window to about 32 stored units, which is banding on exactly the medium-contrast images the intensity
 * window exists to examine. `uSmooth` is the cheap setting - one fetch instead of eight - for hardware that
 * cannot afford the interpolation.
 *
 * The geometry is authored so the volume box is axis-aligned and centred on the origin. The ray/box
 * intersection is therefore analytic in world space and needs no inverse model matrix, and rotation is done
 * by orbiting the camera rather than by rotating the data, so voxel axes keep their meaning.
 *
 * The cut plane is marched here too, rather than being a textured quad in front of the volume. It has to be:
 * the volume is a single draw of one box whose depth is decided per sample inside this loop, so a separate
 * mesh could not occlude material behind it or be occluded by material in front of it - it would be a card
 * stuck on the picture, wrong from every angle but the one facing it. Crossing the plane inside the march and
 * compositing in ray order gets all three cases right for one extra fetch per pixel: material in front of the
 * plane hides it, an opaque plane hides the volume behind it, and a translucent one lets that volume show
 * through by exactly the amount it should.
 */

/** Loop bounds must be compile-time constants in GLSL ES, so quality is a capped loop with an early break. */
export const MAX_RAY_STEPS = 512;

export const VOLUME_VERTEX_SHADER = /* glsl */ `
in vec3 position;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vWorldPosition;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPosition = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const VOLUME_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp usampler3D;

in vec3 vWorldPosition;
out vec4 fragColor;

uniform usampler3D uVolume;
/** 1 interpolates between voxels; 0 takes the nearest one, at an eighth of the fetching. */
uniform int uSmooth;
uniform vec3 uBoxCenter;
uniform vec3 uBoxSize;
uniform vec3 uCameraPos;
/** Visible sub-box in texture coordinates, for the per-axis crop sliders. */
uniform vec3 uClipMin;
uniform vec3 uClipMax;
/** One texel in texture coordinates, for the gradient estimate. */
uniform vec3 uTexel;
uniform float uSteps;
uniform float uWindowLow;
uniform float uWindowHigh;
uniform float uDensity;
uniform float uGradient;
uniform float uGain;
uniform float uInvert;
uniform int uColormap;
/** The cut plane: whether it is drawn, where it is in texture coordinates, and how opaque it is. */
uniform int uSliceEnabled;
uniform float uSliceZ;
uniform float uSliceOpacity;
/**
 * The value range the plane is stretched across, which is its own rather than the volume's: the intensity
 * window is what the volume is being examined through, and someone looking at a slice wants to be able to see
 * all of it without throwing away the volume's window to get there.
 */
uniform float uSliceWindowLow;
uniform float uSliceWindowHigh;

vec3 viridis(float t) {
  const vec3 c0 = vec3(0.2777273272234177, 0.005407344544966578, 0.3340998053353061);
  const vec3 c1 = vec3(0.1050930431085774, 1.404613529898575, 1.384590162594685);
  const vec3 c2 = vec3(-0.3308618287255563, 0.214847559468213, 0.09509516302823659);
  const vec3 c3 = vec3(-4.634230498983486, -5.799100973351585, -19.33244095627987);
  const vec3 c4 = vec3(6.228269936347081, 14.17993336680509, 56.69055260068105);
  const vec3 c5 = vec3(4.776384997670288, -13.74514537774601, -65.35303263337234);
  const vec3 c6 = vec3(-5.435455855934631, 4.645852612178535, 26.3124352495832);
  return c0 + t * (c1 + t * (c2 + t * (c3 + t * (c4 + t * (c5 + t * c6)))));
}

vec3 colormap(float t) {
  if (uColormap == 0) return vec3(t);
  if (uColormap == 1) return viridis(clamp(t, 0.0, 1.0));
  return mix(vec3(0.02, 0.05, 0.12), vec3(1.0, 0.55, 0.15), t);
}

vec2 intersectBox(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax) {
  vec3 inv = 1.0 / rd;
  vec3 t0 = (bMin - ro) * inv;
  vec3 t1 = (bMax - ro) * inv;
  vec3 tmin3 = min(t0, t1);
  vec3 tmax3 = max(t0, t1);
  float tNear = max(max(tmin3.x, tmin3.y), tmin3.z);
  float tFar = min(min(tmax3.x, tmax3.y), tmax3.z);
  return vec2(tNear, tFar);
}

float storedAt(vec3 uvw) {
  ivec3 size = textureSize(uVolume, 0);
  if (uSmooth == 0) {
    ivec3 voxel = ivec3(clamp(uvw * vec3(size), vec3(0.0), vec3(size - 1)));
    return float(texelFetch(uVolume, voxel, 0).r);
  }

  // Trilinear by hand, because an integer texture cannot be filtered by hardware. Texel centres sit at
  // half-integer coordinates, which is the same convention texture() uses, so the two settings differ in
  // cost and not in where they think the sample points are - a viewer that changed geometry when you changed
  // quality would look like a bug in the data.
  vec3 scaled = clamp(uvw * vec3(size) - 0.5, vec3(0.0), vec3(size - 1));
  vec3 base = floor(scaled);
  vec3 fraction = scaled - base;
  ivec3 low = ivec3(base);

  float x00 = mix(float(texelFetch(uVolume, low, 0).r), float(texelFetch(uVolume, low + ivec3(1, 0, 0), 0).r), fraction.x);
  float x10 = mix(float(texelFetch(uVolume, low + ivec3(0, 1, 0), 0).r), float(texelFetch(uVolume, low + ivec3(1, 1, 0), 0).r), fraction.x);
  float x01 = mix(float(texelFetch(uVolume, low + ivec3(0, 0, 1), 0).r), float(texelFetch(uVolume, low + ivec3(1, 0, 1), 0).r), fraction.x);
  float x11 = mix(float(texelFetch(uVolume, low + ivec3(0, 1, 1), 0).r), float(texelFetch(uVolume, low + ivec3(1, 1, 1), 0).r), fraction.x);

  return mix(mix(x00, x10, fraction.y), mix(x01, x11, fraction.y), fraction.z);
}

/**
 * The cut plane's colour: that slice, shaded with the volume's colour map and its own value range.
 *
 * Colour, invert and the colour map are shared with the volume so the two views cannot disagree about what a
 * given value looks like. Only the range is its own, and that separation is the feature: the slice can be
 * stretched across the whole run while the volume stays windowed to the phase contrast someone is chasing.
 *
 * Inside its range the plane is fully opaque and only its colour carries information, which is deliberate: a
 * 2D slice whose alpha followed the value would make a dim part of the sample indistinguishable from a hole in
 * it, and telling those apart is the reason anyone opens a slice. Values below the range are still left
 * unpainted, so a windowed slice keeps showing the volume behind its air.
 */
vec4 sliceColour(vec3 worldHit) {
  vec3 uvw = (worldHit - uBoxCenter) / uBoxSize + 0.5;
  if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) return vec4(0.0);

  float stored = storedAt(vec3(uvw.xy, uSliceZ));
  if (stored < uSliceWindowLow) return vec4(0.0);

  float span = max(uSliceWindowHigh - uSliceWindowLow, 1.0);
  float w = clamp((stored - uSliceWindowLow) / span, 0.0, 1.0);
  float shaded = mix(w, 1.0 - w, uInvert);
  return vec4(colormap(shaded) * uSliceOpacity, uSliceOpacity);
}

void main() {
  vec3 ro = uCameraPos;
  vec3 rd = normalize(vWorldPosition - uCameraPos);

  // Texture coordinates map to world through (uvw - 0.5) * uBoxSize, which is how the crop box is derived.
  vec3 bMin = uBoxCenter + (uClipMin - 0.5) * uBoxSize;
  vec3 bMax = uBoxCenter + (uClipMax - 0.5) * uBoxSize;

  vec2 hit = intersectBox(ro, rd, bMin, bMax);
  float tNear = max(hit.x, 0.0);
  float tFar = max(hit.y, 0.0);
  if (tFar <= tNear) discard;

  float steps = clamp(uSteps, 8.0, ${MAX_RAY_STEPS}.0);
  float dt = (tFar - tNear) / steps;
  float span = max(uWindowHigh - uWindowLow, 1.0);

  // Where this ray crosses the cut plane. A ray parallel to it has no crossing, and a plane outside the
  // segment being marched is not in the picture. The comparisons are deliberately tolerant at both ends: the
  // default view clips the volume at the plane, so the crossing lands exactly on tNear, and that is the one
  // case that must always draw - it is the cross-section itself.
  bool hasPlane = uSliceEnabled != 0;
  float tPlane = 0.0;
  if (hasPlane) {
    float planeZ = uBoxCenter.z + (uSliceZ - 0.5) * uBoxSize.z;
    if (abs(rd.z) < 1e-5) {
      hasPlane = false;
    } else {
      tPlane = (planeZ - ro.z) / rd.z;
      if (tPlane < tNear - 1e-4 || tPlane > tFar + 1e-4) hasPlane = false;
      else tPlane = clamp(tPlane, tNear, tFar);
    }
  }

  // Two accumulators, because compositing has to happen in ray order: whatever is nearer the camera goes in
  // accFront, whatever is beyond the plane goes in accBack, and the plane is put between them at the end.
  // Doing it in one accumulator with the second half scaled down would double-count the plane's interaction
  // with dense material and read as a faint halo where the two meet.
  vec4 accFront = vec4(0.0);
  vec4 accBack = vec4(0.0);
  vec4 planeColour = vec4(0.0);
  bool pastPlane = !hasPlane;

  for (float i = 0.0; i < ${MAX_RAY_STEPS}.0; i += 1.0) {
    if (i >= steps) break;

    float t = tNear + (i + 0.5) * dt;
    if (hasPlane && !pastPlane && t > tPlane) {
      pastPlane = true;
      planeColour = sliceColour(ro + rd * tPlane);
      // Nothing at all shows through a fully opaque plane, so the march stops where the picture does. This is
      // why the cross-section view is cheaper than the volume rather than dearer: 256 samples become one.
      if (planeColour.a > 0.999) break;
    }

    vec3 uvw = (ro + rd * t - uBoxCenter) / uBoxSize + 0.5;
    if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) continue;

    float stored = storedAt(uvw);
    // Below the window a voxel contributes nothing at all, so skip the rest of the shading for this sample.
    if (stored < uWindowLow) continue;

    float w = clamp((stored - uWindowLow) / span, 0.0, 1.0);
    // Inverting the window is what turns dense-is-dark (the neutron convention) into dense-is-bright.
    float shaded = mix(w, 1.0 - w, uInvert);
    float a = shaded * shaded * uDensity;

    if (a > 0.002) {
      // Three forward differences: enough to make edges and boundaries legible without a full gradient.
      vec3 g = vec3(
        storedAt(uvw + vec3(uTexel.x, 0.0, 0.0)) - stored,
        storedAt(uvw + vec3(0.0, uTexel.y, 0.0)) - stored,
        storedAt(uvw + vec3(0.0, 0.0, uTexel.z)) - stored
      );
      a += uGradient * length(g) / span;
      a = clamp(a, 0.0, 1.0) * uGain;

      vec3 col = colormap(shaded);
      vec4 target = pastPlane ? accBack : accFront;
      target.rgb += (1.0 - target.a) * a * col;
      target.a += (1.0 - target.a) * a;
      if (pastPlane) accBack = target;
      else accFront = target;

      // Fully opaque material ends the march only when there is nothing further to composite: a plane still
      // to come has to be drawn, however little of the volume is left visible in front of it.
      if (target.a > 0.985 && (!hasPlane || pastPlane)) break;
    }
  }

  vec4 acc = accFront;
  if (hasPlane) {
    acc.rgb += (1.0 - acc.a) * planeColour.rgb;
    acc.a += (1.0 - acc.a) * planeColour.a;
    // Whatever lies beyond the plane is seen through it, which is the whole point of the opacity control.
    accBack *= 1.0 - planeColour.a;
  }
  acc.rgb += (1.0 - acc.a) * accBack.rgb;
  acc.a += (1.0 - acc.a) * accBack.a;

  if (acc.a < 0.004) discard;
  // Pre-multiplied, because the material blends with premultipliedAlpha.
  fragColor = vec4(acc.rgb, acc.a);
}
`;
