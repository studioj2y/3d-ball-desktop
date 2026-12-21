#!/usr/bin/env python3
"""Deterministic visual QA frame analyzer for Shio-oto Diorama.

Computes objective exposure, clipping, saturation, plastic-green, color-warmth,
vignette, and vertical tilt-shift DoF metrics using only Python 3 stdlib +
numpy + Pillow, and evaluates profile-calibrated quality gates for `day`,
`sunset`, and `night` moods.

Usage:
    python scripts/measure_frame.py <image.png> [--profile day|sunset|night] [--json <out.json>|-] [--strict]
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from typing import Any, Dict, List, Tuple

import numpy as np
from PIL import Image, ImageFilter

MAX_WIDTH = 1280
NUM_STRIPS = 12
CLIP_THRESHOLD = 0.992
GREEN_HUE_MIN = 80.0
GREEN_HUE_MAX = 155.0
GREEN_SAT_MIN = 0.62
GREEN_VAL_MIN = 0.40

# Profile gate definitions:
# metric_name -> (min_val, max_val, low_hint, high_hint)
# Calibrated to Shio-oto Diorama's high-key pale-watercolor coastal aesthetic.
PROFILES: Dict[str, Dict[str, Tuple[float, float, str, str]]] = {
    "day": {
        "lumaP5": (
            0.12,
            0.58,
            "Shadows crushed too dark for daytime coastal watercolor look",
            "Daytime shadows overly lifted/milky; check fog or ambient fill",
        ),
        "lumaP50": (
            0.45,
            0.94,
            "Daytime midtones too dark; check sun/exposure",
            "Daytime midtones overexposed/washed out",
        ),
        "lumaP95": (
            0.72,
            0.99,
            "Daytime highlights look dull/flat",
            "Daytime highlights blown out to white",
        ),
        "clipPct": (
            0.0,
            8.0,
            "Invalid negative clipPct",
            "Too many blown highlight pixels (> 8% in day profile)",
        ),
        "satMean": (
            0.05,
            0.45,
            "Daytime frame looks overly desaturated/grey",
            "Daytime saturation too harsh for pale coastal watercolor palette",
        ),
        "greenPct": (
            0.0,
            12.0,
            "Invalid negative greenPct",
            "Excessive plastic neon video-game green pixels (> 12%)",
        ),
        "cornerCentre": (
            0.70,
            1.85,
            "Vignette/corners overly darkened relative to centre",
            "Centre collapsed too dark relative to backdrop corners",
        ),
        "focusCentre": (
            0.25,
            0.80,
            "Tilt-shift crisp focus band drifted too high toward top edge",
            "Tilt-shift crisp focus band drifted too low toward bottom edge",
        ),
        "dofSpread": (
            1.15,
            500.0,
            "Tilt-shift DoF appears flat/unblurred (dofSpread too low)",
            "Outer-band sharpness collapsed abnormally relative to centre",
        ),
    },
    "sunset": {
        "lumaP5": (
            0.08,
            0.55,
            "Sunset shadows crushed too dark",
            "Sunset shadows overly lifted/washed out",
        ),
        "lumaP50": (
            0.35,
            0.90,
            "Sunset midtones too dark",
            "Sunset midtones overexposed/washed out",
        ),
        "lumaP95": (
            0.65,
            0.985,
            "Sunset highlights too dim",
            "Sunset highlights blown out",
        ),
        "clipPct": (
            0.0,
            4.0,
            "Invalid negative clipPct",
            "Too many blown highlight pixels (> 4% in sunset profile)",
        ),
        "satMean": (
            0.08,
            0.55,
            "Sunset mood lacks warm chromatic richness",
            "Sunset colors oversaturated/neon",
        ),
        "greenPct": (
            0.0,
            12.0,
            "Invalid negative greenPct",
            "Excessive plastic neon green pixels (> 12%)",
        ),
        "shadowWarmth": (
            0.02,
            0.45,
            "Sunset shadows lost warm amber color cast",
            "Sunset shadow warmth clipped excessively orange/red",
        ),
        "cornerCentre": (
            0.70,
            2.10,
            "Sunset corners overly darkened",
            "Sunset centre collapsed too dark relative to corners",
        ),
        "focusCentre": (
            0.25,
            0.80,
            "Tilt-shift crisp focus band drifted too high toward top edge",
            "Tilt-shift crisp focus band drifted too low toward bottom edge",
        ),
        "dofSpread": (
            1.15,
            500.0,
            "Tilt-shift DoF appears flat/unblurred (dofSpread too low)",
            "Outer-band sharpness collapsed abnormally relative to centre",
        ),
    },
    "night": {
        "lumaP5": (
            0.02,
            0.25,
            "Night shadows clipped to dead zero black",
            "Night shadows too bright/washed out",
        ),
        "lumaP50": (
            0.18,
            0.68,
            "Night midtones too dark to read diorama silhouette",
            "Night midtones too bright for nocturnal indigo mood",
        ),
        "lumaP95": (
            0.55,
            0.985,
            "Night highlights/windows/lanterns too dim",
            "Night highlights blown out",
        ),
        "clipPct": (
            0.0,
            4.0,
            "Invalid negative clipPct",
            "Too many blown highlight pixels (> 4% in night profile)",
        ),
        "satMean": (
            0.08,
            0.58,
            "Night scene lacks indigo/warm-lantern chroma",
            "Night colors oversaturated",
        ),
        "greenPct": (
            0.0,
            12.0,
            "Invalid negative greenPct",
            "Excessive plastic neon green pixels (> 12%)",
        ),
        "shadowWarmth": (
            -0.25,
            0.08,
            "Night shadows overly saturated blue",
            "Night shadows lost cool nocturnal indigo tone",
        ),
        "cornerCentre": (
            0.70,
            2.35,
            "Night corners collapsed to black",
            "Night centre collapsed too dark relative to corners",
        ),
        "focusCentre": (
            0.25,
            0.80,
            "Tilt-shift crisp focus band drifted too high toward top edge",
            "Tilt-shift crisp focus band drifted too low toward bottom edge",
        ),
        "dofSpread": (
            1.15,
            500.0,
            "Tilt-shift DoF appears flat/unblurred (dofSpread too low)",
            "Outer-band sharpness collapsed abnormally relative to centre",
        ),
    },
}


def load_working_image(image_path: str) -> Image.Image:
    if not os.path.isfile(image_path):
        raise FileNotFoundError(f"Image file not found: {image_path}")
    with Image.open(image_path) as raw:
        img = raw.convert("RGB")
    if img.width > MAX_WIDTH:
        new_h = max(1, int(round(img.height * (MAX_WIDTH / float(img.width)))))
        img = img.resize((MAX_WIDTH, new_h), Image.Resampling.LANCZOS)
    return img


def compute_luma(rgb: np.ndarray) -> np.ndarray:
    return 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]


def compute_gradient_mag(luma: np.ndarray) -> np.ndarray:
    padded = np.pad(luma, 1, mode="edge")
    gx = 0.5 * (padded[1:-1, 2:] - padded[1:-1, :-2])
    gy = 0.5 * (padded[2:, 1:-1] - padded[:-2, 1:-1])
    return np.hypot(gx, gy)


def compute_hsv_stats(rgb: np.ndarray) -> Tuple[float, float]:
    r = rgb[..., 0]
    g = rgb[..., 1]
    b = rgb[..., 2]
    cmax = np.maximum(np.maximum(r, g), b)
    cmin = np.minimum(np.minimum(r, g), b)
    delta = cmax - cmin

    sat = np.zeros_like(cmax)
    nz_max = cmax > 0.0
    sat[nz_max] = delta[nz_max] / cmax[nz_max]
    sat_mean = float(np.mean(sat))

    hue = np.zeros_like(cmax)
    nz_delta = delta > 0.0
    if np.any(nz_delta):
        r_is_max = nz_delta & (cmax == r)
        g_is_max = nz_delta & (~r_is_max) & (cmax == g)
        b_is_max = nz_delta & (~r_is_max) & (~g_is_max)
        hue[r_is_max] = 60.0 * (((g[r_is_max] - b[r_is_max]) / delta[r_is_max]) % 6.0)
        hue[g_is_max] = 60.0 * (((b[g_is_max] - r[g_is_max]) / delta[g_is_max]) + 2.0)
        hue[b_is_max] = 60.0 * (((r[b_is_max] - g[b_is_max]) / delta[b_is_max]) + 4.0)

    green_mask = (
        (hue >= GREEN_HUE_MIN)
        & (hue <= GREEN_HUE_MAX)
        & (sat >= GREEN_SAT_MIN)
        & (cmax >= GREEN_VAL_MIN)
    )
    green_pct = float(np.mean(green_mask) * 100.0)
    return sat_mean, green_pct


def compute_corner_centre(luma: np.ndarray) -> float:
    h, w = luma.shape
    ch = max(1, int(round(h * 0.15)))
    cw = max(1, int(round(w * 0.15)))
    corners = np.concatenate(
        [
            luma[:ch, :cw].ravel(),
            luma[:ch, w - cw :].ravel(),
            luma[h - ch :, :cw].ravel(),
            luma[h - ch :, w - cw :].ravel(),
        ]
    )
    corner_mean = float(np.mean(corners))

    y0 = int(round(h * 0.30))
    y1 = max(y0 + 1, int(round(h * 0.70)))
    x0 = int(round(w * 0.30))
    x1 = max(x0 + 1, int(round(w * 0.70)))
    centre_mean = float(np.mean(luma[y0:y1, x0:x1]))
    return corner_mean / max(centre_mean, 1e-4)


def compute_tilt_shift_metrics(
    img: Image.Image, luma: np.ndarray
) -> Tuple[float, float, float, float]:
    h, _ = luma.shape
    fine_mag = compute_gradient_mag(luma)

    coarse_img = img.filter(ImageFilter.GaussianBlur(radius=2))
    coarse_rgb = np.asarray(coarse_img, dtype=np.float64) / 255.0
    coarse_luma = compute_luma(coarse_rgb)
    coarse_mag = compute_gradient_mag(coarse_luma)

    edges = np.linspace(0, h, NUM_STRIPS + 1)
    sharp = np.zeros(NUM_STRIPS, dtype=np.float64)
    blur = np.zeros(NUM_STRIPS, dtype=np.float64)
    centres = (np.arange(NUM_STRIPS, dtype=np.float64) + 0.5) / float(NUM_STRIPS)

    for i in range(NUM_STRIPS):
        y0 = int(round(edges[i]))
        y1 = max(y0 + 1, int(round(edges[i + 1])))
        y1 = min(h, y1)
        y0 = min(y0, y1 - 1)
        fine_p95 = float(np.percentile(fine_mag[y0:y1, :], 95))
        coarse_p95 = float(np.percentile(coarse_mag[y0:y1, :], 95))
        s_val = fine_p95 / max(coarse_p95, 1e-4)
        sharp[i] = s_val
        blur[i] = 1.0 / max(s_val, 1e-3)

    max_sharp = float(np.max(sharp))
    peak_blur = float(np.min(blur))

    if max_sharp <= 1e-6:
        focus_centre = 0.5
        focus_height = 0.0
    else:
        peak_mask = sharp >= 0.70 * max_sharp
        weights = sharp[peak_mask]
        focus_centre = float(np.sum(centres[peak_mask] * weights) / np.sum(weights))
        focus_height = float(np.mean(sharp >= 0.55 * max_sharp))

    outer_blur = np.concatenate([blur[:3], blur[-3:]])
    middle_blur = blur[3:9]
    dof_spread = float(np.max(outer_blur) / max(float(np.min(middle_blur)), 1e-4))
    return focus_centre, focus_height, peak_blur, dof_spread


def measure_image(image_path: str, profile: str) -> Dict[str, Any]:
    img = load_working_image(image_path)
    width, height = img.size
    rgb = np.asarray(img, dtype=np.float64) / 255.0

    luma = compute_luma(rgb)
    luma_p5 = float(np.percentile(luma, 5))
    luma_p50 = float(np.percentile(luma, 50))
    luma_p95 = float(np.percentile(luma, 95))
    luma_mean = float(np.mean(luma))

    cmax = np.max(rgb, axis=2)
    clip_pct = float(np.mean(cmax >= CLIP_THRESHOLD) * 100.0)

    sat_mean, green_pct = compute_hsv_stats(rgb)

    rb_diff = rgb[..., 0] - rgb[..., 2]
    q20 = float(np.percentile(luma, 20))
    q80 = float(np.percentile(luma, 80))
    shadow_warmth = float(np.mean(rb_diff[luma <= q20]))
    highlight_warmth = float(np.mean(rb_diff[luma >= q80]))

    corner_centre = compute_corner_centre(luma)
    focus_centre, focus_height, peak_blur, dof_spread = compute_tilt_shift_metrics(
        img, luma
    )

    metrics = {
        "lumaP5": round(luma_p5, 4),
        "lumaP50": round(luma_p50, 4),
        "lumaP95": round(luma_p95, 4),
        "lumaMean": round(luma_mean, 4),
        "clipPct": round(clip_pct, 4),
        "satMean": round(sat_mean, 4),
        "greenPct": round(green_pct, 4),
        "shadowWarmth": round(shadow_warmth, 4),
        "highlightWarmth": round(highlight_warmth, 4),
        "cornerCentre": round(corner_centre, 4),
        "focusCentre": round(focus_centre, 4),
        "focusHeight": round(focus_height, 4),
        "peakBlur": round(peak_blur, 4),
        "dofSpread": round(dof_spread, 4),
    }

    for k, v in metrics.items():
        if not math.isfinite(v):
            raise ValueError(f"Non-finite metric computed for {k}: {v}")

    gate_spec = PROFILES[profile]
    gates: Dict[str, Dict[str, Any]] = {}
    warn_count = 0
    for key, (min_v, max_v, low_hint, high_hint) in gate_spec.items():
        val = metrics[key]
        if val < min_v:
            status = "WARN"
            hint = low_hint
            warn_count += 1
        elif val > max_v:
            status = "WARN"
            hint = high_hint
            warn_count += 1
        else:
            status = "PASS"
            hint = ""
        gates[key] = {
            "status": status,
            "value": val,
            "min": min_v,
            "max": max_v,
            "hint": hint,
        }

    return {
        "file": image_path,
        "profile": profile,
        "width": width,
        "height": height,
        "metrics": metrics,
        "gates": gates,
        "warnCount": warn_count,
        "ok": warn_count == 0,
    }


def format_human_summary(report: Dict[str, Any]) -> str:
    m = report["metrics"]
    status_label = "PASS" if report["ok"] else f"WARN({report['warnCount']})"
    lines: List[str] = [
        f"[{report['profile']}] {os.path.basename(report['file'])} "
        f"({report['width']}x{report['height']}) -> {status_label}",
        f"  luma: p5={m['lumaP5']:.3f} p50={m['lumaP50']:.3f} p95={m['lumaP95']:.3f} mean={m['lumaMean']:.3f} clip={m['clipPct']:.2f}%",
        f"  color: sat={m['satMean']:.3f} green={m['greenPct']:.2f}% warm(sh={m['shadowWarmth']:+.3f}, hi={m['highlightWarmth']:+.3f}) corner/ctr={m['cornerCentre']:.3f}",
        f"  dof: centre={m['focusCentre']:.3f} height={m['focusHeight']:.3f} peakBlur={m['peakBlur']:.3f} spread={m['dofSpread']:.3f}",
    ]
    for key, gate in report["gates"].items():
        if gate["status"] != "PASS":
            lines.append(
                f"  [WARN] {key}={gate['value']} (expected [{gate['min']}, {gate['max']}]) - {gate['hint']}"
            )
    return "\n".join(lines)


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Measure deterministic visual QA frame metrics for Shio-oto Diorama."
    )
    parser.add_argument("image", help="Path to input PNG/image file")
    parser.add_argument(
        "--profile",
        choices=tuple(PROFILES.keys()),
        default="day",
        help="Atmosphere gate profile (default: day)",
    )
    parser.add_argument(
        "--json",
        dest="json_out",
        default=None,
        help="Write JSON report to path, or '-' to print JSON to stdout",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Exit with code 1 if any quality gate warns",
    )
    return parser


def main(argv: List[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    try:
        report = measure_image(args.image, args.profile)
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2

    json_payload = json.dumps(report, indent=2)
    if args.json_out == "-":
        print(json_payload)
    else:
        if args.json_out:
            out_dir = os.path.dirname(os.path.abspath(args.json_out))
            if out_dir:
                os.makedirs(out_dir, exist_ok=True)
            with open(args.json_out, "w", encoding="utf-8") as fh:
                fh.write(json_payload + "\n")
        print(format_human_summary(report))

    if args.strict and report["warnCount"] > 0:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
