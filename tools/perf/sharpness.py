#!/usr/bin/env python3
"""Measure background-region detail of light-effect screenshots.

Usage: python3 tools/perf/sharpness.py <width_css> <height_css> <image> [image...]
Images are resampled to the same CSS-pixel size before a Laplacian detail score
is computed, so DPR1 and DPR2 captures can be compared at equal display size.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image


def main() -> None:
    width = int(sys.argv[1])
    height = int(sys.argv[2])
    out = []
    for raw in sys.argv[3:]:
        path = Path(raw)
        image = Image.open(path).convert("L").resize((width, height), Image.Resampling.LANCZOS)
        arr = np.asarray(image, dtype=np.float32) / 255.0
        if width / height > 1.2:
            crop = arr[int(height * 0.12):int(height * 0.88), int(width * 0.02):int(width * 0.26)]
        else:
            crop = arr[int(height * 0.14):int(height * 0.24), int(width * 0.05):int(width * 0.95)]
        lap = (
            -4.0 * crop
            + np.roll(crop, 1, axis=0)
            + np.roll(crop, -1, axis=0)
            + np.roll(crop, 1, axis=1)
            + np.roll(crop, -1, axis=1)
        )
        gx = np.diff(crop, axis=1)
        gy = np.diff(crop, axis=0)
        out.append({
            "file": str(path),
            "css_size": [width, height],
            "crop_px": list(crop.shape),
            "laplacian_mean_abs": round(float(np.mean(np.abs(lap))), 6),
            "laplacian_variance": round(float(np.var(lap)), 8),
            "gradient_mean_abs": round(float((np.mean(np.abs(gx)) + np.mean(np.abs(gy))) / 2.0), 6),
            "luma_mean": round(float(np.mean(crop)), 4),
            "luma_std": round(float(np.std(crop)), 4),
        })
    print(json.dumps(out, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
