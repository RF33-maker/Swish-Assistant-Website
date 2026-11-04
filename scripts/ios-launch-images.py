"""Builds the iOS launch image and the web intro's logo from the app icon.

The launch screen (ios/App/App/Base.lproj/LaunchScreen.storyboard) shows
Splash.imageset scaled to fill the screen, so the hoop ends up centred at
LAUNCH_MARK * max(screen width, height) / LAUNCH_IMAGE points. AppIntro.tsx
draws its hoop at that same size so the web view takes over without a jump.

Both outputs frame the hoop exactly as the site header's logo
(client/src/assets/Swish Assistant Logo.png) does, so the intro's hoop can
land on the header logo and match it pixel for pixel.

    python3 scripts/ios-launch-images.py
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ICON = ROOT / "ios/App/App/Assets.xcassets/AppIcon.appiconset/swish-logo-1024.png"
HEADER_LOGO = ROOT / "client/src/assets/Swish Assistant Logo.png"
SPLASH_DIR = ROOT / "ios/App/App/Assets.xcassets/Splash.imageset"
WEB_MARK = ROOT / "client/src/assets/swish-mark-512.png"

LAUNCH_IMAGE = 2732   # the storyboard's Splash image is square
LAUNCH_MARK = 480     # hoop tile size inside it; mirrored in AppIntro.tsx
WEB_SIZE = 512

def solid_bbox(im: Image.Image):
    """Bounds of the opaque pixels, ignoring the icon's soft shadow halo."""
    return im.getchannel("A").point(lambda a: 255 if a > 128 else 0).getbbox()

def framed(size: int) -> Image.Image:
    """The icon's hoop on a transparent square, framed like the header logo."""
    header = Image.open(HEADER_LOGO).convert("RGBA")
    hb = solid_bbox(header)
    icon = Image.open(ICON).convert("RGBA")
    ib = solid_bbox(icon)
    hoop = icon.crop(ib)
    # Scale so the hoop's height takes the same share of the tile as in the header logo.
    target_h = round((hb[3] - hb[1]) / header.height * size)
    hoop = hoop.resize((round(hoop.width * target_h / hoop.height), target_h), Image.LANCZOS)
    tile = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    # Same vertical offset as the header logo, horizontally centred.
    top = round(hb[1] / header.height * size)
    tile.alpha_composite(hoop, ((size - hoop.width) // 2, top))
    return tile

mark = framed(WEB_SIZE)
mark.save(WEB_MARK, optimize=True)

launch = Image.new("RGBA", (LAUNCH_IMAGE, LAUNCH_IMAGE), (0, 0, 0, 0))
tile = framed(LAUNCH_MARK)
launch.alpha_composite(tile, ((LAUNCH_IMAGE - LAUNCH_MARK) // 2, (LAUNCH_IMAGE - LAUNCH_MARK) // 2))
for name in ("splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"):
    launch.save(SPLASH_DIR / name, optimize=True)
print("wrote", WEB_MARK.relative_to(ROOT), "and 3 launch images")
