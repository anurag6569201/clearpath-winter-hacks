/**
 * ClearPath AI — Real-Time ClearPath Drivable Corridor & Brake-Light Saliency Overlay
 *
 * Pure-TS computer vision operating on 320x180 clean defogged pixels (never raw fog
 * or split-wiped screen frames):
 *   1. White + Yellow lane marking extraction & quantized slope-intercept Hough voting
 *   2. Crimson brake-light scatter halo clustering + paired vehicle taillight grouping
 *   3. Dark unlit road obstacle anomaly detection inside the drivable corridor
 *   4. Smooth 60 FPS automotive HUD rendering clipped cleanly to the ClearPath side (x >= splitX)
 */

import type { ViewMode } from '../types/clearpath';

export interface HazardBox {
  type: 'brake_light' | 'obstacle';
  /** Normalized coordinates [0..1] in top-down image space */
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  distanceM: number;
  confidence: number;
  inCorridor: boolean;
}

export interface OverlayAnalysisResult {
  brakeLightsDetected: number;
  corridorConfidence: number;
  hazards: HazardBox[];
}

interface CorridorGeometry {
  xTopL: number;
  xBotL: number;
  xTopR: number;
  xBotR: number;
  yTop: number;
  yBot: number;
}

const INV_255 = 1 / 255;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class PathOverlay {
  // Normalized lane corridor endpoints (EMA-smoothed across frames)
  private corridor: CorridorGeometry = {
    xTopL: 0.43,
    xBotL: 0.16,
    xTopR: 0.57,
    xBotR: 0.84,
    yTop: 0.52,
    yBot: 0.96,
  };
  private corridorConfidence = 0.42;
  private missedLaneFrames = 0;

  // Detected hazards & brake-light count
  private hazards: HazardBox[] = [];
  private brakeLightsDetected = 0;

  // Reusable scratch accumulators (zero per-frame heap churn)
  private readonly slopeBins = 24;
  private readonly xBotBins = 24;
  private leftVotes = new Float32Array(24 * 24);
  private rightVotes = new Float32Array(24 * 24);

  // Grid for 4x4 cell connected-component clustering (80x45 for 320x180)
  private gridW = 80;
  private gridH = 45;
  private redGrid = new Uint8Array(80 * 45);
  private visitedGrid = new Uint8Array(80 * 45);
  private bfsQueue = new Int32Array(80 * 45);
  private darkGrid = new Uint8Array(80 * 45);

  public reset(): void {
    this.corridor = {
      xTopL: 0.43,
      xBotL: 0.16,
      xTopR: 0.57,
      xBotR: 0.84,
      yTop: 0.52,
      yBot: 0.96,
    };
    this.corridorConfidence = 0.42;
    this.missedLaneFrames = 0;
    this.hazards = [];
    this.brakeLightsDetected = 0;
  }

  public getStats(): OverlayAnalysisResult {
    return {
      brakeLightsDetected: this.brakeLightsDetected,
      corridorConfidence: this.corridorConfidence,
      hazards: this.hazards,
    };
  }

  /**
   * Analyze a 320x180 top-down RGBA buffer from clean offscreen fboDefogged.
   */
  public analyzeDefoggedFrame(
    rgba: Uint8Array | Uint8ClampedArray,
    width: number,
    height: number,
  ): OverlayAnalysisResult {
    this.detectLaneCorridor(rgba, width, height);
    const brakeHazards = this.detectCrimsonBrakeLights(rgba, width, height);
    const darkHazards = this.detectDarkObstacles(rgba, width, height, brakeHazards);

    this.hazards = [...brakeHazards, ...darkHazards];
    return {
      brakeLightsDetected: this.brakeLightsDetected,
      corridorConfidence: this.corridorConfidence,
      hazards: this.hazards,
    };
  }

  private detectLaneCorridor(
    rgba: Uint8Array | Uint8ClampedArray,
    w: number,
    h: number,
  ): void {
    this.leftVotes.fill(0);
    this.rightVotes.fill(0);

    const yTopPx = Math.floor(h * 0.53);
    const yBotPx = Math.floor(h * 0.96);
    const spanY = Math.max(1, yBotPx - yTopPx);

    // Slope range dx/dy in normalized aspect-adjusted coords
    const mMinL = -1.55;
    const mMaxL = -0.28;
    const mMinR = 0.28;
    const mMaxR = 1.55;

    const xBotMinL = 0.02 * w;
    const xBotMaxL = 0.47 * w;
    const xBotMinR = 0.53 * w;
    const xBotMaxR = 0.98 * w;

    let leftPoints = 0;
    let rightPoints = 0;

    for (let y = yTopPx; y < yBotPx; y += 2) {
      const rowOff = y * w * 4;
      const dyFromBot = yBotPx - y;
      // Weight pixels near mid/lower road higher than horizon clutter
      const rowWeight = 0.7 + 0.6 * ((y - yTopPx) / spanY);

      for (let x = 2; x < w - 2; x += 2) {
        const idx = rowOff + x * 4;
        const r = rgba[idx] * INV_255;
        const g = rgba[idx + 1] * INV_255;
        const b = rgba[idx + 2] * INV_255;

        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const sat = maxC > 0.02 ? (maxC - minC) / maxC : 0;

        // Horizontal luminance gradient (vertical/slanted lane edges have strong |Gx|)
        const idxL = rowOff + (x - 2) * 4;
        const idxR = rowOff + (x + 2) * 4;
        const lumaL =
          (0.299 * rgba[idxL] + 0.587 * rgba[idxL + 1] + 0.114 * rgba[idxL + 2]) *
          INV_255;
        const lumaR =
          (0.299 * rgba[idxR] + 0.587 * rgba[idxR + 1] + 0.114 * rgba[idxR + 2]) *
          INV_255;
        const gx = Math.abs(lumaR - lumaL);

        const isWhiteLane = luma > 0.54 && sat < 0.28 && gx > 0.075;
        const isYellowLane =
          r > 0.48 && g > 0.36 && b < 0.34 && r - b > 0.16 && gx > 0.05;

        if (!isWhiteLane && !isYellowLane) continue;

        const wVote = rowWeight * (isYellowLane ? 1.35 : 1.0) * (1.0 + gx * 2.0);

        if (x < w * 0.52) {
          leftPoints++;
          for (let sb = 0; sb < this.slopeBins; sb++) {
            const m = mMinL + ((sb + 0.5) / this.slopeBins) * (mMaxL - mMinL);
            // Line going down-left: xBot = x + m * dyFromBot (since m < 0, wait:
            // as y increases toward yBot, left lane moves LEFT -> dx/dy < 0!
            // So x(yBot) = x(y) + m * (yBot - y) where m < 0)
            const xBot = x + m * dyFromBot;
            if (xBot >= xBotMinL && xBot <= xBotMaxL) {
              const xb = Math.min(
                this.xBotBins - 1,
                Math.floor(
                  ((xBot - xBotMinL) / (xBotMaxL - xBotMinL)) * this.xBotBins,
                ),
              );
              this.leftVotes[sb * this.xBotBins + xb] += wVote;
            }
          }
        }
        if (x > w * 0.48) {
          rightPoints++;
          for (let sb = 0; sb < this.slopeBins; sb++) {
            const m = mMinR + ((sb + 0.5) / this.slopeBins) * (mMaxR - mMinR);
            // As y increases toward yBot, right lane moves RIGHT -> dx/dy > 0
            const xBot = x + m * dyFromBot;
            if (xBot >= xBotMinR && xBot <= xBotMaxR) {
              const xb = Math.min(
                this.xBotBins - 1,
                Math.floor(
                  ((xBot - xBotMinR) / (xBotMaxR - xBotMinR)) * this.xBotBins,
                ),
              );
              this.rightVotes[sb * this.xBotBins + xb] += wVote;
            }
          }
        }
      }
    }

    // Find peak left and right Hough accumulator bins
    let bestLVote = 0;
    let bestLSb = 10;
    let bestLXb = 8;
    for (let i = 0; i < this.leftVotes.length; i++) {
      if (this.leftVotes[i] > bestLVote) {
        bestLVote = this.leftVotes[i];
        bestLSb = Math.floor(i / this.xBotBins);
        bestLXb = i % this.xBotBins;
      }
    }

    let bestRVote = 0;
    let bestRSb = 10;
    let bestRXb = 14;
    for (let i = 0; i < this.rightVotes.length; i++) {
      if (this.rightVotes[i] > bestRVote) {
        bestRVote = this.rightVotes[i];
        bestRSb = Math.floor(i / this.xBotBins);
        bestRXb = i % this.xBotBins;
      }
    }

    const leftDetected = bestLVote > 14 && leftPoints >= 10;
    const rightDetected = bestRVote > 14 && rightPoints >= 10;

    let targetBotL = this.corridor.xBotL;
    let targetTopL = this.corridor.xTopL;
    let targetBotR = this.corridor.xBotR;
    let targetTopR = this.corridor.xTopR;

    if (leftDetected) {
      const mL = mMinL + ((bestLSb + 0.5) / this.slopeBins) * (mMaxL - mMinL);
      const xBotPx =
        xBotMinL + ((bestLXb + 0.5) / this.xBotBins) * (xBotMaxL - xBotMinL);
      const xTopPx = xBotPx - mL * spanY;
      targetBotL = clamp(xBotPx / w, 0.04, 0.44);
      targetTopL = clamp(xTopPx / w, 0.30, 0.49);
    }

    if (rightDetected) {
      const mR = mMinR + ((bestRSb + 0.5) / this.slopeBins) * (mMaxR - mMinR);
      const xBotPx =
        xBotMinR + ((bestRXb + 0.5) / this.xBotBins) * (xBotMaxR - xBotMinR);
      const xTopPx = xBotPx - mR * spanY;
      targetBotR = clamp(xBotPx / w, 0.56, 0.96);
      targetTopR = clamp(xTopPx / w, 0.51, 0.70);
    }

    // Symmetrically mirror if only one rail is clearly visible
    if (leftDetected && !rightDetected) {
      targetBotR = clamp(1.0 - targetBotL, 0.56, 0.95);
      targetTopR = clamp(1.0 - targetTopL, 0.51, 0.68);
    } else if (rightDetected && !leftDetected) {
      targetBotL = clamp(1.0 - targetBotR, 0.05, 0.44);
      targetTopL = clamp(1.0 - targetTopR, 0.32, 0.49);
    }

    // Sanity constraint: corridor top must stay narrower than bottom and non-crossing
    if (targetTopR - targetTopL < 0.07) {
      const cx = 0.5 * (targetTopL + targetTopR);
      targetTopL = clamp(cx - 0.055, 0.34, 0.46);
      targetTopR = clamp(cx + 0.055, 0.54, 0.66);
    }
    if (targetBotR - targetBotL < 0.32) {
      targetBotL = 0.17;
      targetBotR = 0.83;
    }

    if (leftDetected || rightDetected) {
      this.missedLaneFrames = 0;
      const alpha = 0.22;
      this.corridor.xTopL += alpha * (targetTopL - this.corridor.xTopL);
      this.corridor.xBotL += alpha * (targetBotL - this.corridor.xBotL);
      this.corridor.xTopR += alpha * (targetTopR - this.corridor.xTopR);
      this.corridor.xBotR += alpha * (targetBotR - this.corridor.xBotR);

      const voteScore = clamp((bestLVote + bestRVote) / 140, 0.25, 1.0);
      const bothBonus = leftDetected && rightDetected ? 0.18 : 0.0;
      const rawConf = clamp(voteScore * 0.82 + bothBonus, 0.3, 0.98);
      this.corridorConfidence = 0.25 * rawConf + 0.75 * this.corridorConfidence;
    } else {
      this.missedLaneFrames++;
      // Graceful decay back toward neutral centered highway guide after 12 frames
      if (this.missedLaneFrames > 12) {
        const relax = 0.08;
        this.corridor.xTopL += relax * (0.43 - this.corridor.xTopL);
        this.corridor.xBotL += relax * (0.16 - this.corridor.xBotL);
        this.corridor.xTopR += relax * (0.57 - this.corridor.xTopR);
        this.corridor.xBotR += relax * (0.84 - this.corridor.xBotR);
      }
      this.corridorConfidence = Math.max(0.28, this.corridorConfidence * 0.93);
    }
  }

  /**
   * Detect glowing crimson brake-light scatter halos and pair adjacent taillights.
   */
  private detectCrimsonBrakeLights(
    rgba: Uint8Array | Uint8ClampedArray,
    w: number,
    h: number,
  ): HazardBox[] {
    const cell = 4;
    const gw = Math.ceil(w / cell);
    const gh = Math.ceil(h / cell);
    if (gw !== this.gridW || gh !== this.gridH) {
      this.gridW = gw;
      this.gridH = gh;
      this.redGrid = new Uint8Array(gw * gh);
      this.visitedGrid = new Uint8Array(gw * gh);
      this.bfsQueue = new Int32Array(gw * gh);
      this.darkGrid = new Uint8Array(gw * gh);
    }

    this.redGrid.fill(0);
    this.visitedGrid.fill(0);

    const yMinPx = Math.floor(h * 0.36);
    const yMaxPx = Math.floor(h * 0.92);
    const xMinPx = Math.floor(w * 0.06);
    const xMaxPx = Math.floor(w * 0.94);

    for (let y = yMinPx; y < yMaxPx; y++) {
      const rowOff = y * w * 4;
      const gy = y >> 2;
      for (let x = xMinPx; x < xMaxPx; x++) {
        const idx = rowOff + x * 4;
        const r = rgba[idx] * INV_255;
        const g = rgba[idx + 1] * INV_255;
        const b = rgba[idx + 2] * INV_255;

        // Crimson brake-light / taillight scatter halo predicate
        const isCrimson =
          (r > 0.50 && r - g > 0.19 && r - b > 0.21 && r > g * 1.48) ||
          (r > 0.78 && g < 0.42 && b < 0.38);

        if (isCrimson) {
          const gIdx = gy * gw + (x >> 2);
          if (this.redGrid[gIdx] < 255) {
            this.redGrid[gIdx]++;
          }
        }
      }
    }

    // BFS connected components across 4x4 grid (with 8-connectivity)
    interface RawCluster {
      xMin: number;
      yMin: number;
      xMax: number;
      yMax: number;
      strength: number;
    }
    const clusters: RawCluster[] = [];

    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        const start = gy * gw + gx;
        if (this.redGrid[start] < 2 || this.visitedGrid[start]) continue;

        let head = 0;
        let tail = 0;
        this.bfsQueue[tail++] = start;
        this.visitedGrid[start] = 1;

        let minGx = gx;
        let maxGx = gx;
        let minGy = gy;
        let maxGy = gy;
        let strength = 0;

        while (head < tail) {
          const cur = this.bfsQueue[head++];
          const cx = cur % gw;
          const cy = Math.floor(cur / gw);
          strength += this.redGrid[cur];
          if (cx < minGx) minGx = cx;
          if (cx > maxGx) maxGx = cx;
          if (cy < minGy) minGy = cy;
          if (cy > maxGy) maxGy = cy;

          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < 0 || ny >= gh) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const nx = cx + dx;
              if (nx < 0 || nx >= gw) continue;
              const nIdx = ny * gw + nx;
              if (!this.visitedGrid[nIdx] && this.redGrid[nIdx] >= 1) {
                this.visitedGrid[nIdx] = 1;
                this.bfsQueue[tail++] = nIdx;
              }
            }
          }
        }

        // Ignore tiny 1-2px noise specks or huge red billboards covering half the screen
        const boxW = (maxGx - minGx + 1) * cell;
        const boxH = (maxGy - minGy + 1) * cell;
        if (strength >= 4 && boxW < w * 0.35 && boxH < h * 0.32) {
          clusters.push({
            xMin: clamp((minGx * cell - 4) / w, 0, 1),
            yMin: clamp((minGy * cell - 4) / h, 0, 1),
            xMax: clamp(((maxGx + 1) * cell + 4) / w, 0, 1),
            yMax: clamp(((maxGy + 1) * cell + 4) / h, 0, 1),
            strength,
          });
        }
      }
    }

    clusters.sort((a, b) => b.strength - a.strength);
    this.brakeLightsDetected = Math.min(clusters.length, 12);

    // Pair horizontally aligned taillight clusters belonging to the same vehicle
    const used = new Uint8Array(clusters.length);
    const boxes: HazardBox[] = [];

    for (let i = 0; i < clusters.length && boxes.length < 4; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const a = clusters[i];
      const aCy = 0.5 * (a.yMin + a.yMax);
      const aCx = 0.5 * (a.xMin + a.xMax);

      let xMin = a.xMin;
      let yMin = a.yMin;
      let xMax = a.xMax;
      let yMax = a.yMax;
      let totalStrength = a.strength;

      for (let j = i + 1; j < clusters.length; j++) {
        if (used[j]) continue;
        const b = clusters[j];
        const bCy = 0.5 * (b.yMin + b.yMax);
        const bCx = 0.5 * (b.xMin + b.xMax);
        const dx = Math.abs(bCx - aCx);
        const dy = Math.abs(bCy - aCy);

        if (dy < 0.045 && dx > 0.025 && dx < 0.24) {
          used[j] = 1;
          xMin = Math.min(xMin, b.xMin);
          yMin = Math.min(yMin, b.yMin);
          xMax = Math.max(xMax, b.xMax);
          yMax = Math.max(yMax, b.yMax);
          totalStrength += b.strength;
          // Expand vertically slightly to frame vehicle rear silhouette nicely
          const padH = (xMax - xMin) * 0.28;
          yMin = clamp(yMin - padH * 0.7, 0.25, 0.95);
          yMax = clamp(yMax + padH * 0.55, 0.28, 0.97);
          break;
        }
      }

      const distM = clamp(1.45 / Math.max(yMax - 0.46, 0.025), 6, 120);
      const cx = 0.5 * (xMin + xMax);
      const inCorridor = this.isPointInsideCorridor(cx, yMax);

      boxes.push({
        type: 'brake_light',
        xMin,
        yMin,
        xMax,
        yMax,
        distanceM: Math.round(distM),
        confidence: clamp(0.55 + totalStrength / 45, 0.55, 0.99),
        inCorridor,
      });
    }

    return boxes;
  }

  /**
   * Detect unlit dark obstacles (stalled trucks, cattle, barricades) inside the drivable road corridor.
   */
  private detectDarkObstacles(
    rgba: Uint8Array | Uint8ClampedArray,
    w: number,
    h: number,
    existingBoxes: HazardBox[],
  ): HazardBox[] {
    const cell = 4;
    const gw = this.gridW;
    const gh = this.gridH;
    this.darkGrid.fill(0);
    this.visitedGrid.fill(0);

    const yMinPx = Math.floor(h * 0.55);
    const yMaxPx = Math.floor(h * 0.87);

    // Estimate road asphalt baseline luminance inside corridor
    let roadSum = 0;
    let roadCount = 0;
    for (let y = yMinPx; y < yMaxPx; y += 3) {
      const yNorm = y / h;
      const { xL, xR } = this.corridorBoundsAtY(yNorm);
      const xStart = Math.max(2, Math.floor(xL * w));
      const xEnd = Math.min(w - 2, Math.floor(xR * w));
      const rowOff = y * w * 4;
      for (let x = xStart; x < xEnd; x += 3) {
        const idx = rowOff + x * 4;
        roadSum +=
          (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) *
          INV_255;
        roadCount++;
      }
    }
    if (roadCount < 30) return [];
    const meanRoadLuma = roadSum / roadCount;
    // Only run dark-anomaly detector when road has decent luminance (not pitch-black night asphalt)
    if (meanRoadLuma < 0.24) return [];

    const darkThresh = Math.max(0.06, meanRoadLuma - 0.17);

    for (let y = yMinPx; y < yMaxPx; y++) {
      const yNorm = y / h;
      const { xL, xR } = this.corridorBoundsAtY(yNorm);
      const xStart = Math.max(2, Math.floor((xL + 0.03) * w));
      const xEnd = Math.min(w - 2, Math.floor((xR - 0.03) * w));
      const rowOff = y * w * 4;
      const gy = y >> 2;

      for (let x = xStart; x < xEnd; x++) {
        const idx = rowOff + x * 4;
        const luma =
          (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) *
          INV_255;
        if (luma < darkThresh) {
          const gIdx = gy * gw + (x >> 2);
          if (this.darkGrid[gIdx] < 255) {
            this.darkGrid[gIdx]++;
          }
        }
      }
    }

    const found: HazardBox[] = [];
    for (let gy = 0; gy < gh && found.length < 2; gy++) {
      for (let gx = 0; gx < gw && found.length < 2; gx++) {
        const start = gy * gw + gx;
        if (this.darkGrid[start] < 6 || this.visitedGrid[start]) continue;

        let head = 0;
        let tail = 0;
        this.bfsQueue[tail++] = start;
        this.visitedGrid[start] = 1;

        let minGx = gx;
        let maxGx = gx;
        let minGy = gy;
        let maxGy = gy;
        let cells = 0;

        while (head < tail) {
          const cur = this.bfsQueue[head++];
          const cx = cur % gw;
          const cy = Math.floor(cur / gw);
          cells++;
          if (cx < minGx) minGx = cx;
          if (cx > maxGx) maxGx = cx;
          if (cy < minGy) minGy = cy;
          if (cy > maxGy) maxGy = cy;

          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < 0 || ny >= gh) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const nx = cx + dx;
              if (nx < 0 || nx >= gw) continue;
              const nIdx = ny * gw + nx;
              if (!this.visitedGrid[nIdx] && this.darkGrid[nIdx] >= 5) {
                this.visitedGrid[nIdx] = 1;
                this.bfsQueue[tail++] = nIdx;
              }
            }
          }
        }

        const xMin = (minGx * cell) / w;
        const yMin = (minGy * cell) / h;
        const xMax = ((maxGx + 1) * cell) / w;
        const yMax = ((maxGy + 1) * cell) / h;
        const bw = xMax - xMin;
        const bh = yMax - yMin;

        // Cohesive obstacle-sized block (not tiny shadow speck or entire road)
        if (cells >= 6 && bw >= 0.045 && bw <= 0.34 && bh >= 0.04 && bh <= 0.28) {
          // Skip if overlapping an already-tracked brake-light vehicle box
          const overlapsBrake = existingBoxes.some(
            (b) =>
              xMin < b.xMax + 0.03 &&
              xMax > b.xMin - 0.03 &&
              yMin < b.yMax + 0.04 &&
              yMax > b.yMin - 0.04,
          );
          if (!overlapsBrake) {
            const distM = clamp(1.45 / Math.max(yMax - 0.46, 0.03), 6, 95);
            found.push({
              type: 'obstacle',
              xMin,
              yMin,
              xMax,
              yMax,
              distanceM: Math.round(distM),
              confidence: clamp(0.5 + cells / 40, 0.5, 0.9),
              inCorridor: true,
            });
          }
        }
      }
    }

    return found;
  }

  private corridorBoundsAtY(yNorm: number): { xL: number; xR: number } {
    const t = clamp(
      (yNorm - this.corridor.yTop) / (this.corridor.yBot - this.corridor.yTop),
      0,
      1,
    );
    return {
      xL: this.corridor.xTopL + (this.corridor.xBotL - this.corridor.xTopL) * t,
      xR: this.corridor.xTopR + (this.corridor.xBotR - this.corridor.xTopR) * t,
    };
  }

  private isPointInsideCorridor(xNorm: number, yNorm: number): boolean {
    if (yNorm < this.corridor.yTop - 0.06 || yNorm > this.corridor.yBot) {
      return false;
    }
    const { xL, xR } = this.corridorBoundsAtY(yNorm);
    return xNorm >= xL - 0.04 && xNorm <= xR + 0.04;
  }

  /**
   * Render smooth 60 FPS ADAS corridor & hazard boxes onto the transparent overlay canvas.
   * Clipped strictly to x >= splitX * canvas.width so raw fog half remains clean.
   */
  public renderToCanvas(
    canvas: HTMLCanvasElement,
    viewMode: ViewMode,
    splitX: number,
    visibilityM: number,
    timeSec: number,
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (viewMode !== 'corridor' || w === 0 || h === 0) {
      return;
    }

    const splitPx = Math.floor(clamp(splitX, 0, 1) * w);
    if (splitPx >= w - 2) return;

    ctx.save();
    // Clip strictly to the ClearPath restored side (right of interactive wipe slider)
    ctx.beginPath();
    ctx.rect(splitPx, 0, w - splitPx, h);
    ctx.clip();

    const closeHazard = this.hazards.some(
      (hz) => hz.inCorridor && hz.distanceM < 34,
    );
    const isDanger = visibilityM < 50 || closeHazard;
    const isCaution = !isDanger && (visibilityM < 180 || this.hazards.length > 0);

    // Dynamic corridor palette: Cyan/Emerald (safe) -> Amber (caution) -> Crimson (danger)
    const railColor = isDanger
      ? '#EF4444'
      : isCaution
        ? '#F59E0B'
        : '#38BDF8';
    const fillTopRgba = isDanger
      ? 'rgba(239, 68, 68, 0.06)'
      : isCaution
        ? 'rgba(245, 158, 11, 0.06)'
        : 'rgba(56, 189, 248, 0.06)';
    const fillBotRgba = isDanger
      ? 'rgba(239, 68, 68, 0.24)'
      : isCaution
        ? 'rgba(245, 158, 11, 0.22)'
        : 'rgba(16, 185, 129, 0.22)';

    const { xTopL, xBotL, xTopR, xBotR, yTop, yBot } = this.corridor;
    const pxTopL = xTopL * w;
    const pxBotL = xBotL * w;
    const pxTopR = xTopR * w;
    const pxBotR = xBotR * w;
    const pyTop = yTop * h;
    const pyBot = yBot * h;

    // 1. Translucent ClearPath Drivable Corridor polygon
    const grad = ctx.createLinearGradient(0, pyTop, 0, pyBot);
    grad.addColorStop(0, fillTopRgba);
    grad.addColorStop(1, fillBotRgba);

    ctx.beginPath();
    ctx.moveTo(pxTopL, pyTop);
    ctx.lineTo(pxTopR, pyTop);
    ctx.lineTo(pxBotR, pyBot);
    ctx.lineTo(pxBotL, pyBot);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // 2. Animated forward-moving trajectory chevrons inside corridor
    const chevronCount = 4;
    const phase = (timeSec * 0.75) % 1.0;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < chevronCount; i++) {
      // Exponential perspective spacing (denser near horizon, wider near bumper)
      const u = ((i + phase) / chevronCount);
      const tPersp = u * u;
      const yNorm = yTop + (yBot - yTop) * tPersp;
      const { xL, xR } = this.corridorBoundsAtY(yNorm);
      const cx = 0.5 * (xL + xR) * w;
      const halfSpan = (xR - xL) * w * 0.26;
      const cy = yNorm * h;
      const tipLift = Math.max(4, (yBot - yTop) * h * 0.032 * (0.35 + tPersp));
      const alpha = Math.sin(u * Math.PI) * 0.62;

      ctx.strokeStyle = isDanger
        ? `rgba(248, 113, 113, ${alpha.toFixed(2)})`
        : isCaution
          ? `rgba(251, 191, 36, ${alpha.toFixed(2)})`
          : `rgba(56, 189, 248, ${alpha.toFixed(2)})`;
      ctx.lineWidth = Math.max(1.5, 2.5 * (0.4 + tPersp));
      ctx.beginPath();
      ctx.moveTo(cx - halfSpan, cy + tipLift);
      ctx.lineTo(cx, cy - tipLift * 0.5);
      ctx.lineTo(cx + halfSpan, cy + tipLift);
      ctx.stroke();
    }

    // 3. Glowing Left & Right Corridor Rails
    ctx.save();
    ctx.strokeStyle = railColor;
    ctx.lineWidth = Math.max(2, w * 0.0026);
    ctx.shadowColor = railColor;
    ctx.shadowBlur = 10;
    if (this.corridorConfidence < 0.44) {
      ctx.setLineDash([10, 8]);
    }
    ctx.beginPath();
    ctx.moveTo(pxTopL, pyTop);
    ctx.lineTo(pxBotL, pyBot);
    ctx.moveTo(pxTopR, pyTop);
    ctx.lineTo(pxBotR, pyBot);
    ctx.stroke();
    ctx.restore();

    // 4. Calibrated Hautiere Flat-Road Distance Ticks (8m, 15m, 30m)
    const distMarkers = [8, 15, 30];
    const fontSize = Math.max(10, Math.round(h * 0.017));
    ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textBaseline = 'middle';

    for (const d of distMarkers) {
      const yNorm = 0.46 + 1.45 / d;
      if (yNorm < yTop || yNorm > yBot - 0.02) continue;
      const { xL, xR } = this.corridorBoundsAtY(yNorm);
      const yPx = yNorm * h;
      const lx = xL * w;
      const rx = xR * w;

      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(lx + 4, yPx);
      ctx.lineTo(rx - 4, yPx);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
      ctx.textAlign = 'left';
      ctx.fillText(`${d}m`, rx + 8, yPx);
    }

    // 5. Pulsing ADAS Target-Lock Boxes for Crimson Brake Lights & Road Obstacles
    const pulse = 0.65 + 0.35 * Math.sin(timeSec * 6.5);
    for (const hz of this.hazards) {
      const bx = hz.xMin * w;
      const by = hz.yMin * h;
      const bw = Math.max(24, (hz.xMax - hz.xMin) * w);
      const bh = Math.max(18, (hz.yMax - hz.yMin) * h);
      const isBrake = hz.type === 'brake_light';

      const color = isBrake
        ? `rgba(239, 68, 68, ${pulse.toFixed(2)})`
        : `rgba(245, 158, 11, ${pulse.toFixed(2)})`;
      const fill = isBrake
        ? 'rgba(239, 68, 68, 0.14)'
        : 'rgba(245, 158, 11, 0.14)';

      // Translucent target box fill
      ctx.fillStyle = fill;
      ctx.fillRect(bx, by, bw, bh);

      // Crisp corner brackets (modern automotive ADAS reticle)
      const corner = Math.min(12, bw * 0.28, bh * 0.32);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      // Top-left
      ctx.moveTo(bx, by + corner);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + corner, by);
      // Top-right
      ctx.moveTo(bx + bw - corner, by);
      ctx.lineTo(bx + bw, by);
      ctx.lineTo(bx + bw, by + corner);
      // Bottom-right
      ctx.moveTo(bx + bw, by + bh - corner);
      ctx.lineTo(bx + bw, by + bh);
      ctx.lineTo(bx + bw - corner, by + bh);
      // Bottom-left
      ctx.moveTo(bx + corner, by + bh);
      ctx.lineTo(bx, by + bh);
      ctx.lineTo(bx, by + bh - corner);
      ctx.stroke();

      // Label tag above box
      const label = isBrake
        ? `BRAKE · ${hz.distanceM}m`
        : `HAZARD · ${hz.distanceM}m`;
      const tagFont = Math.max(10, Math.round(h * 0.016));
      ctx.font = `700 ${tagFont}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      const textW = ctx.measureText(label).width;
      const padX = 6;
      const tagH = tagFont + 6;
      const tagY = Math.max(4, by - tagH - 3);

      ctx.fillStyle = isBrake
        ? 'rgba(127, 29, 29, 0.88)'
        : 'rgba(120, 53, 15, 0.88)';
      ctx.fillRect(bx, tagY, textW + padX * 2, tagH);

      ctx.fillStyle = '#F8FAFC';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + padX, tagY + tagH * 0.52);
    }

    ctx.restore();
  }
}
