/**
 * ClearPath AI — Live On-Device Hazard Tracking & Time-to-Collision (TTC) Estimator
 *
 * Pure TypeScript, zero external dependencies, designed to run in <3ms per frame on
 * downsampled RGBA pixel buffers (160x90 or 320x180) from BOTH the raw foggy frame
 * and the ClearPath defogged frame.
 *
 * Complements PathOverlay (which handles lane corridor Hough geometry & HUD rendering)
 * by providing:
 *   1. Multi-class hazard detection on both raw & defogged frames:
 *      - Vehicles / glowing crimson brake lights (paired taillight clustering)
 *      - Dark unlit road obstacles / stalled trucks inside the road zone
 *      - Roadside pedestrians / tall vertical silhouettes along road shoulders
 *   2. Raw-vs-defogged hazard recovery delta (`recoveredHazardCount`)
 *   3. Cross-frame object tracking via IoU + centroid matching with EMA smoothing
 *   4. Optical expansion + range-rate Time-to-Collision (TTC) & collision risk rating
 */

export type CollisionRisk = 'SAFE' | 'CAUTION' | 'CRITICAL';

export type HazardCategory = 'vehicle_brake' | 'unlit_obstacle' | 'pedestrian';

export interface TrackedHazard {
  id: number;
  label: string;
  category: HazardCategory;
  /** Normalized bounding box coordinates [0..1] in top-down image space */
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  /** Estimated distance in meters (Hautiere flat-road perspective mapping) */
  distanceM: number;
  /** Estimated Time-to-Collision in seconds, or null if receding / not imminent */
  ttcSeconds: number | null;
  confidence: number;
  /** True when the hazard sits inside the central drivable road corridor */
  inCorridor: boolean;
  /** True when detected in the defogged frame but missed in the raw foggy frame */
  recoveredByDefog: boolean;
}

export interface HazardAnalysisResult {
  rawHazardCount: number;
  defoggedHazardCount: number;
  recoveredHazardCount: number;
  minTtcSeconds: number | null;
  collisionRisk: CollisionRisk;
  trackedHazards: TrackedHazard[];
}

interface RawDetection {
  category: HazardCategory;
  label: string;
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  distanceM: number;
  confidence: number;
  inCorridor: boolean;
}

interface TrackState {
  id: number;
  category: HazardCategory;
  label: string;
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  distanceM: number;
  confidence: number;
  inCorridor: boolean;
  recoveredByDefog: boolean;
  /** Smoothed apparent box scale sqrt(w * h) for optical expansion TTC */
  scale: number;
  /** Smoothed d(scale)/dt in normalized-scale / second */
  scaleRatePerSec: number;
  /** Smoothed closing speed -d(distanceM)/dt in m/s */
  closingSpeedMps: number;
  ttcSeconds: number | null;
  lastSeenMs: number;
  framesMatched: number;
  missedFrames: number;
}

const INV_255 = 1 / 255;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function estimateDistanceM(yMaxNorm: number): number {
  // Calibrated flat-road perspective projection matching PathOverlay distance ticks
  return clamp(1.45 / Math.max(yMaxNorm - 0.46, 0.025), 5, 120);
}

function isInCentralCorridor(cxNorm: number, yMaxNorm: number): boolean {
  if (yMaxNorm < 0.46 || yMaxNorm > 0.97) return false;
  const t = clamp((yMaxNorm - 0.50) / 0.46, 0, 1);
  const xL = 0.40 - 0.24 * t;
  const xR = 0.60 + 0.24 * t;
  return cxNorm >= xL && cxNorm <= xR;
}

function computeIoU(
  axMin: number,
  ayMin: number,
  axMax: number,
  ayMax: number,
  bxMin: number,
  byMin: number,
  bxMax: number,
  byMax: number,
): number {
  const ixMin = axMin > bxMin ? axMin : bxMin;
  const iyMin = ayMin > byMin ? ayMin : byMin;
  const ixMax = axMax < bxMax ? axMax : bxMax;
  const iyMax = ayMax < byMax ? ayMax : byMax;
  const iw = ixMax - ixMin;
  const ih = iyMax - iyMin;
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  const areaA = Math.max(1e-6, (axMax - axMin) * (ayMax - ayMin));
  const areaB = Math.max(1e-6, (bxMax - bxMin) * (byMax - byMin));
  return inter / (areaA + areaB - inter);
}

export class LiveHazardDetector {
  // Reusable grid scratch buffers (zero per-frame heap churn)
  private gridW = 0;
  private gridH = 0;
  private redGrid = new Uint8Array(0);
  private darkGrid = new Uint8Array(0);
  private pedGrid = new Uint8Array(0);
  private visitedGrid = new Uint8Array(0);
  private bfsQueue = new Int32Array(0);

  // Cross-frame tracker state
  private nextTrackId = 1;
  private tracks: TrackState[] = [];
  private lastTimestampMs: number | null = null;

  public reset(): void {
    this.nextTrackId = 1;
    this.tracks = [];
    this.lastTimestampMs = null;
  }

  /**
   * Analyze a synchronized raw-foggy + defogged RGBA frame pair, track hazards
   * across frames, and compute Time-to-Collision (TTC) and collision risk.
   */
  public analyzePair(
    rawRgba: Uint8Array | Uint8ClampedArray | null | undefined,
    defoggedRgba: Uint8Array | Uint8ClampedArray | null | undefined,
    width: number,
    height: number,
    timestampMs: number,
    egoSpeedKmh?: number,
  ): HazardAnalysisResult {
    if (
      !rawRgba ||
      !defoggedRgba ||
      !Number.isFinite(width) ||
      !Number.isFinite(height)
    ) {
      return {
        rawHazardCount: 0,
        defoggedHazardCount: 0,
        recoveredHazardCount: 0,
        minTtcSeconds: null,
        collisionRisk: 'SAFE',
        trackedHazards: [],
      };
    }

    const w = Math.floor(width);
    const h = Math.floor(height);
    const minBytes = w * h * 4;
    if (
      w < 16 ||
      h < 16 ||
      rawRgba.length < minBytes ||
      defoggedRgba.length < minBytes
    ) {
      return {
        rawHazardCount: 0,
        defoggedHazardCount: 0,
        recoveredHazardCount: 0,
        minTtcSeconds: null,
        collisionRisk: 'SAFE',
        trackedHazards: [],
      };
    }

    const safeTimestampMs = Number.isFinite(timestampMs)
      ? timestampMs
      : (this.lastTimestampMs ?? 0);

    // Handle video loops / backward seeks cleanly without bogus TTC spikes
    if (
      this.lastTimestampMs !== null &&
      (safeTimestampMs < this.lastTimestampMs ||
        safeTimestampMs - this.lastTimestampMs > 2500)
    ) {
      this.tracks = [];
    }
    this.lastTimestampMs = safeTimestampMs;

    const cell = w >= 260 ? 4 : 2;
    this.ensureGrid(w, h, cell);

    const rawDetections = this.detectInFrame(rawRgba, w, h, cell);
    const defoggedDetections = this.detectInFrame(defoggedRgba, w, h, cell);

    // Determine which defogged detections were genuinely recovered (absent in raw fog)
    const recoveredFlags = defoggedDetections.map((d) => !this.hasMatchingRaw(d, rawDetections));

    // Update cross-frame tracks on defogged detections
    this.updateTracks(defoggedDetections, recoveredFlags, safeTimestampMs, egoSpeedKmh);

    // Emit currently active tracks (exclude tracks that have been missing > 1 frame)
    const activeTracks = this.tracks.filter((t) => t.missedFrames <= 1);
    const trackedHazards: TrackedHazard[] = activeTracks.map((t) => ({
      id: t.id,
      label: t.label,
      category: t.category,
      xMin: t.xMin,
      yMin: t.yMin,
      xMax: t.xMax,
      yMax: t.yMax,
      distanceM: Math.round(t.distanceM),
      ttcSeconds: t.ttcSeconds,
      confidence: Math.round(t.confidence * 100) / 100,
      inCorridor: t.inCorridor,
      recoveredByDefog: t.recoveredByDefog,
    }));

    // Sort most urgent hazards first (lowest TTC, then closest distance)
    trackedHazards.sort((a, b) => {
      const tA = a.ttcSeconds ?? 999;
      const tB = b.ttcSeconds ?? 999;
      if (tA !== tB) return tA - tB;
      return a.distanceM - b.distanceM;
    });

    let minTtcSeconds: number | null = null;
    for (let i = 0; i < trackedHazards.length; i++) {
      const ttc = trackedHazards[i].ttcSeconds;
      if (ttc !== null && (minTtcSeconds === null || ttc < minTtcSeconds)) {
        minTtcSeconds = ttc;
      }
    }

    const rawHazardCount = rawDetections.length;
    const defoggedHazardCount = defoggedDetections.length;
    const recoveredHazardCount = Math.max(0, defoggedHazardCount - rawHazardCount);

    const collisionRisk = this.evaluateCollisionRisk(
      minTtcSeconds,
      trackedHazards,
      defoggedHazardCount,
    );

    return {
      rawHazardCount,
      defoggedHazardCount,
      recoveredHazardCount,
      minTtcSeconds,
      collisionRisk,
      trackedHazards,
    };
  }

  private ensureGrid(w: number, h: number, cell: number): void {
    const gw = Math.ceil(w / cell);
    const gh = Math.ceil(h / cell);
    if (gw !== this.gridW || gh !== this.gridH) {
      this.gridW = gw;
      this.gridH = gh;
      const total = gw * gh;
      this.redGrid = new Uint8Array(total);
      this.darkGrid = new Uint8Array(total);
      this.pedGrid = new Uint8Array(total);
      this.visitedGrid = new Uint8Array(total);
      this.bfsQueue = new Int32Array(total);
    }
  }

  /**
   * Single-pass pixel feature accumulation + coarse-grid BFS clustering for:
   *  - Crimson brake-light vehicles
   *  - Dark unlit road obstacles / trucks
   *  - Roadside pedestrian silhouettes
   */
  private detectInFrame(
    rgba: Uint8Array | Uint8ClampedArray,
    w: number,
    h: number,
    cell: number,
  ): RawDetection[] {
    const gw = this.gridW;
    const cellShift = cell === 4 ? 2 : 1;
    const stride = w >= 260 ? 2 : 1;

    this.redGrid.fill(0);
    this.darkGrid.fill(0);
    this.pedGrid.fill(0);

    // 1. Fast road asphalt luminance baseline (strided sample inside central road trapezoid)
    const roadYMin = Math.floor(h * 0.56);
    const roadYMax = Math.floor(h * 0.88);
    let roadLumaSum = 0;
    let roadLumaCount = 0;
    const sampleStepY = Math.max(2, Math.floor((roadYMax - roadYMin) / 14));
    const sampleStepX = Math.max(2, Math.floor(w / 28));

    for (let y = roadYMin; y < roadYMax; y += sampleStepY) {
      const yNorm = y / h;
      const t = clamp((yNorm - 0.50) / 0.46, 0, 1);
      const xStart = Math.max(2, Math.floor((0.40 - 0.22 * t) * w));
      const xEnd = Math.min(w - 2, Math.floor((0.60 + 0.22 * t) * w));
      const rowOff = y * w * 4;
      for (let x = xStart; x < xEnd; x += sampleStepX) {
        const idx = rowOff + x * 4;
        roadLumaSum +=
          (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) * INV_255;
        roadLumaCount++;
      }
    }

    const meanRoadLuma = roadLumaCount > 10 ? roadLumaSum / roadLumaCount : 0;
    const canDetectDark = meanRoadLuma >= 0.22;
    const darkThresh = Math.max(0.05, meanRoadLuma - 0.17);

    // 2. Single-pass ROI scan populating redGrid, darkGrid, and pedGrid
    const yScanMin = Math.floor(h * 0.35);
    const yScanMax = Math.floor(h * 0.92);
    const xScanMin = Math.max(2, Math.floor(w * 0.04));
    const xScanMax = Math.min(w - 3, Math.floor(w * 0.96));
    const shoulderLeftX = Math.floor(w * 0.34);
    const shoulderRightX = Math.floor(w * 0.66);
    const pedYMin = Math.floor(h * 0.44);
    const pedYMax = Math.floor(h * 0.90);

    for (let y = yScanMin; y < yScanMax; y += stride) {
      const rowOff = y * w * 4;
      const gy = y >> cellShift;
      const gyOff = gy * gw;
      const inRoadBand = y >= roadYMin && y < roadYMax;
      const inPedBand = y >= pedYMin && y < pedYMax;

      let roadXStart = 0;
      let roadXEnd = 0;
      if (inRoadBand && canDetectDark) {
        const t = clamp((y / h - 0.50) / 0.46, 0, 1);
        roadXStart = Math.max(xScanMin, Math.floor((0.39 - 0.21 * t) * w));
        roadXEnd = Math.min(xScanMax, Math.floor((0.61 + 0.21 * t) * w));
      }

      for (let x = xScanMin; x < xScanMax; x += stride) {
        const idx = rowOff + x * 4;
        const r = rgba[idx] * INV_255;
        const g = rgba[idx + 1] * INV_255;
        const b = rgba[idx + 2] * INV_255;
        const gIdx = gyOff + (x >> cellShift);

        // A. Crimson brake-light / taillight saliency
        const isCrimson =
          (r > 0.50 && r - g > 0.19 && r - b > 0.21 && r > g * 1.48) ||
          (r > 0.78 && g < 0.42 && b < 0.38);
        if (isCrimson) {
          if (this.redGrid[gIdx] < 255) this.redGrid[gIdx]++;
        }

        const luma = 0.299 * r + 0.587 * g + 0.114 * b;

        // B. Dark unlit obstacle inside road corridor
        if (inRoadBand && canDetectDark && x >= roadXStart && x < roadXEnd) {
          if (luma < darkThresh) {
            if (this.darkGrid[gIdx] < 255) this.darkGrid[gIdx]++;
          }
        }

        // C. Roadside pedestrian silhouette (vertical contrast + darker silhouette on shoulders)
        if (inPedBand && (x < shoulderLeftX || x > shoulderRightX)) {
          const idxL = rowOff + (x - 2) * 4;
          const idxR = rowOff + (x + 2) * 4;
          const lumaL =
            (0.299 * rgba[idxL] + 0.587 * rgba[idxL + 1] + 0.114 * rgba[idxL + 2]) * INV_255;
          const lumaR =
            (0.299 * rgba[idxR] + 0.587 * rgba[idxR + 1] + 0.114 * rgba[idxR + 2]) * INV_255;
          const gxEdge = Math.abs(lumaR - lumaL);
          const localBg = 0.5 * (lumaL + lumaR);

          // Silhouette edge or darker human-scale figure standing out from fog/background
          if (gxEdge > 0.11 || (luma < 0.36 && localBg - luma > 0.08)) {
            if (this.pedGrid[gIdx] < 255) this.pedGrid[gIdx]++;
          }
        }
      }
    }

    const detections: RawDetection[] = [];

    // 3. Cluster brake-light vehicles
    const minRedSeed = stride === 2 ? 1 : 2;
    const minRedStrength = stride === 2 ? 2 : 4;
    const brakeBoxes = this.clusterBrakeLights(w, h, cell, minRedSeed, minRedStrength);
    for (let i = 0; i < brakeBoxes.length; i++) {
      detections.push(brakeBoxes[i]);
    }

    // 4. Cluster dark unlit obstacles (excluding boxes overlapping brake-light vehicles)
    if (canDetectDark) {
      const minDarkCell = stride === 2 ? 2 : 5;
      const obstacles = this.clusterDarkObstacles(w, h, cell, minDarkCell, detections);
      for (let i = 0; i < obstacles.length; i++) {
        detections.push(obstacles[i]);
      }
    }

    // 5. Cluster roadside pedestrians / tall vertical silhouettes
    const minPedCell = stride === 2 ? 2 : 4;
    const peds = this.clusterPedestrians(w, h, cell, minPedCell, detections);
    for (let i = 0; i < peds.length; i++) {
      detections.push(peds[i]);
    }

    return detections;
  }

  private clusterBrakeLights(
    w: number,
    h: number,
    cell: number,
    minSeed: number,
    minStrength: number,
  ): RawDetection[] {
    const gw = this.gridW;
    const gh = this.gridH;
    this.visitedGrid.fill(0);

    interface RedCluster {
      xMin: number;
      yMin: number;
      xMax: number;
      yMax: number;
      strength: number;
    }
    const clusters: RedCluster[] = [];

    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        const start = gy * gw + gx;
        if (this.redGrid[start] < minSeed || this.visitedGrid[start]) continue;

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

        const boxW = (maxGx - minGx + 1) * cell;
        const boxH = (maxGy - minGy + 1) * cell;
        if (strength >= minStrength && boxW < w * 0.35 && boxH < h * 0.32) {
          clusters.push({
            xMin: clamp((minGx * cell - cell) / w, 0, 1),
            yMin: clamp((minGy * cell - cell) / h, 0, 1),
            xMax: clamp(((maxGx + 1) * cell + cell) / w, 0, 1),
            yMax: clamp(((maxGy + 1) * cell + cell) / h, 0, 1),
            strength,
          });
        }
      }
    }

    clusters.sort((a, b) => b.strength - a.strength);

    // Pair horizontally aligned taillights into vehicle bounding boxes
    const used = new Uint8Array(clusters.length);
    const out: RawDetection[] = [];

    for (let i = 0; i < clusters.length && out.length < 5; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const a = clusters[i];
      const aCx = 0.5 * (a.xMin + a.xMax);
      const aCy = 0.5 * (a.yMin + a.yMax);

      let xMin = a.xMin;
      let yMin = a.yMin;
      let xMax = a.xMax;
      let yMax = a.yMax;
      let totalStrength = a.strength;
      let paired = false;

      for (let j = i + 1; j < clusters.length; j++) {
        if (used[j]) continue;
        const b = clusters[j];
        const bCx = 0.5 * (b.xMin + b.xMax);
        const bCy = 0.5 * (b.yMin + b.yMax);
        const dx = Math.abs(bCx - aCx);
        const dy = Math.abs(bCy - aCy);

        if (dy < 0.048 && dx > 0.024 && dx < 0.25) {
          used[j] = 1;
          xMin = Math.min(xMin, b.xMin);
          yMin = Math.min(yMin, b.yMin);
          xMax = Math.max(xMax, b.xMax);
          yMax = Math.max(yMax, b.yMax);
          totalStrength += b.strength;
          const padH = (xMax - xMin) * 0.28;
          yMin = clamp(yMin - padH * 0.7, 0.24, 0.95);
          yMax = clamp(yMax + padH * 0.55, 0.28, 0.97);
          paired = true;
          break;
        }
      }

      const cx = 0.5 * (xMin + xMax);
      const distM = estimateDistanceM(yMax);
      out.push({
        category: 'vehicle_brake',
        label: paired ? 'Vehicle (Brake Lights)' : 'Brake Light',
        xMin,
        yMin,
        xMax,
        yMax,
        distanceM: distM,
        confidence: clamp(0.56 + totalStrength / 26 + (paired ? 0.12 : 0), 0.56, 0.99),
        inCorridor: isInCentralCorridor(cx, yMax),
      });
    }

    return out;
  }

  private clusterDarkObstacles(
    w: number,
    h: number,
    cell: number,
    minCellCount: number,
    existing: RawDetection[],
  ): RawDetection[] {
    const gw = this.gridW;
    const gh = this.gridH;
    this.visitedGrid.fill(0);

    const out: RawDetection[] = [];

    for (let gy = 0; gy < gh && out.length < 3; gy++) {
      for (let gx = 0; gx < gw && out.length < 3; gx++) {
        const start = gy * gw + gx;
        if (this.darkGrid[start] < minCellCount || this.visitedGrid[start]) continue;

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
              if (!this.visitedGrid[nIdx] && this.darkGrid[nIdx] >= Math.max(1, minCellCount - 1)) {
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

        if (cells >= 6 && bw >= 0.045 && bw <= 0.36 && bh >= 0.04 && bh <= 0.30) {
          const overlaps = existing.some(
            (e) => computeIoU(xMin, yMin, xMax, yMax, e.xMin, e.yMin, e.xMax, e.yMax) > 0.15,
          );
          if (!overlaps) {
            const distM = estimateDistanceM(yMax);
            const isLargeTruck = bw >= 0.14 && bh >= 0.10;
            out.push({
              category: 'unlit_obstacle',
              label: isLargeTruck ? 'Unlit Truck / Heavy Vehicle' : 'Unlit Road Obstacle',
              xMin,
              yMin,
              xMax,
              yMax,
              distanceM: distM,
              confidence: clamp(0.52 + cells / 38, 0.52, 0.92),
              inCorridor: true,
            });
          }
        }
      }
    }

    return out;
  }

  private clusterPedestrians(
    w: number,
    h: number,
    cell: number,
    minCellCount: number,
    existing: RawDetection[],
  ): RawDetection[] {
    const gw = this.gridW;
    const gh = this.gridH;
    this.visitedGrid.fill(0);

    const out: RawDetection[] = [];

    for (let gy = 0; gy < gh && out.length < 3; gy++) {
      for (let gx = 0; gx < gw && out.length < 3; gx++) {
        const start = gy * gw + gx;
        if (this.pedGrid[start] < minCellCount || this.visitedGrid[start]) continue;

        let head = 0;
        let tail = 0;
        this.bfsQueue[tail++] = start;
        this.visitedGrid[start] = 1;

        let minGx = gx;
        let maxGx = gx;
        let minGy = gy;
        let maxGy = gy;
        let cells = 0;
        let strength = 0;

        while (head < tail) {
          const cur = this.bfsQueue[head++];
          const cx = cur % gw;
          const cy = Math.floor(cur / gw);
          cells++;
          strength += this.pedGrid[cur];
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
              if (!this.visitedGrid[nIdx] && this.pedGrid[nIdx] >= Math.max(1, minCellCount - 1)) {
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

        // Aspect ratio in pixel space: pedestrian silhouette is taller than wide
        const pxW = bw * w;
        const pxH = bh * h;
        const aspect = pxW > 1 ? pxH / pxW : 0;

        if (
          cells >= 5 &&
          aspect >= 1.35 &&
          aspect <= 4.5 &&
          bw >= 0.022 &&
          bw <= 0.13 &&
          bh >= 0.085 &&
          bh <= 0.40 &&
          yMax >= 0.52
        ) {
          const overlaps = existing.some(
            (e) => computeIoU(xMin, yMin, xMax, yMax, e.xMin, e.yMin, e.xMax, e.yMax) > 0.12,
          );
          if (!overlaps) {
            const cx = 0.5 * (xMin + xMax);
            const distM = estimateDistanceM(yMax);
            out.push({
              category: 'pedestrian',
              label: 'Roadside Pedestrian',
              xMin,
              yMin,
              xMax,
              yMax,
              distanceM: distM,
              confidence: clamp(0.48 + strength / 45, 0.48, 0.88),
              inCorridor: isInCentralCorridor(cx, yMax),
            });
          }
        }
      }
    }

    return out;
  }

  private hasMatchingRaw(det: RawDetection, rawDetections: RawDetection[]): boolean {
    const dCx = 0.5 * (det.xMin + det.xMax);
    const dCy = 0.5 * (det.yMin + det.yMax);

    for (let i = 0; i < rawDetections.length; i++) {
      const r = rawDetections[i];
      if (r.category !== det.category) continue;
      const iou = computeIoU(det.xMin, det.yMin, det.xMax, det.yMax, r.xMin, r.yMin, r.xMax, r.yMax);
      if (iou >= 0.18) return true;
      const rCx = 0.5 * (r.xMin + r.xMax);
      const rCy = 0.5 * (r.yMin + r.yMax);
      const dist = Math.hypot(dCx - rCx, dCy - rCy);
      if (dist < 0.085) return true;
    }
    return false;
  }

  /**
   * Match current detections to existing tracks via IoU + centroid proximity,
   * smooth bounding boxes, and estimate Time-to-Collision (TTC).
   */
  private updateTracks(
    detections: RawDetection[],
    recoveredFlags: boolean[],
    timestampMs: number,
    egoSpeedKmh?: number,
  ): void {
    const matchedTrackIndices = new Set<number>();
    const matchedDetIndices = new Set<number>();

    // Greedy best-score association between tracks and detections
    interface PairCandidate {
      trackIdx: number;
      detIdx: number;
      score: number;
    }
    const candidates: PairCandidate[] = [];

    for (let ti = 0; ti < this.tracks.length; ti++) {
      const tr = this.tracks[ti];
      const tCx = 0.5 * (tr.xMin + tr.xMax);
      const tCy = 0.5 * (tr.yMin + tr.yMax);

      for (let di = 0; di < detections.length; di++) {
        const det = detections[di];
        if (tr.category !== det.category) continue;

        const iou = computeIoU(
          tr.xMin,
          tr.yMin,
          tr.xMax,
          tr.yMax,
          det.xMin,
          det.yMin,
          det.xMax,
          det.yMax,
        );
        const dCx = 0.5 * (det.xMin + det.xMax);
        const dCy = 0.5 * (det.yMin + det.yMax);
        const centroidDist = Math.hypot(tCx - dCx, tCy - dCy);

        if (iou >= 0.15 || centroidDist <= 0.11) {
          const score = iou * 1.4 + Math.max(0, 1 - centroidDist / 0.11) * 0.6;
          candidates.push({ trackIdx: ti, detIdx: di, score });
        }
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    for (let i = 0; i < candidates.length; i++) {
      const { trackIdx, detIdx } = candidates[i];
      if (matchedTrackIndices.has(trackIdx) || matchedDetIndices.has(detIdx)) continue;
      matchedTrackIndices.add(trackIdx);
      matchedDetIndices.add(detIdx);

      const tr = this.tracks[trackIdx];
      const det = detections[detIdx];
      const dtSec = (timestampMs - tr.lastSeenMs) / 1000;

      // EMA-smooth bounding box to stabilize optical expansion derivative
      const alphaBox = 0.42;
      const prevScale = tr.scale;
      const prevDist = tr.distanceM;

      tr.xMin += alphaBox * (det.xMin - tr.xMin);
      tr.yMin += alphaBox * (det.yMin - tr.yMin);
      tr.xMax += alphaBox * (det.xMax - tr.xMax);
      tr.yMax += alphaBox * (det.yMax - tr.yMax);
      tr.distanceM += alphaBox * (det.distanceM - tr.distanceM);
      tr.confidence = 0.6 * tr.confidence + 0.4 * det.confidence;
      tr.label = det.label;
      tr.inCorridor = det.inCorridor;
      tr.recoveredByDefog = recoveredFlags[detIdx];
      tr.framesMatched++;
      tr.missedFrames = 0;
      tr.lastSeenMs = timestampMs;

      const newScale = Math.sqrt(
        Math.max(1e-6, (tr.xMax - tr.xMin) * (tr.yMax - tr.yMin)),
      );
      tr.scale = newScale;

      if (dtSec > 0.015 && dtSec < 1.5) {
        const instScaleRate = (newScale - prevScale) / dtSec;
        const instClosingSpeed = (prevDist - tr.distanceM) / dtSec;
        const alphaRate = 0.30;
        tr.scaleRatePerSec =
          tr.framesMatched <= 2
            ? instScaleRate
            : tr.scaleRatePerSec + alphaRate * (instScaleRate - tr.scaleRatePerSec);
        tr.closingSpeedMps =
          tr.framesMatched <= 2
            ? instClosingSpeed
            : tr.closingSpeedMps + alphaRate * (instClosingSpeed - tr.closingSpeedMps);
      }

      tr.ttcSeconds = this.computeTtcSeconds(tr, egoSpeedKmh);
    }

    // Age unmatched tracks and prune stale ones
    for (let ti = this.tracks.length - 1; ti >= 0; ti--) {
      if (matchedTrackIndices.has(ti)) continue;
      const tr = this.tracks[ti];
      tr.missedFrames++;
      tr.confidence *= 0.85;
      if (tr.missedFrames > 2 || timestampMs - tr.lastSeenMs > 450) {
        this.tracks.splice(ti, 1);
      }
    }

    // Spawn new tracks for unmatched detections
    for (let di = 0; di < detections.length; di++) {
      if (matchedDetIndices.has(di)) continue;
      const det = detections[di];
      const scale = Math.sqrt(Math.max(1e-6, (det.xMax - det.xMin) * (det.yMax - det.yMin)));
      const newTrack: TrackState = {
        id: this.nextTrackId++,
        category: det.category,
        label: det.label,
        xMin: det.xMin,
        yMin: det.yMin,
        xMax: det.xMax,
        yMax: det.yMax,
        distanceM: det.distanceM,
        confidence: det.confidence,
        inCorridor: det.inCorridor,
        recoveredByDefog: recoveredFlags[di],
        scale,
        scaleRatePerSec: 0,
        closingSpeedMps: 0,
        ttcSeconds: null,
        lastSeenMs: timestampMs,
        framesMatched: 1,
        missedFrames: 0,
      };
      newTrack.ttcSeconds = this.computeTtcSeconds(newTrack, egoSpeedKmh);
      this.tracks.push(newTrack);
    }
  }

  /**
   * Estimate Time-to-Collision (seconds) from:
   *  1. Optical bounding-box expansion rate: TTC = scale / (dScale/dt)
   *  2. Estimated range closing rate: TTC = distanceM / (-dDistance/dt)
   *  3. Optional ego vehicle speed kinematics for stationary/in-corridor hazards
   */
  private computeTtcSeconds(track: TrackState, egoSpeedKmh?: number): number | null {
    let opticalTtc: number | null = null;
    if (track.framesMatched >= 2 && track.scaleRatePerSec > 0.004) {
      const rawTtc = track.scale / track.scaleRatePerSec;
      if (rawTtc > 0 && rawTtc <= 15) {
        opticalTtc = rawTtc;
      }
    }

    let rangeTtc: number | null = null;
    if (track.framesMatched >= 2 && track.closingSpeedMps > 0.8) {
      const rawTtc = track.distanceM / track.closingSpeedMps;
      if (rawTtc > 0 && rawTtc <= 15) {
        rangeTtc = rawTtc;
      }
    }

    let kinematicTtc: number | null = null;
    if (egoSpeedKmh !== undefined && egoSpeedKmh > 5) {
      const egoMps = egoSpeedKmh / 3.6;
      // Stationary obstacles/pedestrians close at full ego speed; lead vehicles at conservative 55% delta
      const effectiveClosingMps =
        track.category === 'vehicle_brake' ? egoMps * 0.55 : egoMps;
      if (track.inCorridor || track.distanceM < 35) {
        const rawTtc = track.distanceM / effectiveClosingMps;
        if (rawTtc > 0 && rawTtc <= 15) {
          kinematicTtc = rawTtc;
        }
      }
    }

    // Fuse visual expansion + range rate when available, falling back to ego kinematics
    let fused: number | null = null;
    if (opticalTtc !== null && rangeTtc !== null) {
      fused = 0.65 * opticalTtc + 0.35 * rangeTtc;
    } else if (opticalTtc !== null) {
      fused = opticalTtc;
    } else if (rangeTtc !== null) {
      fused = rangeTtc;
    }

    if (fused !== null && kinematicTtc !== null) {
      fused = Math.min(fused, 0.7 * fused + 0.3 * kinematicTtc);
    } else if (fused === null) {
      fused = kinematicTtc;
    }

    if (fused === null || !Number.isFinite(fused) || fused > 15) {
      return null;
    }
    return Math.round(clamp(fused, 0.3, 15.0) * 10) / 10;
  }

  private evaluateCollisionRisk(
    minTtcSeconds: number | null,
    hazards: TrackedHazard[],
    defoggedHazardCount: number,
  ): CollisionRisk {
    const imminentCorridorHazard = hazards.some((h) => h.inCorridor && h.distanceM <= 14);
    if ((minTtcSeconds !== null && minTtcSeconds <= 2.5) || imminentCorridorHazard) {
      return 'CRITICAL';
    }

    const nearCorridorHazard = hazards.some((h) => h.inCorridor && h.distanceM <= 32);
    if (
      (minTtcSeconds !== null && minTtcSeconds <= 5.5) ||
      nearCorridorHazard ||
      defoggedHazardCount >= 2
    ) {
      return 'CAUTION';
    }

    return 'SAFE';
  }
}
