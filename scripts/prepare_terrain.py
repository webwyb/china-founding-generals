#!/usr/bin/env python3
"""Rebuild the frozen Jinggangshan height grid without network access.

Use --check for byte-for-byte verification. --refresh explicitly downloads the
listed public source tiles with normal TLS verification; it is never used by
ordinary builds or checks. Coordinates are WGS84, not GCJ-02 or BD-09.
"""

import argparse
import hashlib
import io
import json
import math
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "data/spatial/terrain-source.json"
OUTPUT = ROOT / "public/spatial/jinggangshan-terrain.json"


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")


def refresh(manifest):
    import requests

    collected = []
    for tile in manifest["tiles"]:
        response = requests.get(
            tile["url"],
            headers={"User-Agent": "MingZaiShanHe/1.0 (https://shanhe.binnwu.top; public DEM research)"},
            timeout=35,
        )
        # Do not retry denials or rate limits, change hosts, or disable TLS.
        response.raise_for_status()
        image = Image.open(io.BytesIO(response.content))
        if image.size != (256, 256) or image.mode != "RGB":
            raise ValueError("Expected an original 256x256 RGB Terrarium tile")
        updated = dict(tile)
        updated["sha256"] = hashlib.sha256(response.content).hexdigest()
        updated["headers"] = {
            key.lower(): value for key, value in response.headers.items()
            if key.lower() in ("x-imagery-sources", "last-modified", "etag", "content-type")
        }
        collected.append((updated, response.content))
    # Only mutate frozen files once every requested tile has been acquired.
    for tile, data in collected:
        (ROOT / tile["path"]).write_bytes(data)
    manifest["tiles"] = [tile for tile, _ in collected]
    manifest["retrievedAt"] = datetime.now(timezone.utc).date().isoformat()
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def build(manifest):
    bounds = manifest["bounds"]
    width, height = manifest["width"], manifest["height"]
    zoom = manifest["zoom"]
    tile_images = {}
    for tile in manifest["tiles"]:
        data = (ROOT / tile["path"]).read_bytes()
        if hashlib.sha256(data).hexdigest() != tile["sha256"]:
            raise ValueError(f"Source tile SHA-256 mismatch: {tile['path']}")
        image = Image.open(io.BytesIO(data))
        if image.size != (256, 256) or image.mode != "RGB":
            raise ValueError(f"Unexpected source tile: {tile['path']}")
        tile_images[(tile["x"], tile["y"])] = image
    elevations = []
    for row in range(height):
        latitude = bounds["north"] + (bounds["south"] - bounds["north"]) * row / (height - 1)
        pixel_y = (1 - math.asinh(math.tan(math.radians(latitude))) / math.pi) / 2 * 2 ** zoom * 256
        for column in range(width):
            longitude = bounds["west"] + (bounds["east"] - bounds["west"]) * column / (width - 1)
            pixel_x = (longitude + 180) / 360 * 2 ** zoom * 256
            px, py = math.floor(pixel_x), math.floor(pixel_y)
            image = tile_images[(px // 256, py // 256)]
            red, green, blue = image.getpixel((px % 256, py % 256))
            elevations.append(round(red * 256 + green + blue / 256 - 32768))
    mean_latitude = (bounds["north"] + bounds["south"]) / 2
    metres_per_degree = 2 * math.pi * 6378137 / 360
    return {
        "id": "jinggangshan",
        "bounds": bounds,
        "width": width,
        "height": height,
        "elevations": elevations,
        "ordering": "row-major; north-to-south rows; west-to-east columns",
        "horizontalCrs": "EPSG:4326",
        "elevationUnit": "m",
        "minElevation": min(elevations),
        "maxElevation": max(elevations),
        "sourceMeta": {
            "dataset": manifest["dataset"],
            "retrievedAt": manifest["retrievedAt"],
            "derivedAt": manifest.get("derivedAt", manifest["retrievedAt"]),
            "derivationNote": manifest.get("derivationNote", "Sampling density is not measurement accuracy."),
            "format": "Terrarium RGB PNG (EPSG:3857); height = R*256 + G + B/256 - 32768",
            "sampling": "Nearest source-pixel centre; regular longitude/latitude grid; rounded to 1 m",
            "zoom": zoom,
            "sourcePixelMetresAtCentre": round(math.cos(math.radians(mean_latitude)) * 2 * math.pi * 6378137 / (256 * 2 ** zoom), 1),
            "gridSpacingMetresAtCentre": {
                "eastWest": round((bounds["east"] - bounds["west"]) * metres_per_degree * math.cos(math.radians(mean_latitude)) / (width - 1), 1),
                "northSouth": round((bounds["north"] - bounds["south"]) * metres_per_degree / (height - 1), 1),
            },
            "attribution": manifest["attribution"],
            "attributionUrl": manifest["attributionUrl"],
            "sourceUrls": [tile["url"] for tile in manifest["tiles"]],
            "sourceHashes": [tile["sha256"] for tile in manifest["tiles"]],
            "sourceManifest": "data/spatial/terrain-source.json",
            "limitation": "当代高程资料的降采样示意，不是1928年历史地貌复原。网格间距和取整不代表测量精度；不用于导航或推定行军路线。",
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify the frozen derived JSON without writing or network")
    parser.add_argument("--refresh", action="store_true", help="Explicitly reacquire the listed original PNGs before rebuilding")
    args = parser.parse_args()
    if args.check and args.refresh:
        parser.error("--check is offline and cannot be combined with --refresh")
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    if args.refresh:
        refresh(manifest)
    data = encoded(build(manifest))
    if args.check:
        if OUTPUT.read_bytes() != data:
            raise SystemExit("Frozen terrain JSON differs; run scripts/prepare_terrain.py to rebuild")
        print(f"Frozen terrain verified: {len(manifest['tiles'])} original SHA-256 values and all {manifest['width'] * manifest['height']} elevations match; offline.")
    else:
        OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        OUTPUT.write_bytes(data)
        print(f"Rebuilt {OUTPUT.relative_to(ROOT)} ({len(data)} bytes), without generated or invented heights.")


if __name__ == "__main__":
    main()
