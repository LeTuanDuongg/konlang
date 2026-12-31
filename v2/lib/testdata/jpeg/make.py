# Makes the JPEG test files and their reference pixels (decoded by Pillow, saved as PNG). Run from the repository root:
#   python v2/lib/testdata/jpeg/make.py
# Needs Pillow; the test that uses the files (v2/lib/jpeg_test.kon) does not.
import os, random
from PIL import Image
here = os.path.dirname(os.path.abspath(__file__))
random.seed(7)
def picture(w, h, gray):
    im = Image.new('L' if gray else 'RGB', (w, h))
    px = im.load()
    for y in range(h):
        for x in range(w):
            n = random.randint(-12, 12)
            r = (x * 255 // max(1, w - 1) + n) % 256
            g = (y * 255 // max(1, h - 1) + 2 * n) % 256
            b = ((x ^ y) * 7 + n) % 256
            if (x // 6 + y // 6) % 5 == 0:
                r, g, b = 250, 30, 40
            px[x, y] = (r + g + b) // 3 if gray else (r, g, b)
    return im
cases = [
    ('gray', 37, 29, True, dict(quality=90)),
    ('s444', 37, 29, False, dict(quality=90, subsampling=0)),
    ('s422', 37, 29, False, dict(quality=90, subsampling=1)),
    ('s420', 37, 29, False, dict(quality=90, subsampling=2)),
    ('prog_gray', 41, 23, True, dict(quality=85, progressive=True)),
    ('prog444', 41, 23, False, dict(quality=85, progressive=True, subsampling=0)),
    ('prog420', 64, 48, False, dict(quality=75, progressive=True, subsampling=2)),
    ('restart420', 70, 50, False, dict(quality=80, subsampling=2, restart_marker_blocks=3)),
    ('restart_prog', 70, 50, False, dict(quality=80, progressive=True, subsampling=2, restart_marker_rows=1)),
    ('big420', 160, 120, False, dict(quality=60, subsampling=2, optimize=True)),
]
for name, w, h, gray, opts in cases:
    path = os.path.join(here, name + '.jpg')
    picture(w, h, gray).save(path, 'JPEG', **opts)
    Image.open(path).convert('RGBA').save(os.path.join(here, name + '.png'))
    print(name, os.path.getsize(path), 'bytes')
