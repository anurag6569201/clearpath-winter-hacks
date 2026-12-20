/**
 * ClearPath AI — Real-Time Fog Telemetry & Hautiere Blind Contrast Analyzer
 *
 * Computes physically grounded telemetry from clean offscreen WebGL2 FBOs:
 *   1. Headlight-Immune Temporal EMA Airlight A (upper 65%, rejecting specular max(RGB) > 0.985)
 *   2. Koschmieder Meteorological Visibility V (m) via Hautiere (2006) flat-road geometry
 *   3. Official IMD India Fog Tier classification
 *   4. Fog Density Index (0-100%)
 *   5. Hautiere (2008) Blind Restoration Proof (RMS contrast gain, Sobel edge density, clipping %)
 */

import type { FogTelemetry, IMDCategory } from '../types/clearpath';

const INV_255 = 1 / 255;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Official IMD India Fog Visibility Classification (Unified across HUD, CV & Strands @tool)
 */
export function classifyIMD(visibility_m: number): IMDCategory {
  if (visibility_m < 50) return 'VERY_DENSE';
  if (visibility_m < 200) return 'DENSE';
  if (visibility_m < 500) return 'MODERATE';
  if (visibility_m < 1000) return 'SHALLOW';
  return 'CLEAR';
}

export class TelemetryMetrics {
  // Temporal EMA Airlight A (default cool-white winter haze until first readback)
  private airlight: [number, number, number] = [0.84, 0.86, 0.89];
  private airlightInitialized = false;

  // Koschmieder extinction & visibility state
  private betaEma = 0.03;
  private betaInitialized = false;
  private visibilityM = 130;
  private fogDensityPct = 55;
  private fdiInitialized = false;

  // Hautiere (2008) blind contrast recovery metrics
  private contrastGainPct = 0;
  private rawRmsContrast = 0.12;
  private defogRmsContrast = 0.24;
  private rawEdgeDensityPct = 15;
  private defogEdgeDensityPct = 35;
  private saturationClipPct = 0.4;
  private hautiereInitialized = false;

  // Overlay stats synced from PathOverlay
  private brakeLightsDetected = 0;
  private corridorConfidence = 0;

  // Rolling FPS & GPU/JS frame duration tracking
  private frameTimestamps: number[] = [];
  private fps = 60;
  private frameMsEma = 2.5;
  private frameMsInitialized = false;

  // Reusable scratch buffers to avoid GC pressure in 60 FPS loop
  private betaScratch = new Float32Array(2500);
  private airlightScores = new Float32Array(2500);
  private airlightR = new Float32Array(2500);
  private airlightG = new Float32Array(2500);
  private airlightB = new Float32Array(2500);
  private airlightIdx = new Int32Array(2500);

  public reset(): void {
    this.airlight = [0.84, 0.86, 0.89];
    this.airlightInitialized = false;
    this.betaEma = 0.03;
    this.betaInitialized = false;
    this.visibilityM = 130;
    this.fogDensityPct = 55;
    this.fdiInitialized = false;
    this.contrastGainPct = 0;
    this.rawRmsContrast = 0.12;
    this.defogRmsContrast = 0.24;
    this.rawEdgeDensityPct = 15;
    this.defogEdgeDensityPct = 35;
    this.saturationClipPct = 0.4;
    this.hautiereInitialized = false;
    this.brakeLightsDetected = 0;
    this.corridorConfidence = 0;
    this.frameTimestamps.length = 0;
  }

  public getAirlight(): [number, number, number] {
    return this.airlight;
  }

  public setOverlayStats(brakeLights: number, corridorConfidence: number): void {
    this.brakeLightsDetected = brakeLights;
    this.corridorConfidence = clamp(corridorConfidence, 0, 1);
  }

  public recordFrameTiming(nowMs: number, frameWorkMs: number): void {
    this.frameTimestamps.push(nowMs);
    if (this.frameTimestamps.length > 32) {
      this.frameTimestamps.shift();
    }
    if (this.frameTimestamps.length >= 2) {
      const span =
        this.frameTimestamps[this.frameTimestamps.length - 1] -
        this.frameTimestamps[0];
      if (span > 1) {
        const instFps = ((this.frameTimestamps.length - 1) * 1000) / span;
        this.fps = clamp(instFps, 1, 240);
      }
    }

    if (!this.frameMsInitialized) {
      this.frameMsEma = frameWorkMs;
      this.frameMsInitialized = true;
    } else {
      this.frameMsEma = 0.15 * frameWorkMs + 0.85 * this.frameMsEma;
    }
  }

  /**
   * Process Pass 7 (64x36) non-flipped WebGL telemetry readback:
   *   RGBA = (raw.r, raw.g, raw.b, t_ref)
   *   WebGL row 0 is bottom of image -> y_img = 1.0 - (row + 0.5) / height
   */
  public updateFromTelemetryFBO(
    pixels: Uint8Array,
    width: number,
    height: number,
  ): void {
    const totalPixels = width * height;
    if (totalPixels > this.betaScratch.length) {
      this.betaScratch = new Float32Array(totalPixels);
      this.airlightScores = new Float32Array(totalPixels);
      this.airlightR = new Float32Array(totalPixels);
      this.airlightG = new Float32Array(totalPixels);
      this.airlightB = new Float32Array(totalPixels);
      this.airlightIdx = new Int32Array(totalPixels);
    }

    let airCount = 0;
    let betaCount = 0;
    let sumRoadT = 0;

    for (let row = 0; row < height; row++) {
      // Strict Blueprint Section 3.1 coordinate mapping (0 = top sky, 1 = bottom road)
      const yImg = 1.0 - (row + 0.5) / height;
      const inAirBand = yImg < 0.65;
      const inRoadBand = yImg >= 0.5 && yImg <= 0.92;
      const depthM = inRoadBand ? 1.45 / (yImg - 0.46) : 0;

      const rowOffset = row * width * 4;
      for (let col = 0; col < width; col++) {
        const idx = rowOffset + col * 4;
        const r = pixels[idx] * INV_255;
        const g = pixels[idx + 1] * INV_255;
        const b = pixels[idx + 2] * INV_255;

        // 1. Headlight-immune Airlight candidate collection (upper 65%, reject specular > 0.985)
        if (inAirBand) {
          const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
          if (maxC <= 0.985) {
            const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
            this.airlightScores[airCount] = minC;
            this.airlightR[airCount] = r;
            this.airlightG[airCount] = g;
            this.airlightB[airCount] = b;
            this.airlightIdx[airCount] = airCount;
            airCount++;
          }
        }

        // 2. Koschmieder road trapezoid sampling (y_img in [0.50, 0.92], u in [0.25, 0.75])
        if (inRoadBand) {
          const u = (col + 0.5) / width;
          if (u >= 0.25 && u <= 0.75) {
            const tRef = clamp(pixels[idx + 3] * INV_255, 0.05, 0.99);
            const beta = -Math.log(tRef) / depthM;
            this.betaScratch[betaCount++] = beta;
            sumRoadT += tRef;
          }
        }
      }
    }

    // Compute Headlight-Immune Airlight A from top 1.5% dark-channel pixels
    if (airCount >= 8) {
      const topK = Math.max(6, Math.round(airCount * 0.015));
      // Sort active indices descending by dark channel score
      const activeIndices = this.airlightIdx.subarray(0, airCount);
      const scores = this.airlightScores;
      activeIndices.sort((i, j) => scores[j] - scores[i]);

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      for (let k = 0; k < topK; k++) {
        const p = activeIndices[k];
        sumR += this.airlightR[p];
        sumG += this.airlightG[p];
        sumB += this.airlightB[p];
      }

      const rawAr = clamp(sumR / topK, 0.62, 0.96);
      const rawAg = clamp(sumG / topK, 0.62, 0.96);
      const rawAb = clamp(sumB / topK, 0.62, 0.96);

      if (!this.airlightInitialized) {
        this.airlight = [rawAr, rawAg, rawAb];
        this.airlightInitialized = true;
      } else {
        this.airlight = [
          0.08 * rawAr + 0.92 * this.airlight[0],
          0.08 * rawAg + 0.92 * this.airlight[1],
          0.08 * rawAb + 0.92 * this.airlight[2],
        ];
      }
    }

    // Compute median extinction beta -> Koschmieder visibility V(m) & FDI %
    if (betaCount > 0) {
      const betas = this.betaScratch.subarray(0, betaCount);
      betas.sort();
      const mid = betaCount >> 1;
      const betaMed =
        betaCount % 2 === 1
          ? betas[mid]
          : 0.5 * (betas[mid - 1] + betas[mid]);

      if (!this.betaInitialized) {
        this.betaEma = betaMed;
        this.betaInitialized = true;
      } else {
        this.betaEma = 0.12 * betaMed + 0.88 * this.betaEma;
      }

      this.visibilityM = clamp(3.912 / Math.max(this.betaEma, 0.0039), 8, 1000);

      const meanTRoad = sumRoadT / betaCount;
      const rawFdi = clamp(100 * (1 - meanTRoad), 0, 100);
      if (!this.fdiInitialized) {
        this.fogDensityPct = rawFdi;
        this.fdiInitialized = true;
      } else {
        this.fogDensityPct = 0.15 * rawFdi + 0.85 * this.fogDensityPct;
      }
    }
  }

  /**
   * Process Pass 7b (160x90) top-down Hautiere metrics buffer:
   *   R = rawLuma, G = defogLuma, B = isClipped (>0.5 if 0 or 255 in any RGB channel)
   * Evaluates lower 2/3 ROI so sky doesn't dilute road contrast recovery proof.
   */
  public updateFromHautiereFBO(
    pixels: Uint8Array,
    width: number,
    height: number,
  ): void {
    const yStart = Math.max(1, Math.floor(height / 3));
    const yEnd = height - 1;
    const xStart = 1;
    const xEnd = width - 1;

    let roiCount = 0;
    let sumRaw = 0;
    let sumRawSq = 0;
    let sumDefog = 0;
    let sumDefogSq = 0;
    let rawEdges = 0;
    let defogEdges = 0;
    let clippedCount = 0;

    const stride = width * 4;
    const visThreshold = 0.05; // CIE 5% visible contrast edge threshold

    for (let y = yStart; y < yEnd; y++) {
      const rowPrev = (y - 1) * stride;
      const rowCurr = y * stride;
      const rowNext = (y + 1) * stride;

      for (let x = xStart; x < xEnd; x++) {
        const xPrev = (x - 1) * 4;
        const xCurr = x * 4;
        const xNext = (x + 1) * 4;

        const rC = pixels[rowCurr + xCurr] * INV_255;
        const dC = pixels[rowCurr + xCurr + 1] * INV_255;
        const clipFlag = pixels[rowCurr + xCurr + 2];

        roiCount++;
        sumRaw += rC;
        sumRawSq += rC * rC;
        sumDefog += dC;
        sumDefogSq += dC * dC;
        if (clipFlag >= 128) {
          clippedCount++;
        }

        // 3x3 Sobel gradient magnitude on rawLuma (channel 0)
        const rTL = pixels[rowPrev + xPrev] * INV_255;
        const rTC = pixels[rowPrev + xCurr] * INV_255;
        const rTR = pixels[rowPrev + xNext] * INV_255;
        const rML = pixels[rowCurr + xPrev] * INV_255;
        const rMR = pixels[rowCurr + xNext] * INV_255;
        const rBL = pixels[rowNext + xPrev] * INV_255;
        const rBC = pixels[rowNext + xCurr] * INV_255;
        const rBR = pixels[rowNext + xNext] * INV_255;

        const rGx = -rTL - 2 * rML - rBL + rTR + 2 * rMR + rBR;
        const rGy = -rTL - 2 * rTC - rTR + rBL + 2 * rBC + rBR;
        const rGrad = Math.hypot(rGx, rGy) * 0.25;
        if (rGrad > visThreshold) {
          rawEdges++;
        }

        // 3x3 Sobel gradient magnitude on defogLuma (channel 1)
        const dTL = pixels[rowPrev + xPrev + 1] * INV_255;
        const dTC = pixels[rowPrev + xCurr + 1] * INV_255;
        const dTR = pixels[rowPrev + xNext + 1] * INV_255;
        const dML = pixels[rowCurr + xPrev + 1] * INV_255;
        const dMR = pixels[rowCurr + xNext + 1] * INV_255;
        const dBL = pixels[rowNext + xPrev + 1] * INV_255;
        const dBC = pixels[rowNext + xCurr + 1] * INV_255;
        const dBR = pixels[rowNext + xNext + 1] * INV_255;

        const dGx = -dTL - 2 * dML - dBL + dTR + 2 * dMR + dBR;
        const dGy = -dTL - 2 * dTC - dTR + dBL + 2 * dBC + dBR;
        const dGrad = Math.hypot(dGx, dGy) * 0.25;
        if (dGrad > visThreshold) {
          defogEdges++;
        }
      }
    }

    if (roiCount === 0) return;

    const meanRaw = sumRaw / roiCount;
    const meanDefog = sumDefog / roiCount;
    const rawRms = Math.sqrt(Math.max(sumRawSq / roiCount - meanRaw * meanRaw, 0));
    const defogRms = Math.sqrt(
      Math.max(sumDefogSq / roiCount - meanDefog * meanDefog, 0),
    );

    const rawEdgePct = (rawEdges / roiCount) * 100;
    const defogEdgePct = (defogEdges / roiCount) * 100;
    const clipPct = (clippedCount / roiCount) * 100;
    const gainPct = clamp(
      ((defogRms - rawRms) / Math.max(rawRms, 0.01)) * 100,
      -50,
      999,
    );

    if (!this.hautiereInitialized) {
      this.rawRmsContrast = rawRms;
      this.defogRmsContrast = defogRms;
      this.rawEdgeDensityPct = rawEdgePct;
      this.defogEdgeDensityPct = defogEdgePct;
      this.saturationClipPct = clipPct;
      this.contrastGainPct = gainPct;
      this.hautiereInitialized = true;
    } else {
      const a = 0.25;
      this.rawRmsContrast = a * rawRms + (1 - a) * this.rawRmsContrast;
      this.defogRmsContrast = a * defogRms + (1 - a) * this.defogRmsContrast;
      this.rawEdgeDensityPct = a * rawEdgePct + (1 - a) * this.rawEdgeDensityPct;
      this.defogEdgeDensityPct =
        a * defogEdgePct + (1 - a) * this.defogEdgeDensityPct;
      this.saturationClipPct = a * clipPct + (1 - a) * this.saturationClipPct;
      this.contrastGainPct = a * gainPct + (1 - a) * this.contrastGainPct;
    }
  }

  /**
   * Fallback telemetry update when running in Canvas2D fallback mode.
   */
  public updateFromCanvas2DFallback(
    rawRgba: Uint8ClampedArray,
    defogRgba: Uint8ClampedArray,
    width: number,
    height: number,
  ): void {
    const packed = new Uint8Array(width * height * 4);
    let sumRoadT = 0;
    let roadCount = 0;

    for (let y = 0; y < height; y++) {
      const yImg = (y + 0.5) / height;
      const inRoad = yImg >= 0.5 && yImg <= 0.92;
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const r0 = rawRgba[i] * INV_255;
        const g0 = rawRgba[i + 1] * INV_255;
        const b0 = rawRgba[i + 2] * INV_255;
        const r1 = defogRgba[i] * INV_255;
        const g1 = defogRgba[i + 1] * INV_255;
        const b1 = defogRgba[i + 2] * INV_255;

        const l0 = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
        const l1 = 0.299 * r1 + 0.587 * g1 + 0.114 * b1;
        const clipped =
          Math.min(r1, g1, b1) <= 0.004 || Math.max(r1, g1, b1) >= 0.996
            ? 255
            : 0;

        packed[i] = Math.round(clamp(l0, 0, 1) * 255);
        packed[i + 1] = Math.round(clamp(l1, 0, 1) * 255);
        packed[i + 2] = clipped;
        packed[i + 3] = 255;

        if (inRoad) {
          const u = (x + 0.5) / width;
          if (u >= 0.25 && u <= 0.75) {
            const dark = Math.min(r0, g0, b0);
            sumRoadT += clamp(1 - 0.9 * dark, 0.12, 0.99);
            roadCount++;
          }
        }
      }
    }

    this.updateFromHautiereFBO(packed, width, height);

    if (roadCount > 0) {
      const meanT = sumRoadT / roadCount;
      this.fogDensityPct = clamp(100 * (1 - meanT), 0, 100);
      const beta = -Math.log(clamp(meanT, 0.05, 0.99)) / 12.0;
      this.visibilityM = clamp(3.912 / Math.max(beta, 0.0039), 8, 1000);
    }
  }

  public getSnapshot(): FogTelemetry {
    const visRounded = Math.round(this.visibilityM);
    return {
      visibility_m: visRounded,
      imd_category: classifyIMD(visRounded),
      fog_density_pct: round1(this.fogDensityPct),
      contrast_gain_pct: round1(this.contrastGainPct),
      raw_rms_contrast: round3(this.rawRmsContrast),
      defog_rms_contrast: round3(this.defogRmsContrast),
      raw_edge_density_pct: round1(this.rawEdgeDensityPct),
      defog_edge_density_pct: round1(this.defogEdgeDensityPct),
      saturation_clip_pct: round1(this.saturationClipPct),
      brake_lights_detected: this.brakeLightsDetected,
      corridor_confidence: round3(this.corridorConfidence),
      fps: round1(this.fps),
      frame_ms: round1(this.frameMsEma),
      airlight_rgb: [
        round3(this.airlight[0]),
        round3(this.airlight[1]),
        round3(this.airlight[2]),
      ],
    };
  }
}
