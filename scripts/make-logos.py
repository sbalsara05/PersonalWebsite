"""Turns the logo files in assets/logos/ into single-colour masks in public/logos/.

Each output is white on transparent; the scene tints it silver and projects it onto the car, the way a
logo is moulded into a tyre or etched into metal. Darker parts of a logo come out more opaque, so the
Wolters Kluwer globe keeps its grid as lighter and darker squares.

Run: python3 scripts/make-logos.py
"""
from pathlib import Path

import numpy as np
from PIL import Image

SRC = Path(__file__).resolve().parent.parent / "assets" / "logos"
OUT = Path(__file__).resolve().parent.parent / "public" / "logos"


def on_white(path):
    """RGB float image with any transparency composited onto white."""
    im = Image.open(path).convert("RGBA")
    a = np.asarray(im).astype(float) / 255
    rgb, alpha = a[..., :3], a[..., 3:4]
    return rgb * alpha + (1 - alpha)


def mask_from_light_bg(rgb, gain):
    """Logo on a white background: opacity grows with how far a pixel is from white."""
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722])
    return np.clip((1 - lum) * gain, 0, 1)


def mask_from_dark_bg(rgb, gain):
    """Logo on a dark background: opacity grows with distance from the corner colour."""
    bg = rgb[2, 2]
    return np.clip(np.abs(rgb - bg).sum(-1) * gain, 0, 1)


def save(name, alpha, scale=1):
    ys, xs = np.where(alpha > 0.04)
    pad = 4
    alpha = alpha[max(ys.min() - pad, 0): ys.max() + pad + 1, max(xs.min() - pad, 0): xs.max() + pad + 1]
    out = np.zeros(alpha.shape + (4,), np.uint8)
    out[..., :3] = 255
    out[..., 3] = (alpha * 255).round()
    im = Image.fromarray(out, "RGBA")
    if scale != 1:
        im = im.resize((im.width * scale, im.height * scale), Image.LANCZOS)
    OUT.mkdir(parents=True, exist_ok=True)
    im.save(OUT / f"{name}.png", optimize=True)
    print(f"public/logos/{name}.png {im.size}")


save("wolters-kluwer", mask_from_light_bg(on_white(SRC / "wolters-kluwer.png"), 1.9))
save("burrow", mask_from_light_bg(on_white(SRC / "burrow.png"), 2.2))
save("funnel", mask_from_light_bg(on_white(SRC / "funnel.png"), 1.6))

# ACM: keep the A-gear-M mark and drop the "Student Chapter" line under it, which would be unreadable
# at tyre size. The cut is the first empty row between the two.
acm = mask_from_dark_bg(on_white(SRC / "acm.png"), 1.4)
occupied = (acm > 0.15).sum(1)
rows = np.where(occupied > 0)[0]
mark_end = next(r for r in range(rows.min() + 60, acm.shape[0]) if occupied[r] == 0)
acm[mark_end:] = 0
save("acm", acm, scale=3)

# Forge: the source is a "2025 wrapped" graphic; keep only the orange icon and wordmark at the top.
# Opacity comes from how orange a pixel is, which also drops the thin black lines that cross it.
forge = np.asarray(Image.open(SRC / "forge.png").convert("RGB")).astype(float) / 255
forge = forge[58:118]
save("forge", np.clip((forge[..., 0] - forge[..., 2] - 0.12) * 2.6, 0, 1), scale=6)

# Rev: the four-point star, as a solid silhouette (its shading is lost at tyre size anyway).
rev = on_white(SRC / "rev.jpg")
lum = rev @ np.array([0.2126, 0.7152, 0.0722])
save("rev", np.clip((1 - lum - 0.06) * 8, 0, 1), scale=4)

# Within3: white lettering with a green bar. The bar is kept a little fainter, so it still reads as a second tone.
within3 = np.asarray(Image.open(SRC / "within3.png").convert("RGBA")).astype(float) / 255
save("within3", within3[..., 3] * np.where(within3[..., 0] < 0.5, 0.6, 1))

# Earshot: already white dots on transparent; its one red dot becomes the same silver as the rest.
save("earshot", np.asarray(Image.open(SRC / "earshot.png").convert("RGBA")).astype(float)[..., 3] / 255)

# Formula Function: its f(x) wordmark, set in Geist Mono.
save("formula-function", mask_from_light_bg(on_white(SRC / "formula-function.png"), 1))

# Red Hat: the one-colour logo from its brand standards, where the hat band is left out and hat and name share a colour.
# The source is the standards' clear-space figure, so its pale grey guides are dropped too.
redhat = on_white(SRC / "red-hat.png")
hat = np.clip((redhat[..., 0] - redhat[..., 1]) / 0.93, 0, 1)
name = np.clip((0.7 - redhat.max(-1)) / 0.7, 0, 1)
name[:, : np.where(hat.max(0) > 0.5)[0].max() + 4] = 0
save("red-hat", np.maximum(hat, name))
