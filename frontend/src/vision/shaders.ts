/**
 * ClearPath AI — WebGL2 / GLSL ES 3.00 Atmospheric Dehazing & Display Shaders
 *
 * Implements the 7-Pass GPU Pipeline (Blueprint Section 3):
 *   Pass 0 (Conditional) : Real-time Volumetric Webcam Fog Simulator (fBm + Koschmieder)
 *   Pass 1a / 1b         : Quarter-res Separable Min-Filter Dark Channel + Guided Filter pack
 *   Pass 2a / 2b         : Quarter-res Separable Box Filter #1 -> (mu_g, mu_p, mu_gp, mu_gg)
 *   Pass 3               : Quarter-res Guided Filter Linear Regression -> (a', b', mu_g, p')
 *   Pass 4a / 4b         : Quarter-res Separable Box Filter #2 -> (mean_a, mean_b, mu_g, p')
 *   Pass 5 (Clean Output): Full-res Sky-Tolerant Restoration + Zero-Extra-Pass Detail -> fboDefogged
 *   Pass 6 (Display)     : Split-Screen Wipe + 4 View Modes (Dehaze / Corridor / Heatmap / Night Amber)
 *   Pass 7 + Helpers     : 64x36 Telemetry FBO, 160x90 Hautiere Metrics Pack, Top-Down Snapshot Flip
 *
 * Coordinate Convention (Architect Fix #2):
 *   Video/image uploads use UNPACK_FLIP_Y_WEBGL = true so v_uv.y = 1.0 is top (sky)
 *   and v_uv.y = 0.0 is bottom (near road). Inside every shader:
 *     float y_img = 1.0 - v_uv.y; // 0.0 = top (sky), 1.0 = bottom (near road)
 */

export const VS_FULLSCREEN = `#version 300 es
precision highp float;

out vec2 v_uv;

void main() {
  // Single full-screen triangle covering [-1, 1] x [-1, 1] with zero VBO overhead
  vec2 pos = vec2(
    (gl_VertexID == 1) ? 3.0 : -1.0,
    (gl_VertexID == 2) ? 3.0 : -1.0
  );
  v_uv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

/**
 * Pass 0 (Conditional): Volumetric Webcam Fog Simulator
 * Injects animated 2D fBm drifting fog + vertical Koschmieder optical depth blend
 * before Pass 1 so live indoor webcams demonstrate real 60 FPS dehazing.
 */
export const FS_PASS0_SIM_FOG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_rawTex;
uniform float u_simFogDensity; // 0.0 .. 0.95
uniform float u_time;
uniform float u_isNight;       // 0.0 = winter morning whiteout, 1.0 = night mist

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += amp * valueNoise(p);
    p = rot * p * 2.04 + vec2(11.7, 5.3);
    amp *= 0.5;
  }
  return v;
}

void main() {
  vec3 raw = texture(u_rawTex, v_uv).rgb;
  float density = clamp(u_simFogDensity, 0.0, 0.95);
  if (density <= 0.001) {
    fragColor = vec4(raw, 1.0);
    return;
  }

  float y_img = 1.0 - v_uv.y; // 0.0 = top, 1.0 = bottom

  // Two drifting volumetric cloud layers for convincing live fog motion
  vec2 uv1 = v_uv * vec2(3.2, 2.2) + vec2(u_time * 0.14, u_time * 0.025);
  vec2 uv2 = v_uv * vec2(6.0, 4.0) - vec2(u_time * 0.09, -u_time * 0.04);
  float cloud = 0.65 * fbm(uv1) + 0.35 * fbm(uv2);

  // Perspective-inspired depth profile: thicker toward upper/horizon band,
  // while keeping realistic foreground veil for indoor webcam subjects
  float verticalDepth = mix(1.95, 0.65, smoothstep(0.08, 0.96, y_img));
  float radialWrap = 1.0 + 0.22 * length((v_uv - vec2(0.5, 0.46)) * vec2(1.15, 0.9));
  float opticalDepth = verticalDepth * radialWrap * (0.74 + 0.54 * cloud);

  // Koschmieder exponential transmission (floored at 0.14 so signal stays recoverable)
  float beta = 2.05 * pow(density, 1.15);
  float t_sim = clamp(exp(-beta * opticalDepth), 0.14, 1.0);

  vec3 dayAirlight = mix(vec3(0.83, 0.86, 0.90), vec3(0.90, 0.92, 0.95), cloud);
  vec3 nightAirlight = mix(vec3(0.54, 0.60, 0.68), vec3(0.64, 0.70, 0.78), cloud);
  vec3 A_sim = mix(dayAirlight, nightAirlight, u_isNight);

  vec3 foggy = clamp(raw * t_sim + A_sim * (1.0 - t_sim), 0.0, 1.0);
  fragColor = vec4(foggy, 1.0);
}
`;

/**
 * Pass 1a: Quarter-Res Horizontal Separable Min-Filter Dark Channel (radius = 3)
 * Outputs: r = horizontal min(I/A), g = center guidance luminance g'
 */
export const FS_PASS1A_DARK_H = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_sourceTex;
uniform vec3 u_airlight;
uniform vec2 u_texelSizeQ;

void main() {
  vec3 invA = 1.0 / max(u_airlight, vec3(0.15));
  float minH = 1.0;
  float centerG = 0.0;

  for (int i = -3; i <= 3; i++) {
    vec2 uv = clamp(v_uv + vec2(float(i) * u_texelSizeQ.x, 0.0), vec2(0.0), vec2(1.0));
    vec3 rgb = texture(u_sourceTex, uv).rgb;
    vec3 norm = rgb * invA;
    float cmin = min(norm.r, min(norm.g, norm.b));
    minH = min(minH, cmin);
    if (i == 0) {
      centerG = dot(rgb, vec3(0.299, 0.587, 0.114));
    }
  }

  fragColor = vec4(clamp(minH, 0.0, 1.0), centerG, 0.0, 1.0);
}
`;

/**
 * Pass 1b: Quarter-Res Vertical Separable Min-Filter Dark Channel (radius = 3)
 * Packs Fast Guided Filter inputs into one texture: vec4(g', p', g'*p', g'*g')
 */
export const FS_PASS1B_DARK_V = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_darkHTex;
uniform float u_omega;
uniform vec2 u_texelSizeQ;

void main() {
  float minV = 1.0;
  float g = 0.0;

  for (int j = -3; j <= 3; j++) {
    vec2 uv = clamp(v_uv + vec2(0.0, float(j) * u_texelSizeQ.y), vec2(0.0), vec2(1.0));
    vec2 s = texture(u_darkHTex, uv).rg;
    minV = min(minV, s.r);
    if (j == 0) {
      g = s.g;
    }
  }

  float p = clamp(1.0 - u_omega * minV, 0.05, 1.0);
  fragColor = vec4(g, p, g * p, g * g);
}
`;

/**
 * Shared Separable Box Filter (radius = 6 -> 13 taps) for:
 *   Pass 2a / 2b (u_preserveZW = 0.0): produces vec4(mu_g, mu_p, mu_gp, mu_gg)
 *   Pass 4a / 4b (u_preserveZW = 1.0): smooths (mean_a, mean_b) while preserving (mu_g, p') in .zw
 */
export const FS_BOX_FILTER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform vec2 u_direction;   // (1/qW, 0) for H pass, (0, 1/qH) for V pass
uniform float u_preserveZW; // 0.0 for Pass 2, 1.0 for Pass 4

void main() {
  vec4 acc = vec4(0.0);
  for (int k = -6; k <= 6; k++) {
    vec2 uv = clamp(v_uv + u_direction * float(k), vec2(0.0), vec2(1.0));
    acc += texture(u_inputTex, uv);
  }
  vec4 avg = acc * (1.0 / 13.0);

  if (u_preserveZW > 0.5) {
    vec4 center = texture(u_inputTex, v_uv);
    fragColor = vec4(avg.xy, center.zw);
  } else {
    fragColor = avg;
  }
}
`;

/**
 * Pass 3: Fast Guided Filter Linear Regression (He & Sun 2015, eps = 1e-3)
 * Outputs: vec4(a', b', mu_g, coarse_p) — with RGBA8 packing fallback when float FBO unavailable
 */
export const FS_PASS3_GUIDED_COEFF = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_momentsTex;
uniform sampler2D u_darkTex;
uniform float u_packRGBA8;

void main() {
  vec4 m = texture(u_momentsTex, v_uv);
  float coarse_p = texture(u_darkTex, v_uv).g;

  float mu_g = m.x;
  float mu_p = m.y;
  float cov_gp = m.z - mu_g * mu_p;
  float var_g = max(m.w - mu_g * mu_g, 0.0);

  float a = cov_gp / (var_g + 1e-3);
  float b = mu_p - a * mu_g;

  if (u_packRGBA8 > 0.5) {
    a = clamp(a * 0.25 + 0.5, 0.0, 1.0);
    b = clamp(b * 0.5 + 0.5, 0.0, 1.0);
  }

  fragColor = vec4(a, b, mu_g, coarse_p);
}
`;

/**
 * Pass 5 (Architect Fix #1, #2, #3): Full-Res Clean Offscreen Defogged Output -> fboDefogged
 *   - Hardware bilinear upsampling of (mean_a, mean_b) from quarter-res fboMeanAB
 *   - Sky-weighted tolerance K_eff (0.05 road -> 0.22 bright upper sky) using strict y_img
 *   - Zero-extra-pass local micro-contrast detail lift reusing Pass 2's mu_g in .z
 *   - Stores rgb = clean J(x), a = refined transmission t_ref(x)
 */
export const FS_PASS5_RESTORE = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_sourceTex;
uniform sampler2D u_meanABTex;
uniform vec3 u_airlight;
uniform float u_packRGBA8;
uniform float u_strength;

void main() {
  vec3 I = texture(u_sourceTex, v_uv).rgb;
  float g_full = dot(I, vec3(0.299, 0.587, 0.114));

  vec4 ab = texture(u_meanABTex, v_uv);
  float mean_a = (u_packRGBA8 > 0.5) ? (ab.x - 0.5) * 4.0 : ab.x;
  float mean_b = (u_packRGBA8 > 0.5) ? (ab.y - 0.5) * 2.0 : ab.y;
  float mu_g = ab.z;

  float t_ref = clamp(mean_a * g_full + mean_b, 0.12, 1.0);

  // Strict top-down image vertical coord: 0.0 = top (sky), 1.0 = bottom (near road)
  float y_img = 1.0 - v_uv.y;

  // Architect Fix #2: Sky-Weighted Tolerance K_eff (edge0 < edge1 guaranteed for GLSL ES 3.00)
  float skyBand = 1.0 - smoothstep(0.24, 0.56, y_img);
  float brightSky = smoothstep(0.54, 0.78, g_full);
  float w_sky = skyBand * brightSky;
  float K_eff = mix(0.05, 0.28, w_sky);

  vec3 diff = I - u_airlight;
  float l1_mean = (abs(diff.r) + abs(diff.g) + abs(diff.b)) * (1.0 / 3.0);
  float t_safe = min(max(K_eff / (l1_mean + 1e-4), 1.0) * t_ref, 1.0);

  vec3 J0 = clamp(diff / max(t_safe, 0.12) + u_airlight, 0.0, 1.0);

  // Architect Fix #3: Zero-extra-pass micro-contrast detail lift
  float detail = clamp((g_full - mu_g) / max(t_safe, 0.30), -0.22, 0.22);
  float detailGain = 0.16 * smoothstep(0.30, 0.88, u_strength);
  vec3 lifted = clamp(J0 + detailGain * detail, 0.0, 1.0);

  // Safe gamma lift (0.93) preventing pow(0.0, gamma) driver edge cases
  vec3 J = mix(vec3(0.0), pow(max(lifted, vec3(1e-5)), vec3(0.93)), step(vec3(1e-5), lifted));

  fragColor = vec4(J, t_ref);
}
`;

/**
 * Pass 6 (Display Compositor): Interactive Split-Screen Wipe + 4 View Modes
 *   viewMode 0: 'dehaze'      — Clean atmospheric restoration J(x)
 *   viewMode 1: 'corridor'    — Defogged + subtle road-edge Sobel clarity boost (paired with PathOverlay)
 *   viewMode 2: 'heatmap'     — Turbo colormap on Fog Density (1.0 - t_ref) over crisp defogged structure
 *   viewMode 3: 'night_amber' — Local glare-suppressed airlight + Extended Reinhard + selective-yellow cut
 */
export const FS_PASS6_DISPLAY = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_sourceTex;
uniform sampler2D u_defoggedTex;
uniform sampler2D u_meanABTex;
uniform vec3 u_airlight;
uniform float u_splitX;
uniform int u_viewMode;
uniform float u_amberGain;
uniform vec2 u_texelSize;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

// Google Research Turbo Colormap (Anton Mikhailov polynomial approximation)
vec3 turboColormap(float x) {
  x = clamp(x, 0.0, 1.0);
  const vec4 kRedVec4 = vec4(0.13572138, 4.61539260, -42.66032258, 132.13108234);
  const vec4 kGreenVec4 = vec4(0.09140261, 2.19418839, 4.84296658, -14.18503333);
  const vec4 kBlueVec4 = vec4(0.10667330, 12.64194608, -60.58204836, 110.36276771);
  const vec2 kRedVec2 = vec2(-152.94239396, 59.28637943);
  const vec2 kGreenVec2 = vec2(4.27729857, 2.82956604);
  const vec2 kBlueVec2 = vec2(-89.90310912, 27.34824973);

  vec4 v4 = vec4(1.0, x, x * x, x * x * x);
  vec2 v2 = v4.zw * v4.z;
  return clamp(vec3(
    dot(v4, kRedVec4) + dot(v2, kRedVec2),
    dot(v4, kGreenVec4) + dot(v2, kGreenVec2),
    dot(v4, kBlueVec4) + dot(v2, kBlueVec2)
  ), 0.0, 1.0);
}

float sobelDefog(vec2 uv) {
  vec2 d = u_texelSize;
  float tl = luma(texture(u_defoggedTex, uv + vec2(-d.x,  d.y)).rgb);
  float tc = luma(texture(u_defoggedTex, uv + vec2( 0.0,  d.y)).rgb);
  float tr = luma(texture(u_defoggedTex, uv + vec2( d.x,  d.y)).rgb);
  float ml = luma(texture(u_defoggedTex, uv + vec2(-d.x,  0.0)).rgb);
  float mr = luma(texture(u_defoggedTex, uv + vec2( d.x,  0.0)).rgb);
  float bl = luma(texture(u_defoggedTex, uv + vec2(-d.x, -d.y)).rgb);
  float bc = luma(texture(u_defoggedTex, uv + vec2( 0.0, -d.y)).rgb);
  float br = luma(texture(u_defoggedTex, uv + vec2( d.x, -d.y)).rgb);

  float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
  float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
  return clamp(length(vec2(gx, gy)) * 0.35, 0.0, 1.0);
}

vec3 renderNightAmber(vec3 raw, vec3 defog, float t_ref, vec2 uv) {
  // Stage 1: Wide spatially-varying local glare veil from quarter-res mu_g
  vec2 wideOff = u_texelSize * 20.0;
  float mu0 = texture(u_meanABTex, uv).z;
  float mu1 = texture(u_meanABTex, clamp(uv + vec2( wideOff.x, 0.0), 0.0, 1.0)).z;
  float mu2 = texture(u_meanABTex, clamp(uv + vec2(-wideOff.x, 0.0), 0.0, 1.0)).z;
  float mu3 = texture(u_meanABTex, clamp(uv + vec2(0.0,  wideOff.y), 0.0, 1.0)).z;
  float mu4 = texture(u_meanABTex, clamp(uv + vec2(0.0, -wideOff.y), 0.0, 1.0)).z;
  float localVeil = (mu0 * 2.0 + mu1 + mu2 + mu3 + mu4) * (1.0 / 6.0);

  // Estimate localized headlight backscatter halo (blue-heavy scatter)
  float rawL = luma(raw);
  vec3 localAirlight = mix(u_airlight * 0.45, vec3(localVeil * 0.92, localVeil * 0.96, localVeil * 1.06), 0.72);
  float t_night = clamp(mix(t_ref, 1.0 - 0.58 * localVeil, 0.50), 0.24, 1.0);
  vec3 glareSuppressed = clamp((raw - localAirlight * 0.65) / max(t_night, 0.28) + localAirlight * 0.38, 0.0, 1.5);

  // Preserve dark night road detail from defogged image while suppressing bright glare halos
  float glareMask = smoothstep(0.28, 0.72, max(rawL, localVeil));
  vec3 base = mix(defog, glareSuppressed, 0.55 + 0.38 * glareMask);
  // Subtle dark-asphalt legibility lift in night mode without brightening sky glare
  float darkRoadMask = (1.0 - smoothstep(0.18, 0.45, rawL)) * smoothstep(0.42, 0.62, 1.0 - uv.y);
  vec3 liftedBase = pow(max(base, vec3(1e-4)), vec3(0.84));
  base = mix(base, liftedBase, 0.55 * darkRoadMask);

  // Stage 2: Extended Reinhard Highlight Roll-off (L_white = 1.35)
  float L = max(luma(base), 1e-4);
  float L_white = 1.35;
  float L_comp = (L * (1.0 + L / (L_white * L_white))) / (1.0 + L);
  // Extra soft knee on blinding specular cores (L > 0.72)
  float glareKnee = smoothstep(0.72, 1.15, rawL);
  float L_final = mix(L_comp, min(L_comp, 0.76), 0.48 * glareKnee);
  vec3 toned = clamp(base * (L_final / L), 0.0, 1.0);

  // Stage 3: Computational Selective-Yellow / Amber Blue-Scatter Cut + Brake-Light Pop
  float redExcess = max(0.0, toned.r - max(toned.g, toned.b));
  float redBoost = redExcess * smoothstep(0.22, 0.60, toned.r);

  float gain = clamp(u_amberGain, 0.0, 1.5);
  vec3 amberFull = clamp(
    vec3(1.08 * toned.r, 0.96 * toned.g, 0.56 * toned.b) + vec3(0.20 * redBoost, 0.03 * redBoost, 0.0),
    0.0,
    1.0
  );
  return mix(toned, amberFull, clamp(gain, 0.0, 1.0)) * mix(1.0, 1.06, max(0.0, gain - 1.0));
}

void main() {
  vec3 raw = texture(u_sourceTex, v_uv).rgb;

  // Left of interactive split slider: 100% raw fog input
  if (v_uv.x < u_splitX) {
    fragColor = vec4(raw, 1.0);
    return;
  }

  vec4 defogSample = texture(u_defoggedTex, v_uv);
  vec3 J = defogSample.rgb;
  float t_ref = defogSample.a;
  float y_img = 1.0 - v_uv.y;

  vec3 outColor = J;

  if (u_viewMode == 1) {
    // Mode 1: ClearPath Corridor — subtle road-edge Sobel clarity boost + brake-light accent
    float edge = sobelDefog(v_uv);
    float roadMask = smoothstep(0.42, 0.58, y_img);
    vec3 edgeTint = vec3(0.18, 0.78, 0.96) * smoothstep(0.10, 0.42, edge) * roadMask * 0.42;
    float redGlow = max(0.0, J.r - max(J.g, J.b)) * smoothstep(0.35, 0.70, J.r);
    outColor = clamp(J + edgeTint + vec3(0.18 * redGlow, 0.0, 0.0), 0.0, 1.0);
  } else if (u_viewMode == 2) {
    // Mode 2: Fog Density Heatmap (Turbo colormap on 1.0 - t_ref)
    float fogDensity = clamp(1.0 - t_ref, 0.0, 1.0);
    // Gentle contrast curve so clear roads read deep blue/cyan and fog walls read bright amber/crimson
    float mapped = clamp(pow(fogDensity, 0.88), 0.0, 1.0);
    vec3 heat = turboColormap(mapped);
    float structLuma = luma(J);
    float edge = sobelDefog(v_uv);
    vec3 baseStruct = vec3(structLuma * 0.88) + vec3(0.18 * edge);
    outColor = clamp(mix(baseStruct, heat, 0.62) + vec3(0.12 * edge), 0.0, 1.0);
  } else if (u_viewMode == 3) {
    // Mode 3: Night Glare-Safe Amber Mode
    outColor = clamp(renderNightAmber(raw, J, t_ref, v_uv), 0.0, 1.0);
  }

  fragColor = vec4(outColor, 1.0);
}
`;

/**
 * Pass 7: 64x36 Telemetry Downsample (non-flipped WebGL coords -> y_img = 1.0 - (row+0.5)/H)
 * Stores vec4(raw.rgb, t_ref) for Headlight-Immune EMA Airlight & Koschmieder Visibility.
 */
export const FS_PASS7_TELEMETRY = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_sourceTex;
uniform sampler2D u_defoggedTex;

void main() {
  vec3 raw = texture(u_sourceTex, v_uv).rgb;
  float t_ref = texture(u_defoggedTex, v_uv).a;
  fragColor = vec4(raw, t_ref);
}
`;

/**
 * Pass 7b: 160x90 Hautiere Blind Contrast Pack (flipped top-down for clean Sobel ROI)
 * Stores vec4(rawLuma, defogLuma, isClipped, t_ref) from CLEAN source & CLEAN fboDefogged.
 */
export const FS_METRICS_PACK = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_sourceTex;
uniform sampler2D u_defoggedTex;

void main() {
  // Flip Y so gl.readPixels row 0 = top of image (sky) and row H-1 = bottom (road)
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec3 raw = texture(u_sourceTex, uv).rgb;
  vec4 defog = texture(u_defoggedTex, uv);

  float rawLuma = dot(raw, vec3(0.299, 0.587, 0.114));
  float defogLuma = dot(defog.rgb, vec3(0.299, 0.587, 0.114));

  float minC = min(defog.r, min(defog.g, defog.b));
  float maxC = max(defog.r, max(defog.g, defog.b));
  float isClipped = (minC <= 0.004 || maxC >= 0.996) ? 1.0 : 0.0;

  fragColor = vec4(rawLuma, defogLuma, isClipped, defog.a);
}
`;

/**
 * Utility Pass: Top-Down Texture Copy/Downsample for PathOverlay (320x180)
 * and Clean Snapshots (captureCleanSnapshots up to 640px wide).
 */
export const FS_DOWNSAMPLE_FLIP = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;

void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  fragColor = vec4(texture(u_inputTex, uv).rgb, 1.0);
}
`;
