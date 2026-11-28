"""Copy a batch of binder scans into the site as web-sized, metadata-free JPEGs.

The scanner folder is only read, never changed. Each recipe's pages come out as
site/assets/scans/<slug>-p<N>.jpg, and the PDFs are skipped (they repeat the JPEGs).

  python tools/ingest_scans.py ~/projects/Printer_Calibration/cookbook/website

A recipe name that isn't in SLUGS stops the run, so every new scan gets a short,
deliberate URL name (add it below and run again). Existing files are overwritten.
"""
import argparse
import io
import re
from pathlib import Path

from PIL import Image, ImageCms

OUT = Path(__file__).resolve().parent.parent / "site" / "assets" / "scans"
MAX_SIDE = 2000  # about 180 dpi on a letter page: sharp on screen and readable when printed
SRGB = ImageCms.createProfile("sRGB")
PAGE = re.compile(r"^(?P<name>.+?)(?: - page (?P<n>\d+))?\.jpe?g$", re.IGNORECASE)

# Scan file name (without " - page N") -> slug used in recipe URLs and JSON file names.
SLUGS = {
    "[recipe]": "andes-mint-cookies",
    "[recipe]": "apple-cider-donuts",
    "[recipe]": "banana-cake",
    "[recipe]": "coconut-lemon-bars",
    "[recipe]": "chicken-pot-pie",
    "[recipe]": "chocolate-frosting",
    "[recipe]": "cinnamon-streusel",
    "[recipe]": "muddy-buddies",
    "[recipe]": "pretzels",
    "[recipe]": "baklava",
    "[recipe]": "coconut-cream-pie",
    "[recipe]": "banana-bread",
    "[recipe]": "caramel-popcorn",
    "[recipe]": "sugar-cookies",
    "[recipe]": "greek-lemon-potatoes",
    "[recipe]": "rocky-road-fudge",
    "[recipe]": "pumpkin-bars",
    "[recipe]": "pot-roast",
    "[recipe]": "garlic-roasted-potatoes",
    "[recipe]": "dolmades",
    "[recipe]": "portuguese-sweet-bread",
    "[recipe]": "sweet-corn-bread",
    "[recipe]": "cornflake-wreaths",
    "[recipe]": "baked-churros",
    "[recipe]": "cinnamon-muffins",
    "[recipe]": "pastitsio",
    "[recipe]": "spanakopita",
    "[recipe]": "tyropita",
    "[recipe]": "kourabiedes",
    "[recipe]": "mms-pudding-cookies",
    "[recipe]": "pizza-crust",
    "[recipe]": "strawberry-cream-pie",
    "[recipe]": "biscuits",
    "[recipe]": "peach-pie",
    "[recipe]": "pie-pictures",
    "[recipe]": "pita",
    "[recipe]": "no-bake-cookies",
    "[recipe]": "apple-pie",
    "[recipe]": "marshmallow-fondant",
    "[recipe]": "pumpkin-spice-bread",
    "[recipe]": "pumpkin-swirl-pie",
    "[recipe]": "souvlaki",
    "[recipe]": "spanakorizo",
    "[recipe]": "chewy-gingerbread-cookies",
    "[recipe]": "gingerbread-boy-cookies",
    "Tzatziki (Gyro Sauce aka Yogurt Sauce)": "tzatziki",
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src", type=Path, help="folder of scans from the scanner")
    args = ap.parse_args()

    pages = []
    for f in sorted(args.src.iterdir()):
        m = PAGE.match(f.name)
        if not m:
            continue
        name = m["name"]
        if name not in SLUGS:
            raise SystemExit(f'No slug for "{name}". Add it to SLUGS in {Path(__file__).name} and run again.')
        pages.append((f, SLUGS[name], int(m["n"] or 1)))

    OUT.mkdir(parents=True, exist_ok=True)
    for f, slug, n in pages:
        img = Image.open(f)
        # Browsers treat untagged JPEGs as sRGB, so convert from the scan's own profile first.
        icc = img.info.get("icc_profile")
        if icc:
            img = ImageCms.profileToProfile(img, ImageCms.ImageCmsProfile(io.BytesIO(icc)), SRGB,
                                            renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC, outputMode="RGB")
        img = img.convert("RGB")
        img.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
        out = OUT / f"{slug}-p{n}.jpg"
        img.save(out, "JPEG", quality=84, optimize=True, progressive=True)  # writes no EXIF/GPS
        print(f"{out.name}: {img.width}x{img.height}, {out.stat().st_size // 1024} KB")
    print(f"{len(pages)} pages, {len({s for _, s, _ in pages})} recipes -> {OUT}")


if __name__ == "__main__":
    main()
