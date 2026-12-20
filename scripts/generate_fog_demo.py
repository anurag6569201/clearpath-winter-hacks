#!/usr/bin/env python3
"""
ClearPath AI — Physics-Accurate Koschmieder Foggy Highway Demo Generator

Generates two realistic 1280x720 @ 30fps bundled MP4 clips (< 4 MB each, yuv420p, +faststart):
  1. frontend/public/demos/dense-morning-fog.mp4
     Yamuna Expressway / NH-44 winter dawn whiteout (V: ~72m -> ~30m -> ~72m)
     with textured 3D perspective asphalt, dashed white & double-yellow lanes,
     NHAI green gantry sign, cargo truck, braking SUV with crimson taillights, and drifting fog.
  2. frontend/public/demos/night-fog-headlights.mp4
     Winter night foggy expressway with wet-asphalt reflections, sodium streetlights,
     braking vehicle ahead (crimson brake lights + hazard blinkers), and blinding oncoming
     cool-white LED high beams with Mie backscatter halos (showcases Night Glare-Safe Amber Mode).

Usage:
  uv run --python 3.12 --with opencv-python-headless --with numpy scripts/generate_fog_demo.py
"""

from __future__ import annotations

import math
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np

W, H = 1280, 720
FPS = 30
DURATION_SEC = 13
NUM_FRAMES = FPS * DURATION_SEC

# Camera parameters matching TelemetryMetrics.ts flat-road Koschmieder model:
#   d(y_img) = 1.45 / (y_img - 0.46) -> fy = H = 720, H_cam = 1.45 m, v_h = 0.46
HORIZON_NORM = 0.46
HORIZON_Y = int(round(H * HORIZON_NORM))  # 331 px
CX = W * 0.5
FX = 740.0
FY = float(H)  # 720.0 -> FY * H_CAM / H == 1.45 exactly!
H_CAM = 1.45

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "frontend" / "public" / "demos"
FFMPEG_BIN = "/opt/homebrew/bin/ffmpeg"


def project_3d(x: float, y: float, z: float) -> tuple[float, float]:
    """Project world (X lateral m, Y height m, Z forward m) to pixel (u, v)."""
    inv_z = 1.0 / max(z, 0.5)
    u = CX + FX * x * inv_z
    v = HORIZON_Y + FY * (H_CAM - y) * inv_z
    return u, v


def make_asphalt_tile(size: int = 256, seed: int = 42) -> np.ndarray:
    """Create a seamless multi-octave asphalt grain texture in [-1, 1]."""
    rng = np.random.default_rng(seed)
    fine = rng.standard_normal((size, size)).astype(np.float32)
    med = cv2.GaussianBlur(fine, (0, 0), 2.2)
    coarse = cv2.GaussianBlur(fine, (0, 0), 7.5)
    tex = 0.45 * fine + 0.35 * med + 0.20 * coarse
    tex = tex / (np.std(tex) + 1e-6)
    return np.clip(tex * 0.35, -1.0, 1.0)


def make_fog_noise_field(h: int, w: int, seed: int = 7) -> np.ndarray:
    """Precompute seamlessly tileable 2D periodic harmonic fBm fog field in [0, 1] (zero wrap seams)."""
    rng = np.random.default_rng(seed)
    yy = np.linspace(0.0, 2.0 * math.pi, h, endpoint=False, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 2.0 * math.pi, w, endpoint=False, dtype=np.float32)[None, :]
    acc = np.zeros((h, w), dtype=np.float32)
    harmonics = [
        (1, 1, 0.34),
        (2, 1, 0.24),
        (3, 2, 0.18),
        (5, 3, 0.13),
        (8, 5, 0.08),
        (13, 7, 0.05),
    ]
    for kx, ky, amp in harmonics:
        p1 = float(rng.uniform(0.0, 2.0 * math.pi))
        p2 = float(rng.uniform(0.0, 2.0 * math.pi))
        acc += amp * np.sin(kx * xx + ky * yy + p1) * np.cos(ky * yy - (kx - 1) * xx + p2)
    acc = (acc - acc.min()) / (acc.max() - acc.min() + 1e-6)
    return acc.astype(np.float32)


def precompute_ground_grid() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Precompute world (X, Z) and vertical row mask for every pixel below horizon."""
    ys = np.arange(HORIZON_Y + 1, H, dtype=np.float32)[:, None]
    xs = np.arange(W, dtype=np.float32)[None, :]
    dy = np.maximum(ys - HORIZON_Y, 1.0)
    z_ground = (FY * H_CAM) / dy  # shape (H_g, 1)
    x_ground = ((xs - CX) / FX) * z_ground  # shape (H_g, W)
    z_full = np.broadcast_to(z_ground, x_ground.shape).copy()
    return x_ground, z_full, dy


def render_ground_plane(
    x_world: np.ndarray,
    z_world: np.ndarray,
    travel_m: float,
    asphalt_tile: np.ndarray,
    night: bool,
) -> np.ndarray:
    """Render vectorized, perspective-accurate textured expressway asphalt & markings."""
    hg, wg = x_world.shape
    z_scroll = z_world + travel_m

    # World-space tileable asphalt grain lookup
    tile_sz = asphalt_tile.shape[0]
    tx = (np.floor(x_world * 18.0).astype(np.int32)) & (tile_sz - 1)
    tz = (np.floor(z_scroll * 14.0).astype(np.int32)) & (tile_sz - 1)
    grain = asphalt_tile[tz, tx]
    # Attenuate high-frequency grain smoothly with distance (mimics mipmapping)
    dist_fade = np.clip(18.0 / (z_world + 8.0), 0.12, 1.0)
    grain_att = grain * dist_fade

    # Road geometry: 3 lanes going forward (X in [-5.4, +5.4]), median barrier at -5.7..-6.6,
    # opposite carriageway left of -6.6, grassy/earth shoulders beyond +6.2
    on_road = (x_world >= -5.6) & (x_world <= 5.8)
    on_opp_road = (x_world >= -14.2) & (x_world <= -6.8)
    on_median = (x_world > -6.8) & (x_world < -5.6)

    if not night:
        # Daytime weathered Indian expressway asphalt (RGB float [0..1])
        base_r = np.full((hg, wg), 0.23, dtype=np.float32)
        base_g = np.full((hg, wg), 0.24, dtype=np.float32)
        base_b = np.full((hg, wg), 0.26, dtype=np.float32)

        # Shoulder earth / winter dry grass outside road
        shoulder = ~(on_road | on_opp_road | on_median)
        base_r[shoulder] = 0.26
        base_g[shoulder] = 0.30
        base_b[shoulder] = 0.21

        # Concrete median strip
        base_r[on_median] = 0.45
        base_g[on_median] = 0.45
        base_b[on_median] = 0.43
    else:
        # Night wet dark asphalt with subtle moonlight/headlight ambient base
        base_r = np.full((hg, wg), 0.065, dtype=np.float32)
        base_g = np.full((hg, wg), 0.075, dtype=np.float32)
        base_b = np.full((hg, wg), 0.095, dtype=np.float32)

        shoulder = ~(on_road | on_opp_road | on_median)
        base_r[shoulder] = 0.045
        base_g[shoulder] = 0.055
        base_b[shoulder] = 0.050

        base_r[on_median] = 0.14
        base_g[on_median] = 0.14
        base_b[on_median] = 0.15

    # Twin dark tire wear tracks in each forward lane (centers at -3.6, 0.0, +3.6)
    tire_mask = np.zeros((hg, wg), dtype=np.float32)
    for lane_c in (-3.6, 0.0, 3.6):
        tire_mask += np.exp(-((x_world - (lane_c - 0.82)) / 0.36) ** 2)
        tire_mask += np.exp(-((x_world - (lane_c + 0.82)) / 0.36) ** 2)
    tire_mask *= on_road.astype(np.float32)

    g_amp = 0.055 if not night else 0.025
    tire_dark = 0.042 if not night else 0.015
    r = base_r + grain_att * g_amp - tire_mask * tire_dark
    g = base_g + grain_att * g_amp - tire_mask * tire_dark
    b = base_b + grain_att * g_amp - tire_mask * tire_dark

    # Crisp perspective-anti-aliased lane markings
    # Width scales gently at far Z so lines remain 1-2px crisp instead of aliasing out
    min_half_w = np.maximum(0.085, 0.0018 * z_world)
    dash_on = (np.mod(z_scroll, 9.0) < 3.8).astype(np.float32)

    # Dashed white ego lane lines at X = -1.8m and X = +1.8m
    w_left = np.clip(1.0 - np.abs(x_world + 1.8) / min_half_w, 0.0, 1.0) * dash_on
    w_right = np.clip(1.0 - np.abs(x_world - 1.8) / min_half_w, 0.0, 1.0) * dash_on
    # Solid white outer shoulder edge at X = +5.35m
    w_edge = np.clip(1.0 - np.abs(x_world - 5.35) / (min_half_w * 1.15), 0.0, 1.0)
    white_paint = np.clip(w_left + w_right + w_edge, 0.0, 1.0)

    # Double continuous yellow median lines at X = -5.25m and -5.48m
    y_l1 = np.clip(1.0 - np.abs(x_world + 5.20) / (min_half_w * 0.9), 0.0, 1.0)
    y_l2 = np.clip(1.0 - np.abs(x_world + 5.44) / (min_half_w * 0.9), 0.0, 1.0)
    yellow_paint = np.clip(y_l1 + y_l2, 0.0, 1.0)

    # Alternating yellow/black concrete jersey barrier blocks along median
    chevron_phase = (np.mod(z_scroll, 3.0) < 1.5).astype(np.float32)
    barrier_band = ((x_world > -6.15) & (x_world < -5.65)).astype(np.float32)

    if not night:
        wp_r, wp_g, wp_b = 0.92, 0.93, 0.92
        yp_r, yp_g, yp_b = 0.93, 0.74, 0.14
    else:
        wp_r, wp_g, wp_b = 0.62, 0.65, 0.68
        yp_r, yp_g, yp_b = 0.78, 0.58, 0.10

    r = r * (1.0 - white_paint) + wp_r * white_paint
    g = g * (1.0 - white_paint) + wp_g * white_paint
    b = b * (1.0 - white_paint) + wp_b * white_paint

    r = r * (1.0 - yellow_paint) + yp_r * yellow_paint
    g = g * (1.0 - yellow_paint) + yp_g * yellow_paint
    b = b * (1.0 - yellow_paint) + yp_b * yellow_paint

    # Median chevron paint
    b_yel = barrier_band * chevron_phase * 0.65
    b_blk = barrier_band * (1.0 - chevron_phase) * 0.55
    r = r * (1.0 - b_yel - b_blk) + (0.85 if not night else 0.40) * b_yel + 0.06 * b_blk
    g = g * (1.0 - b_yel - b_blk) + (0.68 if not night else 0.30) * b_yel + 0.06 * b_blk
    b = b * (1.0 - b_yel - b_blk) + (0.12 if not night else 0.06) * b_yel + 0.07 * b_blk

    # Night ego low-beam headlight illumination pool on the asphalt
    if night:
        beam_l = np.exp(-((x_world + 0.85) / (0.17 * z_world + 0.9)) ** 2)
        beam_r = np.exp(-((x_world - 0.85) / (0.17 * z_world + 0.9)) ** 2)
        beam_z = np.exp(-z_world / 26.0) * np.clip((z_world - 2.2) / 3.5, 0.0, 1.0)
        headlight_pool = np.clip((beam_l + beam_r) * beam_z * 1.15, 0.0, 1.4)
        # Headlight beam illuminates asphalt and retro-reflective lane paint strongly!
        retro = 1.0 + 1.35 * (white_paint + yellow_paint)
        r += headlight_pool * 0.28 * retro
        g += headlight_pool * 0.27 * retro
        b += headlight_pool * 0.22 * retro

        # Glowing amber/white reflective cat's-eye road studs along lanes
        stud_z = np.abs(np.mod(z_scroll + 4.5, 9.0) - 4.5) < 0.22
        stud_x = (np.abs(x_world + 1.8) < 0.14) | (np.abs(x_world - 1.8) < 0.14)
        studs = (stud_z & stud_x & (z_world < 55.0)).astype(np.float32)
        stud_fade = np.clip(1.0 - z_world / 55.0, 0.0, 1.0) * studs
        r += stud_fade * 0.95
        g += stud_fade * 0.72
        b += stud_fade * 0.25

    ground = np.stack([r, g, b], axis=-1)
    return np.clip(ground, 0.0, 1.0)


def draw_additive_glow(
    img: np.ndarray,
    cx: float,
    cy: float,
    radius: float,
    color_rgb: tuple[float, float, float],
    intensity: float,
    aspect_x: float = 1.0,
) -> None:
    """Fast local radial Mie glow with smooth zero-cutoff window (zero rectangular box seams)."""
    rad_x = max(2, int(round(radius * aspect_x)))
    rad_y = max(2, int(round(radius)))
    span_x = int(math.ceil(rad_x * 3.6))
    span_y = int(math.ceil(rad_y * 3.6))
    x0 = max(0, int(cx) - span_x)
    x1 = min(img.shape[1], int(cx) + span_x + 1)
    y0 = max(0, int(cy) - span_y)
    y1 = min(img.shape[0], int(cy) + span_y + 1)
    if x1 <= x0 or y1 <= y0:
        return

    yy, xx = np.mgrid[y0:y1, x0:x1]
    dx = (xx - cx) / max(radius * aspect_x, 1.0)
    dy = (yy - cy) / max(radius, 1.0)
    r2 = dx * dx + dy * dy
    r = np.sqrt(r2)
    # Smooth window reaching exact 0.0 before bounding box edge
    window = np.clip(1.0 - (r / 3.5) ** 2, 0.0, 1.0) ** 2
    glow = (0.72 * np.exp(-r2 * 1.6) + 0.28 * np.exp(-r2 * 0.38)) * window * intensity
    img[y0:y1, x0:x1, 0] += glow * color_rgb[0]
    img[y0:y1, x0:x1, 1] += glow * color_rgb[1]
    img[y0:y1, x0:x1, 2] += glow * color_rgb[2]


def fill_rect_depth(
    img: np.ndarray,
    depth: np.ndarray,
    x0: int,
    y0: int,
    x1: int,
    y1: int,
    z_val: float,
    color_rgb: tuple[float, float, float],
) -> None:
    """Draw a filled rectangle and update per-pixel depth buffer."""
    ix0, ix1 = max(0, min(x0, x1)), min(W, max(x0, x1))
    iy0, iy1 = max(0, min(y0, y1)), min(H, max(y0, y1))
    if ix1 <= ix0 or iy1 <= iy0:
        return
    img[iy0:iy1, ix0:ix1] = color_rgb
    depth[iy0:iy1, ix0:ix1] = np.minimum(depth[iy0:iy1, ix0:ix1], z_val)


def draw_roadside_trees_and_poles(
    img: np.ndarray,
    depth: np.ndarray,
    travel_m: float,
    night: bool,
) -> None:
    """Render organic winter highway treeline silhouettes, steel guardrails, and lamp poles."""
    # 0. Continuous distant horizon treeline band (subtle organic winter silhouette)
    xs_h = np.arange(W, dtype=np.float32)
    ridge = (
        18.0
        + 11.0 * np.sin(xs_h * 0.017 + travel_m * 0.015)
        + 7.0 * np.sin(xs_h * 0.043 - travel_m * 0.008)
        + 4.0 * np.cos(xs_h * 0.11 + 1.3)
    )
    ridge_col = (0.20, 0.25, 0.22) if not night else (0.045, 0.055, 0.068)
    for x_px in range(0, W, 2):
        # Leave road center vanishing opening clear
        if abs(x_px - CX) < 95:
            continue
        top_y = max(0, HORIZON_Y - int(ridge[x_px]))
        img[top_y : HORIZON_Y + 1, x_px : x_px + 2] = ridge_col
        depth[top_y : HORIZON_Y + 1, x_px : x_px + 2] = np.minimum(
            depth[top_y : HORIZON_Y + 1, x_px : x_px + 2], 125.0
        )

    # 1. Organic tapered winter eucalyptus / acacia trees along expressway embankments
    spacing = 17.0
    first_idx = int(math.floor(travel_m / spacing))
    for i in range(first_idx + 11, first_idx, -1):
        z = i * spacing - travel_m
        if z < 5.5 or z > 145.0:
            continue
        for side_x, seed_off in ((11.2, 1), (15.8, 3), (-18.2, 7)):
            jitter = math.sin(i * 1.9 + seed_off) * 1.6
            x_pos = side_x + jitter
            tree_h = 7.2 + ((i * 7 + seed_off) % 4) * 1.1
            u_base, v_base = project_3d(x_pos, 0.0, z)
            _, v_top = project_3d(x_pos, tree_h, z)
            if u_base < -140 or u_base > W + 140:
                continue

            trunk_w = max(1, int(FX * 0.24 / z))
            trunk_col = (0.15, 0.13, 0.11) if not night else (0.035, 0.038, 0.045)
            fill_rect_depth(
                img,
                depth,
                int(u_base - trunk_w * 0.5),
                int(v_top + (v_base - v_top) * 0.35),
                int(u_base + trunk_w * 0.5),
                int(v_base),
                z,
                trunk_col,
            )

            # Organic multi-cluster irregular canopy (7 asymmetric shaded foliage clusters)
            canopy_h = max(8.0, (v_base - v_top) * 0.68)
            canopy_w = max(6.0, canopy_h * 0.62)
            cy0 = v_top + canopy_h * 0.48
            dark_leaf = (0.10, 0.16, 0.11) if not night else (0.028, 0.042, 0.038)
            mid_leaf = (0.15, 0.22, 0.15) if not night else (0.038, 0.056, 0.050)
            puffs = [
                (0.0, -0.34, 0.36, 0.34, mid_leaf),
                (-0.34, -0.10, 0.35, 0.30, dark_leaf),
                (0.32, -0.12, 0.34, 0.29, mid_leaf),
                (-0.44, 0.16, 0.33, 0.26, dark_leaf),
                (0.40, 0.14, 0.34, 0.27, dark_leaf),
                (0.04, 0.05, 0.42, 0.34, mid_leaf),
                (-0.14, 0.22, 0.36, 0.25, dark_leaf),
            ]
            mask = np.zeros((H, W), dtype=np.uint8)
            for ox, oy, rx_f, ry_f, col in puffs:
                px = int(u_base + ox * canopy_w + math.sin(i + ox * 5) * canopy_w * 0.08)
                py = int(cy0 + oy * canopy_h)
                ax = max(2, int(rx_f * canopy_w))
                ay = max(2, int(ry_f * canopy_h))
                cv2.ellipse(img, (px, py), (ax, ay), 0, 0, 360, col, -1, cv2.LINE_AA)
                cv2.ellipse(mask, (px, py), (ax, ay), 0, 0, 360, 255, -1)
            depth[mask > 127] = np.minimum(depth[mask > 127], z)

    # 1b. W-beam metal highway crash guardrail along right shoulder (X = +6.5m)
    rail_col = (0.58, 0.61, 0.63) if not night else (0.20, 0.22, 0.25)
    u_r_far, v_r_far = project_3d(6.5, 0.68, 95.0)
    u_r_near, v_r_near = project_3d(6.5, 0.68, 3.8)
    cv2.line(img, (int(u_r_far), int(v_r_far)), (int(u_r_near), int(v_r_near)), rail_col, 3, cv2.LINE_AA)
    u_m_far, v_m_far = project_3d(-5.85, 0.82, 95.0)
    u_m_near, v_m_near = project_3d(-5.85, 0.82, 3.8)
    cv2.line(img, (int(u_m_far), int(v_m_far)), (int(u_m_near), int(v_m_near)), rail_col, 3, cv2.LINE_AA)

    # 2. Highway lamp poles along concrete median (X = -6.2m) every 32m
    pole_spacing = 32.0
    p0 = int(math.floor(travel_m / pole_spacing))
    for i in range(p0 + 6, p0, -1):
        z = i * pole_spacing - travel_m
        if z < 4.5 or z > 150.0:
            continue
        u_b, v_b = project_3d(-6.2, 0.0, z)
        u_t, v_t = project_3d(-6.2, 8.6, z)
        u_arm, v_arm = project_3d(-4.5, 8.8, z)
        pole_w = max(2, int(FX * 0.16 / z))
        p_col = (0.32, 0.34, 0.36) if not night else (0.14, 0.15, 0.17)
        fill_rect_depth(
            img,
            depth,
            int(u_b - pole_w * 0.5),
            int(v_t),
            int(u_b + pole_w * 0.5),
            int(v_b),
            z,
            p_col,
        )
        # Cantilever arm
        cv2.line(
            img,
            (int(u_t), int(v_t)),
            (int(u_arm), int(v_arm)),
            p_col,
            max(1, pole_w),
            cv2.LINE_AA,
        )
        # Sodium-amber streetlight head (glows softly at night!)
        lamp_r = max(2, int(FX * 0.22 / z))
        if night:
            cv2.circle(
                img,
                (int(u_arm), int(v_arm)),
                lamp_r,
                (1.0, 0.84, 0.45),
                -1,
                cv2.LINE_AA,
            )
            draw_additive_glow(
                img,
                u_arm,
                v_arm,
                radius=max(10.0, 420.0 / z),
                color_rgb=(1.0, 0.68, 0.26),
                intensity=0.52 * min(1.0, 35.0 / z),
            )

    # 3. Red/white reflective delineator bollards along right shoulder (X = +6.1m)
    post_spacing = 14.0
    b0 = int(math.floor(travel_m / post_spacing))
    for i in range(b0 + 9, b0, -1):
        z = i * post_spacing - travel_m
        if z < 4.0 or z > 95.0:
            continue
        u_b, v_b = project_3d(6.05, 0.0, z)
        _, v_t = project_3d(6.05, 1.05, z)
        pw = max(2, int(FX * 0.14 / z))
        fill_rect_depth(
            img,
            depth,
            int(u_b - pw * 0.5),
            int(v_t),
            int(u_b + pw * 0.5),
            int(v_b),
            z,
            (0.86, 0.88, 0.90) if not night else (0.45, 0.47, 0.50),
        )
        # Red reflective collar near top
        h_post = max(2, int(v_b - v_t))
        fill_rect_depth(
            img,
            depth,
            int(u_b - pw * 0.6),
            int(v_t + h_post * 0.15),
            int(u_b + pw * 0.6),
            int(v_t + h_post * 0.42),
            z,
            (0.92, 0.14, 0.12),
        )


def draw_nhai_gantry(
    img: np.ndarray,
    depth: np.ndarray,
    z: float,
    night: bool,
) -> None:
    """Draw an authentic overhead Indian NHAI green expressway gantry sign."""
    if z < 8.5 or z > 120.0:
        return

    # Pillars on left median (-6.3m) and right shoulder (+6.6m)
    u_l, v_lb = project_3d(-6.3, 0.0, z)
    _, v_lt = project_3d(-6.3, 6.4, z)
    u_r, v_rb = project_3d(6.6, 0.0, z)
    _, v_rt = project_3d(6.6, 6.4, z)
    pw = max(3, int(FX * 0.34 / z))
    steel = (0.42, 0.45, 0.48) if not night else (0.14, 0.16, 0.18)

    fill_rect_depth(img, depth, int(u_l - pw), int(v_lt), int(u_l + pw), int(v_lb), z, steel)
    fill_rect_depth(img, depth, int(u_r - pw), int(v_rt), int(u_r + pw), int(v_rb), z, steel)
    # Cross truss beam
    beam_h = max(3, int(FX * 0.38 / z))
    fill_rect_depth(img, depth, int(u_l), int(v_lt), int(u_r), int(v_lt + beam_h), z, steel)

    # Green NHAI sign board suspended over ego + adjacent lanes (X in [-3.4, +3.4], Y in [4.7, 6.8])
    su0, sv0 = project_3d(-3.3, 6.85, z)
    su1, sv1 = project_3d(3.3, 4.75, z)
    x0, y0, x1, y1 = int(su0), int(sv0), int(su1), int(sv1)
    if x1 - x0 < 18 or y1 - y0 < 8:
        return

    green = (0.04, 0.37, 0.21) if not night else (0.03, 0.24, 0.14)
    border = (0.94, 0.96, 0.95) if not night else (0.68, 0.72, 0.70)
    fill_rect_depth(img, depth, x0, y0, x1, y1, z, green)

    thick = max(1, int((y1 - y0) * 0.06))
    cv2.rectangle(img, (x0 + 2, y0 + 2), (x1 - 2, y1 - 2), border, thick, cv2.LINE_AA)

    # Render crisp text onto sign using uint8 local patch (required by OpenCV 5 putText)
    ix0, ix1 = max(0, x0), min(W, x1)
    iy0, iy1 = max(0, y0), min(H, y1)
    bw = ix1 - ix0
    bh = iy1 - iy0
    if bw >= 55 and bh >= 16:
        panel = np.clip(img[iy0:iy1, ix0:ix1] * 255.0, 0, 255).astype(np.uint8)
        border_u8 = tuple(int(c * 255) for c in border)
        yellow_u8 = (250, 209, 41) if not night else (217, 173, 36)
        scale1 = (x1 - x0) / 530.0
        t1 = max(1, int(round(scale1 * 2.1)))
        ox = x0 - ix0
        oy = y0 - iy0
        full_bw = x1 - x0
        full_bh = y1 - y0
        cv2.putText(
            panel,
            "YAMUNA EXPWY  AGRA 142km",
            (ox + int(full_bw * 0.05), oy + int(full_bh * 0.44)),
            cv2.FONT_HERSHEY_SIMPLEX,
            scale1,
            border_u8,
            t1,
            cv2.LINE_AA,
        )
        cv2.putText(
            panel,
            "FOG ZONE - MAX 40 km/h",
            (ox + int(full_bw * 0.11), oy + int(full_bh * 0.80)),
            cv2.FONT_HERSHEY_SIMPLEX,
            scale1 * 0.86,
            yellow_u8,
            max(1, t1 - 1),
            cv2.LINE_AA,
        )
        img[iy0:iy1, ix0:ix1] = panel.astype(np.float32) * (1.0 / 255.0)


def draw_suv_rear(
    img: np.ndarray,
    depth: np.ndarray,
    x_center: float,
    z: float,
    body_rgb: tuple[float, float, float],
    braking: bool,
    hazard_on: bool,
    night: bool,
) -> None:
    """Render a detailed, shaded 3D rear view of an SUV with realistic crimson brake lights."""
    if z < 4.5 or z > 110.0:
        return

    half_w = 0.96
    u_l, v_bot = project_3d(x_center - half_w, 0.0, z)
    u_r, _ = project_3d(x_center + half_w, 0.0, z)
    _, v_top = project_3d(x_center, 1.72, z)

    x0, x1 = int(u_l), int(u_r)
    y0, y1 = int(v_top), int(v_bot)
    bw = x1 - x0
    bh = y1 - y0
    if bw < 6 or bh < 6:
        return

    # Ground shadow directly beneath vehicle
    sh_y0 = y1 - max(2, int(bh * 0.06))
    sh_y1 = y1 + max(2, int(bh * 0.07))
    ix0, ix1 = max(0, x0 - int(bw * 0.08)), min(W, x1 + int(bw * 0.08))
    iy0, iy1 = max(0, sh_y0), min(H, sh_y1)
    if ix1 > ix0 and iy1 > iy0:
        img[iy0:iy1, ix0:ix1] *= 0.35

    # Rear tires
    tire_w = max(2, int(bw * 0.17))
    tire_h = max(3, int(bh * 0.24))
    tire_col = (0.06, 0.06, 0.07)
    fill_rect_depth(img, depth, x0 + int(bw * 0.03), y1 - tire_h, x0 + int(bw * 0.03) + tire_w, y1, z, tire_col)
    fill_rect_depth(img, depth, x1 - int(bw * 0.03) - tire_w, y1 - tire_h, x1 - int(bw * 0.03), y1, z, tire_col)

    # Lower bumper & tailgate body (subtle vertical metallic shading)
    body_top = y0 + int(bh * 0.38)
    body_bot = y1 - int(bh * 0.12)
    b_scale = 1.0 if not night else 0.42
    bc = (body_rgb[0] * b_scale, body_rgb[1] * b_scale, body_rgb[2] * b_scale)
    fill_rect_depth(img, depth, x0, body_top, x1, body_bot, z, bc)

    # Dark lower bumper valance
    fill_rect_depth(
        img,
        depth,
        x0 + 1,
        body_bot - max(2, int(bh * 0.13)),
        x1 - 1,
        body_bot,
        z,
        (0.09, 0.10, 0.11),
    )

    # Tapered upper cabin / greenhouse (trapezoid)
    cab_inset = int(bw * 0.11)
    pts_cab = np.array(
        [
            [x0 + cab_inset, y0],
            [x1 - cab_inset, y0],
            [x1 - int(bw * 0.02), body_top + 2],
            [x0 + int(bw * 0.02), body_top + 2],
        ],
        dtype=np.int32,
    )
    mask_cab = np.zeros((H, W), dtype=np.uint8)
    cv2.fillPoly(mask_cab, [pts_cab], 255)
    m_c = mask_cab > 127
    img[m_c] = (bc[0] * 1.12, bc[1] * 1.12, bc[2] * 1.14)
    depth[m_c] = np.minimum(depth[m_c], z)

    # Tinted rear windshield
    win_inset = int(bw * 0.16)
    pts_win = np.array(
        [
            [x0 + win_inset, y0 + max(2, int(bh * 0.06))],
            [x1 - win_inset, y0 + max(2, int(bh * 0.06))],
            [x1 - int(bw * 0.09), body_top - max(1, int(bh * 0.03))],
            [x0 + int(bw * 0.09), body_top - max(1, int(bh * 0.03))],
        ],
        dtype=np.int32,
    )
    win_col = (0.14, 0.18, 0.22) if not night else (0.04, 0.05, 0.07)
    cv2.fillPoly(img, [pts_win], win_col, cv2.LINE_AA)

    # White Indian license plate in center of tailgate
    lp_w = max(4, int(bw * 0.24))
    lp_h = max(2, int(bh * 0.09))
    lp_x = (x0 + x1) // 2 - lp_w // 2
    lp_y = body_top + int((body_bot - body_top) * 0.42)
    fill_rect_depth(
        img,
        depth,
        lp_x,
        lp_y,
        lp_x + lp_w,
        lp_y + lp_h,
        z,
        (0.88, 0.90, 0.92) if not night else (0.58, 0.60, 0.62),
    )

    # Vivid Crimson LED Taillights + Brake Light Boost!
    tl_w = max(3, int(bw * 0.20))
    tl_h = max(2, int(bh * 0.11))
    tl_y = body_top + int((body_bot - body_top) * 0.14)
    tl_col = (1.0, 0.08, 0.06) if braking else (0.78, 0.07, 0.06)

    lx0 = x0 + int(bw * 0.04)
    rx0 = x1 - int(bw * 0.04) - tl_w
    fill_rect_depth(img, depth, lx0, tl_y, lx0 + tl_w, tl_y + tl_h, z, tl_col)
    fill_rect_depth(img, depth, rx0, tl_y, rx0 + tl_w, tl_y + tl_h, z, tl_col)

    # High-mount 3rd brake light strip when braking
    if braking:
        hm_w = max(4, int(bw * 0.22))
        hm_h = max(2, int(bh * 0.035))
        hm_x = (x0 + x1) // 2 - hm_w // 2
        hm_y = y0 + max(1, int(bh * 0.03))
        fill_rect_depth(img, depth, hm_x, hm_y, hm_x + hm_w, hm_y + hm_h, z, (1.0, 0.10, 0.06))

    # Volumetric red light glow halo around brake lights (persists strongly through fog!)
    glow_r = max(5.0, bw * (0.28 if braking else 0.14))
    glow_i = (0.85 if night else 0.55) * (1.0 if braking else 0.45)
    draw_additive_glow(img, lx0 + tl_w * 0.5, tl_y + tl_h * 0.5, glow_r, (1.0, 0.10, 0.05), glow_i)
    draw_additive_glow(img, rx0 + tl_w * 0.5, tl_y + tl_h * 0.5, glow_r, (1.0, 0.10, 0.05), glow_i)

    # Wet-asphalt red brake-light reflection at night
    if night:
        draw_additive_glow(
            img,
            x_center * 0.0 + (x0 + x1) * 0.5,
            y1 + bh * 0.22,
            radius=max(8.0, bw * 0.42),
            color_rgb=(0.95, 0.08, 0.04),
            intensity=0.35 if braking else 0.16,
            aspect_x=1.4,
        )

    # Pulsing amber hazard indicators
    if hazard_on:
        hz_w = max(2, int(bw * 0.08))
        fill_rect_depth(img, depth, lx0, tl_y + tl_h, lx0 + hz_w, tl_y + tl_h + max(2, tl_h // 2), z, (1.0, 0.68, 0.06))
        fill_rect_depth(img, depth, rx0 + tl_w - hz_w, tl_y + tl_h, rx0 + tl_w, tl_y + tl_h + max(2, tl_h // 2), z, (1.0, 0.68, 0.06))
        draw_additive_glow(img, lx0 + hz_w * 0.5, tl_y + tl_h, glow_r * 0.65, (1.0, 0.65, 0.08), 0.55)
        draw_additive_glow(img, rx0 + tl_w - hz_w * 0.5, tl_y + tl_h, glow_r * 0.65, (1.0, 0.65, 0.08), 0.55)


def draw_cargo_truck_rear(
    img: np.ndarray,
    depth: np.ndarray,
    x_center: float,
    z: float,
    night: bool,
) -> None:
    """Render an authentic Indian highway heavy cargo truck rear silhouette."""
    if z < 6.0 or z > 125.0:
        return

    half_w = 1.28
    u_l, v_bot = project_3d(x_center - half_w, 0.0, z)
    u_r, _ = project_3d(x_center + half_w, 0.0, z)
    _, v_top = project_3d(x_center, 3.45, z)

    x0, x1 = int(u_l), int(u_r)
    y0, y1 = int(v_top), int(v_bot)
    bw, bh = x1 - x0, y1 - y0
    if bw < 8 or bh < 10:
        return

    # Underbody shadow & dual rear tires
    tw = max(3, int(bw * 0.19))
    th = max(4, int(bh * 0.16))
    fill_rect_depth(img, depth, x0 + int(bw * 0.05), y1 - th, x0 + int(bw * 0.05) + tw, y1, z, (0.05, 0.05, 0.06))
    fill_rect_depth(img, depth, x1 - int(bw * 0.05) - tw, y1 - th, x1 - int(bw * 0.05), y1, z, (0.05, 0.05, 0.06))

    # Tall weathered cargo container box (ochre-tan / steel blue Indian truck body)
    box_bot = y1 - int(bh * 0.14)
    sc = 1.0 if not night else 0.36
    fill_rect_depth(img, depth, x0, y0, x1, box_bot, z, (0.48 * sc, 0.37 * sc, 0.24 * sc))
    # Horizontal ribbed cargo panels
    panel_dark = (0.34 * sc, 0.26 * sc, 0.17 * sc)
    for frac in (0.28, 0.56, 0.80):
        py = y0 + int((box_bot - y0) * frac)
        cv2.line(img, (x0 + 1, py), (x1 - 1, py), panel_dark, max(1, bh // 90))

    # Red-and-white reflective highway safety chevron bumper strip
    bump_y0 = box_bot - max(3, int(bh * 0.08))
    bump_y1 = box_bot
    n_stripes = 8
    stripe_w = max(2, bw // n_stripes)
    for s in range(n_stripes):
        sx0 = x0 + s * stripe_w
        sx1 = min(x1, sx0 + stripe_w)
        col = (0.90, 0.12, 0.10) if s % 2 == 0 else (0.94, 0.94, 0.92)
        if night:
            col = (col[0] * 0.78, col[1] * 0.78, col[2] * 0.78)
        fill_rect_depth(img, depth, sx0, bump_y0, sx1, bump_y1, z, col)

    # Glowing crimson tail lamps + upper red roof clearance lights
    tl_r = max(2, int(bw * 0.065))
    ty = box_bot - max(2, int(bh * 0.11))
    cv2.circle(img, (x0 + int(bw * 0.12), ty), tl_r, (1.0, 0.08, 0.06), -1, cv2.LINE_AA)
    cv2.circle(img, (x1 - int(bw * 0.12), ty), tl_r, (1.0, 0.08, 0.06), -1, cv2.LINE_AA)
    cv2.circle(img, (x0 + int(bw * 0.08), y0 + tl_r + 2), max(1, tl_r // 2), (1.0, 0.18, 0.08), -1, cv2.LINE_AA)
    cv2.circle(img, (x1 - int(bw * 0.08), y0 + tl_r + 2), max(1, tl_r // 2), (1.0, 0.18, 0.08), -1, cv2.LINE_AA)

    draw_additive_glow(img, x0 + bw * 0.12, ty, max(4.0, bw * 0.22), (1.0, 0.10, 0.05), 0.75 if night else 0.45)
    draw_additive_glow(img, x1 - bw * 0.12, ty, max(4.0, bw * 0.22), (1.0, 0.10, 0.05), 0.75 if night else 0.45)


def draw_oncoming_headlight_vehicle(
    img: np.ndarray,
    depth: np.ndarray,
    x_center: float,
    z: float,
    glare_layer: np.ndarray,
) -> None:
    """Render an oncoming night SUV with blinding cool-white LED high beams & Mie fog bloom."""
    if z < 5.5 or z > 95.0:
        return

    half_w = 0.94
    u_l, v_bot = project_3d(x_center - half_w, 0.0, z)
    u_r, _ = project_3d(x_center + half_w, 0.0, z)
    _, v_top = project_3d(x_center, 1.62, z)

    x0, x1 = int(u_l), int(u_r)
    y0, y1 = int(v_top), int(v_bot)
    bw, bh = x1 - x0, y1 - y0
    if bw < 6 or bh < 6:
        return

    # Dark silhouetted front body behind headlight glare
    fill_rect_depth(img, depth, x0, y0 + int(bh * 0.35), x1, y1 - int(bh * 0.10), z, (0.06, 0.07, 0.09))
    fill_rect_depth(img, depth, x0 + int(bw * 0.12), y0, x1 - int(bw * 0.12), y0 + int(bh * 0.38), z, (0.05, 0.06, 0.08))

    # Blinding cool-white LED headlamp cores
    hl_y = y0 + int(bh * 0.58)
    hl_lx = x0 + int(bw * 0.16)
    hl_rx = x1 - int(bw * 0.16)
    hl_r = max(2, int(bw * 0.095))
    cv2.circle(img, (hl_lx, hl_y), hl_r, (0.96, 0.98, 1.0), -1, cv2.LINE_AA)
    cv2.circle(img, (hl_rx, hl_y), hl_r, (0.96, 0.98, 1.0), -1, cv2.LINE_AA)

    # Massive physical Mie forward-scattering fog bloom added into glare_layer
    # (blinds raw night view in cool blue-white scatter; compressed cleanly by Night Amber mode!)
    prox = np.clip(36.0 / (z + 6.0), 0.18, 1.65)
    bloom_r = max(18.0, bw * 1.45)
    draw_additive_glow(
        glare_layer,
        hl_lx,
        hl_y,
        radius=bloom_r,
        color_rgb=(0.82, 0.91, 1.0),
        intensity=0.72 * prox,
        aspect_x=1.25,
    )
    draw_additive_glow(
        glare_layer,
        hl_rx,
        hl_y,
        radius=bloom_r,
        color_rgb=(0.82, 0.91, 1.0),
        intensity=0.72 * prox,
        aspect_x=1.25,
    )
    # Tight blinding specular center core
    draw_additive_glow(
        glare_layer,
        hl_lx,
        hl_y,
        radius=max(6.0, bw * 0.30),
        color_rgb=(0.98, 0.99, 1.0),
        intensity=0.95 * min(1.3, prox),
    )
    draw_additive_glow(
        glare_layer,
        hl_rx,
        hl_y,
        radius=max(6.0, bw * 0.30),
        color_rgb=(0.98, 0.99, 1.0),
        intensity=0.95 * min(1.3, prox),
    )


def draw_hazard_barricade(
    img: np.ndarray,
    depth: np.ndarray,
    x_center: float,
    z: float,
    blink_on: bool,
    night: bool,
) -> None:
    """Draw an orange-and-white striped highway work barricade near shoulder."""
    if z < 4.5 or z > 85.0:
        return
    u_l, v_bot = project_3d(x_center - 0.85, 0.0, z)
    u_r, _ = project_3d(x_center + 0.85, 0.0, z)
    _, v_top = project_3d(x_center, 1.15, z)
    x0, x1, y0, y1 = int(u_l), int(u_r), int(v_top), int(v_bot)
    bw, bh = x1 - x0, y1 - y0
    if bw < 6 or bh < 6:
        return

    # Striped horizontal safety plank
    plank_h = max(3, int(bh * 0.42))
    n = 6
    sw = max(2, bw // n)
    for k in range(n):
        col = (0.96, 0.42, 0.06) if k % 2 == 0 else (0.95, 0.95, 0.94)
        if night:
            col = (col[0] * 0.72, col[1] * 0.72, col[2] * 0.72)
        fill_rect_depth(img, depth, x0 + k * sw, y0 + int(bh * 0.15), min(x1, x0 + (k + 1) * sw), y0 + int(bh * 0.15) + plank_h, z, col)

    # Legs
    leg_w = max(2, int(bw * 0.09))
    fill_rect_depth(img, depth, x0 + leg_w, y0 + int(bh * 0.55), x0 + 2 * leg_w, y1, z, (0.25, 0.25, 0.27))
    fill_rect_depth(img, depth, x1 - 2 * leg_w, y0 + int(bh * 0.55), x1 - leg_w, y1, z, (0.25, 0.25, 0.27))

    if blink_on:
        cx_b = (x0 + x1) * 0.5
        cy_b = y0 + int(bh * 0.08)
        cv2.circle(img, (int(cx_b), int(cy_b)), max(2, bw // 14), (1.0, 0.78, 0.12), -1, cv2.LINE_AA)
        draw_additive_glow(img, cx_b, cy_b, max(5.0, bw * 0.35), (1.0, 0.68, 0.10), 0.75 if night else 0.40)


def apply_koschmieder_fog(
    scene_rgb: np.ndarray,
    depth_map: np.ndarray,
    fog_noise: np.ndarray,
    frame_idx: int,
    beta_base: float,
    airlight_rgb: tuple[float, float, float],
    t_floor_near: float,
    night: bool,
) -> np.ndarray:
    """Apply physical depth-graded Koschmieder fog with drifting seamless radiation fog."""
    # Scroll seamlessly periodic fBm fog field for gentle drifting fog banks
    shift_x = int(frame_idx * 1.5) % W
    shift_y = int(frame_idx * 0.25) % H
    cloud = np.roll(np.roll(fog_noise, shift_x, axis=1), shift_y, axis=0)

    # Stronger low-lying radiation fog blanket over cold winter asphalt, smoother in sky
    y_norm = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    road_weight = np.clip((y_norm - 0.35) / 0.45, 0.0, 1.0)
    cloud_mod = (0.90 + 0.18 * cloud) * (1.0 - road_weight) + (0.78 + 0.40 * cloud) * road_weight
    beta_field = beta_base * cloud_mod

    # Add realistic foreground radiation fog veil (equivalent to +6m optical thickness near ground)
    eff_depth = depth_map + (5.5 if not night else 4.2) * road_weight
    t_raw = np.exp(-beta_field * eff_depth)

    # Keep physical signal floor on road/vehicles (< 65m) so H.264 preserves recoverable contrast
    near_mask = np.clip((65.0 - depth_map) / 25.0, 0.0, 1.0)
    t_min = 0.05 + (t_floor_near - 0.05) * near_mask
    t_map = np.clip(t_raw, t_min, 1.0)[..., None]

    A = np.array(airlight_rgb, dtype=np.float32)[None, None, :]
    cloud_tint = (0.98 + 0.04 * cloud)[..., None]
    A_field = np.clip(A * cloud_tint, 0.0, 0.95)

    foggy = scene_rgb * t_map + A_field * (1.0 - t_map)
    return np.clip(foggy, 0.0, 1.0)


def render_clip(
    output_mp4: Path,
    night: bool,
    asphalt_tile: np.ndarray,
    fog_noise: np.ndarray,
    x_ground: np.ndarray,
    z_ground: np.ndarray,
) -> None:
    """Generate all frames and stream directly to ffmpeg for crisp <4MB H.264 MP4."""
    output_mp4.parent.mkdir(parents=True, exist_ok=True)

    # Precompute static sky gradient (top 0..HORIZON_Y)
    ys_sky = np.linspace(0.0, 1.0, HORIZON_Y + 1, dtype=np.float32)[:, None, None]
    if not night:
        # Cool North Indian winter dawn sky brightening softly toward misty horizon
        sky_top = np.array([[[0.70, 0.77, 0.85]]], dtype=np.float32)
        sky_hor = np.array([[[0.87, 0.90, 0.93]]], dtype=np.float32)
        sky_grad = sky_top * (1.0 - ys_sky**0.85) + sky_hor * (ys_sky**0.85)
        sky_base = np.broadcast_to(sky_grad, (HORIZON_Y + 1, W, 3)).copy()
        # Soft diffused winter sun glow off to upper-left
        draw_additive_glow(sky_base, W * 0.28, HORIZON_Y * 0.45, 190.0, (0.98, 0.95, 0.88), 0.14)
        sky_base = np.clip(sky_base, 0.0, 0.96)
    else:
        # Deep foggy winter night sky with low city-light mist glow on horizon
        sky_top = np.array([[[0.06, 0.09, 0.14]]], dtype=np.float32)
        sky_hor = np.array([[[0.26, 0.31, 0.38]]], dtype=np.float32)
        sky_grad = sky_top * (1.0 - ys_sky**1.3) + sky_hor * (ys_sky**1.3)
        sky_base = np.broadcast_to(sky_grad, (HORIZON_Y + 1, W, 3)).copy()

    # Subtle realistic dashcam lens vignette
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    rx = (xx - CX) / (W * 0.62)
    ry = (yy - H * 0.5) / (H * 0.68)
    vignette = (1.0 - 0.16 * np.clip(rx * rx + ry * ry, 0.0, 1.2))[..., None].astype(np.float32)

    rng = np.random.default_rng(101 if not night else 202)

    cmd = [
        FFMPEG_BIN,
        "-y",
        "-f", "rawvideo",
        "-vcodec", "rawvideo",
        "-pix_fmt", "bgr24",
        "-s", f"{W}x{H}",
        "-r", str(FPS),
        "-i", "-",
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "22",
        "-maxrate", "2.1M",
        "-bufsize", "4.2M",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        "-an",
        str(output_mp4),
    ]

    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None

    speed_mps = 13.5 if not night else 12.0  # ~48 km/h day, ~43 km/h night in fog

    for f in range(NUM_FRAMES):
        t_sec = f / FPS
        phase = t_sec / DURATION_SEC  # 0..1 seamless cycle
        travel_m = t_sec * speed_mps

        # Assemble clear base scene + exact 3D depth buffer
        scene = np.empty((H, W, 3), dtype=np.float32)
        scene[: HORIZON_Y + 1] = sky_base
        scene[HORIZON_Y + 1 :] = render_ground_plane(
            x_ground, z_ground, travel_m, asphalt_tile, night=night
        )

        depth = np.full((H, W), 180.0, dtype=np.float32)
        depth[HORIZON_Y + 1 :] = np.minimum(z_ground, 180.0)

        # Roadside environment (trees, lamp poles, delineator posts)
        draw_roadside_trees_and_poles(scene, depth, travel_m, night=night)

        # Overhead NHAI green expressway gantry smoothly approaching & passing
        gantry_z = 92.0 - ((travel_m * 0.85 + 28.0) % 86.0)
        draw_nhai_gantry(scene, depth, gantry_z, night=night)

        # Smooth dynamic vehicle choreography (drawn far-to-near!)
        hazard_blink = (int(t_sec * 2.2) % 2) == 0

        if not night:
            # Daytime Yamuna Expressway:
            # 1. Slow heavy cargo truck in left lane (-3.5m), Z: 48m -> 24m -> 42m
            truck_z = 36.0 + 11.0 * math.cos(phase * 2.0 * math.pi)
            # 2. Braking dark-slate SUV in ego lane (0.0m), Z: 28m -> 15m -> 28m
            suv_z = 21.5 + 6.5 * math.cos(phase * 2.0 * math.pi + 0.4)
            suv_braking = 0.22 <= phase <= 0.78
            # 3. Right-lane burgundy compact SUV overtaking gently (+3.5m)
            right_z = 31.0 - 12.0 * math.sin(phase * 2.0 * math.pi)
            # 4. Roadside orange-white hazard barricade on shoulder (+4.8m)
            barr_z = 66.0 - ((travel_m * 0.95 + 12.0) % 62.0)

            actors = sorted(
                [
                    (truck_z, "truck"),
                    (right_z, "right_suv"),
                    (suv_z, "ego_suv"),
                    (barr_z, "barricade"),
                ],
                key=lambda item: -item[0],
            )
            for az, kind in actors:
                if kind == "truck":
                    draw_cargo_truck_rear(scene, depth, -3.55, az, night=False)
                elif kind == "right_suv":
                    draw_suv_rear(
                        scene,
                        depth,
                        3.55,
                        az,
                        body_rgb=(0.36, 0.16, 0.18),
                        braking=False,
                        hazard_on=False,
                        night=False,
                    )
                elif kind == "ego_suv":
                    draw_suv_rear(
                        scene,
                        depth,
                        0.05 * math.sin(t_sec * 0.8),
                        az,
                        body_rgb=(0.18, 0.22, 0.27),
                        braking=suv_braking,
                        hazard_on=suv_braking and hazard_blink,
                        night=False,
                    )
                elif kind == "barricade":
                    draw_hazard_barricade(scene, depth, 4.75, az, blink_on=hazard_blink, night=False)

            # Fog bank extinction sweep: dense (~68m) -> very dense whiteout (~30m) -> dense (~68m)
            fog_wave = 0.5 - 0.5 * math.cos(phase * 2.0 * math.pi)
            beta_base = 0.056 + 0.056 * (fog_wave ** 0.85)  # 0.056 -> 0.112 m^-1
            foggy = apply_koschmieder_fog(
                scene,
                depth,
                fog_noise,
                f,
                beta_base=beta_base,
                airlight_rgb=(0.86, 0.89, 0.92),
                t_floor_near=0.17,
                night=False,
            )

        else:
            # Night Fog + Blinding Oncoming Headlights + Crimson Brake Lights:
            glare_layer = np.zeros((H, W, 3), dtype=np.float32)

            # 1. Cargo truck ahead-right (+3.5m)
            truck_z = 34.0 + 8.0 * math.cos(phase * 2.0 * math.pi)
            # 2. Braking SUV ahead in ego lane (0.0m) with intense crimson brake lights + hazards
            suv_z = 19.5 + 4.5 * math.sin(phase * 2.0 * math.pi)
            # 3. TWO oncoming headlight passes in opposite lane (-8.2m across median)
            oncoming_z = 74.0 - ((t_sec * 11.8 + 18.0) % 69.0)
            # 4. Roadside hazard barricade (+4.8m)
            barr_z = 60.0 - ((travel_m * 0.90 + 20.0) % 56.0)

            actors = sorted(
                [
                    (truck_z, "truck"),
                    (oncoming_z, "oncoming"),
                    (suv_z, "ego_suv"),
                    (barr_z, "barricade"),
                ],
                key=lambda item: -item[0],
            )
            for az, kind in actors:
                if kind == "truck":
                    draw_cargo_truck_rear(scene, depth, 3.55, az, night=True)
                elif kind == "oncoming":
                    draw_oncoming_headlight_vehicle(scene, depth, -8.0, az, glare_layer)
                elif kind == "ego_suv":
                    draw_suv_rear(
                        scene,
                        depth,
                        0.0,
                        az,
                        body_rgb=(0.24, 0.28, 0.34),
                        braking=True,
                        hazard_on=hazard_blink,
                        night=True,
                    )
                elif kind == "barricade":
                    draw_hazard_barricade(scene, depth, 4.75, az, blink_on=hazard_blink, night=True)

            # Night fog extinction + pronounced cool-blue headlight backscatter veil
            # (so both Dehaze and Night Glare-Safe Amber show dramatic clarity recovery!)
            fog_wave = 0.5 - 0.5 * math.cos(phase * 2.0 * math.pi)
            beta_base = 0.068 + 0.052 * fog_wave
            foggy = apply_koschmieder_fog(
                scene,
                depth,
                fog_noise,
                f,
                beta_base=beta_base,
                airlight_rgb=(0.50, 0.57, 0.68),
                t_floor_near=0.22,
                night=True,
            )

            # Overlay oncoming LED headlight Mie forward-scatter glare through the fog!
            foggy = np.clip(foggy + glare_layer, 0.0, 1.0)

        # Subtle lens vignette + tiny natural dashcam sensor grain
        noise = rng.normal(0.0, 0.005, size=(H, W, 1)).astype(np.float32)
        out_rgb = np.clip(foggy * vignette + noise, 0.0, 1.0)

        # Convert RGB float [0..1] -> BGR uint8 for ffmpeg rawvideo pipe
        out_bgr = (out_rgb[:, :, ::-1] * 255.0 + 0.5).astype(np.uint8)
        proc.stdin.write(out_bgr.tobytes())

    proc.stdin.close()
    stderr_out = proc.stderr.read().decode("utf-8", errors="replace") if proc.stderr else ""
    ret = proc.wait()
    if ret != 0:
        print(f"[ERROR] ffmpeg failed ({ret}):\n{stderr_out}", file=sys.stderr)
        sys.exit(ret)

    size_mb = output_mp4.stat().st_size / (1024 * 1024)
    print(f"[OK] Generated {output_mp4} ({size_mb:.2f} MB)")


def main() -> None:
    print("Precomputing 3D perspective road grid & procedural textures...")
    asphalt_tile = make_asphalt_tile(256, seed=42)
    fog_noise = make_fog_noise_field(H, W, seed=7)
    x_ground, z_ground, _ = precompute_ground_grid()

    day_mp4 = OUT_DIR / "dense-morning-fog.mp4"
    night_mp4 = OUT_DIR / "night-fog-headlights.mp4"

    print("Rendering Clip 1: dense-morning-fog.mp4 (13s, 1280x720 @ 30fps)...")
    render_clip(day_mp4, night=False, asphalt_tile=asphalt_tile, fog_noise=fog_noise, x_ground=x_ground, z_ground=z_ground)

    print("Rendering Clip 2: night-fog-headlights.mp4 (13s, 1280x720 @ 30fps)...")
    render_clip(night_mp4, night=True, asphalt_tile=asphalt_tile, fog_noise=fog_noise, x_ground=x_ground, z_ground=z_ground)


if __name__ == "__main__":
    main()
