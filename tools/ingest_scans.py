"""Copy a batch of binder scans into the private content repo as web-sized, metadata-free JPEGs.

The scanner folder is only read, never changed. Each recipe's pages come out as
<content>/scans/<slug>-p<N>.jpg, and the PDFs are skipped (they repeat the JPEGs).
Page 1 also becomes <content>/thumbs/<slug>.jpg, the small copy the section pages show.
<content> is the family-recipes-content checkout (see tools/paths.py).

  python tools/ingest_scans.py ~/projects/Printer_Calibration/cookbook/website

A scan title that isn't in <content>/slugs.json stops the run, so every new scan gets a short,
deliberate URL name (add it there and run again). Existing files are overwritten.
Commit and push the content repo afterwards: until then this Mac holds the only copy.
"""
import argparse
import io
import json
import re
from pathlib import Path

from PIL import Image, ImageCms

from paths import content_dir

MAX_SIDE = 2000  # about 180 dpi on a letter page: sharp on screen and readable when printed
THUMB_WIDTH = 400  # twice the widest the section grid shows it, for sharp phone screens
SRGB = ImageCms.createProfile("sRGB")
PAGE = re.compile(r"^(?P<name>.+?)(?: - page (?P<n>\d+))?\.jpe?g$", re.IGNORECASE)


def save_thumb(img, slug, thumbs):
    """Small copy of a recipe's first page for the section pages."""
    thumbs.mkdir(parents=True, exist_ok=True)
    t = img.copy()
    t.thumbnail((THUMB_WIDTH, THUMB_WIDTH * 2), Image.LANCZOS)
    t.save(thumbs / f"{slug}.jpg", "JPEG", quality=80, optimize=True, progressive=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src", type=Path, help="folder of scans from the scanner")
    args = ap.parse_args()
    content = content_dir()
    out_dir, thumbs = content / "scans", content / "thumbs"
    # Scan file title (without " - page N") -> slug used in recipe URLs and JSON file names.
    slugs = json.loads((content / "slugs.json").read_text())

    pages = []
    for f in sorted(args.src.iterdir()):
        m = PAGE.match(f.name)
        if not m:
            continue
        name = m["name"]
        if name not in slugs:
            raise SystemExit(f'No slug for "{name}". Add it to {content / "slugs.json"} and run again.')
        pages.append((f, slugs[name], int(m["n"] or 1)))

    out_dir.mkdir(parents=True, exist_ok=True)
    for f, slug, n in pages:
        img = Image.open(f)
        # Browsers treat untagged JPEGs as sRGB, so convert from the scan's own profile first.
        icc = img.info.get("icc_profile")
        if icc:
            img = ImageCms.profileToProfile(img, ImageCms.ImageCmsProfile(io.BytesIO(icc)), SRGB,
                                            renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC, outputMode="RGB")
        img = img.convert("RGB")
        img.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
        out = out_dir / f"{slug}-p{n}.jpg"
        img.save(out, "JPEG", quality=84, optimize=True, progressive=True)  # writes no EXIF/GPS
        if n == 1:
            save_thumb(img, slug, thumbs)
        print(f"{out.name}: {img.width}x{img.height}, {out.stat().st_size // 1024} KB")
    print(f"{len(pages)} pages, {len({s for _, s, _ in pages})} recipes -> {out_dir}")


if __name__ == "__main__":
    main()
