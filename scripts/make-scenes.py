"""Draw Rookery's pixel scenery. Standard library only; output is repeatable.

Usage: python3 scripts/make-scenes.py [output folder]
"""
import math, random, struct, sys, zlib
from pathlib import Path

W, H = 480, 270
BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]


def rgb(text):
    return tuple(int(text[i:i + 2], 16) for i in (1, 3, 5))


class Canvas:
    def __init__(self, width=W, height=H):
        self.w, self.h = width, height
        self.px = [[None] * width for _ in range(height)]

    def dot(self, x, y, color, wrap=False):
        x, y = int(x), int(y)
        if wrap:
            x %= self.w
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[y][x] = rgb(color) if isinstance(color, str) else color

    def get(self, x, y):
        return self.px[y][x] if 0 <= x < self.w and 0 <= y < self.h else None

    def rect(self, x, y, w, h, color):
        for yy in range(int(y), int(y + h)):
            for xx in range(int(x), int(x + w)):
                self.dot(xx, yy, color)

    def save(self, path):
        colors, rows = {}, []
        for row in self.px:
            line = bytearray(b'\0')
            for color in row:
                line.append(colors.setdefault(color, len(colors)))
            rows.append(bytes(line))
        if len(colors) > 256:
            raise SystemExit(f'{path} uses too many colours: {len(colors)}')

        def chunk(kind, body):
            return struct.pack('>I', len(body)) + kind + body + struct.pack('>I', zlib.crc32(kind + body))
        palette = b''.join(bytes(color or (0, 0, 0)) for color in colors)
        alpha = bytes(0 if color is None else 255 for color in colors)
        path.write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', self.w, self.h, 8, 3, 0, 0, 0))
                         + chunk(b'PLTE', palette) + chunk(b'tRNS', alpha)
                         + chunk(b'IDAT', zlib.compress(b''.join(rows), 9)) + chunk(b'IEND', b''))
        print(f'{path.name}: {self.w}x{self.h}, {len(colors)} colours, {path.stat().st_size} bytes')


def dither(x, y, amount):
    return amount * 16 > BAYER[y % 4][x % 4] + .5


def gradient(canvas, top, bottom, stops):
    """Banded sky with ordered dithering between neighbouring bands."""
    span = (bottom - top) / (len(stops) - 1)
    for y in range(top, bottom):
        at = (y - top) / span
        band, part = int(at), at - int(at)
        for x in range(canvas.w):
            pick = band + (1 if dither(x, y, max(0, (part - .45) / .55)) else 0)
            canvas.dot(x, y, stops[min(pick, len(stops) - 1)])


def cloud(canvas, cx, cy, scale, rng, colors=('#ffffff', '#e8f5fb', '#c9e6f3')):
    lumps = [(-1.7, .1, .62), (-.85, -.3, .85), (.1, -.62, 1.08), (1.05, -.2, .85), (1.85, .15, .55)]
    lumps = [(x * scale, y * scale, r * scale * rng.uniform(.9, 1.1)) for x, y, r in lumps]
    floor = scale * .55
    for y in range(int(-scale * 2), int(floor) + 1):
        for x in range(int(-scale * 3), int(scale * 3) + 1):
            depth = max((r * r - (x - lx) ** 2 - (y - ly) ** 2 * 1.25 for lx, ly, r in lumps))
            if depth <= 0:
                continue
            tone = 0 if y < floor * .15 - scale * .12 else 1 if y < floor * .75 else 2
            if tone == 0 and y > -scale * .28 and dither(x, y + 50, .35):
                tone = 1
            canvas.dot(cx + x, cy + y, colors[tone], wrap=True)


def ridge(width, base, waves, rng):
    """A tileable hill line: every wave fits the width a whole number of times."""
    phases = [(k, a, rng.uniform(0, math.tau)) for k, a in waves]
    return [base + sum(a * math.sin(math.tau * k * x / width + p) for k, a, p in phases) for x in range(width)]


def hill(canvas, line, light, mid, dark, rim=2, bands=(16, 40)):
    for x, top in enumerate(line):
        for y in range(int(top), canvas.h):
            depth = y - top
            if depth < rim:
                color = light
            elif depth < bands[0]:
                color = light if dither(x, y, max(0, .55 - depth / bands[0] * .7)) else mid
            elif depth < bands[1]:
                color = dark if dither(x, y, (depth - bands[0]) / (bands[1] - bands[0])) else mid
            else:
                color = dark
            canvas.dot(x, y, color)


def tree(canvas, x, y, size, colors, rng, trunk='#8a5a44'):
    dark, mid, light, spark = colors
    canvas.rect(x - max(1, size // 6), y - size // 2, max(2, size // 3), size // 2 + 1, trunk)
    lumps = [(0, -size * 1.15, size * .62), (-size * .42, -size * .78, size * .5), (size * .42, -size * .78, size * .5)]
    for yy in range(int(-size * 2), 1):
        for xx in range(-size, size + 1):
            depth = max(r * r - (xx - lx) ** 2 - (yy - ly) ** 2 for lx, ly, r in lumps)
            if depth <= 0:
                continue
            lit = (-xx - (yy + size) * 1.2) / size
            edge = depth < size * .55
            color = dark if edge and lit < .35 else light if lit > .5 else spark if lit > .3 and dither(xx + 40, yy + 80, .3) else dark if lit < -.55 else mid
            canvas.dot(x + xx, y + yy, color, wrap=True)


def pine(canvas, x, y, size, colors):
    dark, mid, light = colors
    canvas.rect(x - 1, y - 2, 2, 3, '#7a5140')
    for step in range(size):
        part = step % max(3, size // 3)
        half = int(1 + step * .28 + part * .42)
        for xx in range(-half, half + 1):
            canvas.dot(x + xx, y - size - 1 + step, light if xx < -half * .2 and part > 0 else dark if xx > half * .45 or part == max(3, size // 3) - 1 else mid, wrap=True)


STONE = dict(line='#6b5570', light='#fff4dc', base='#f5deb8', shade='#dcb98f', deep='#b98f78', brick='#e6c79c')
ROOF = dict(light='#ff9c7c', base='#ee6f5c', shade='#cc4f55', deep='#97384c')


def wall(canvas, x, y, w, h, battlement=True):
    s = STONE
    for yy in range(h):
        for xx in range(w):
            color = s['light'] if xx < max(1, w // 9) else s['shade'] if xx > w * .74 else s['base']
            if xx > w * .9:
                color = s['deep']
            canvas.dot(x + xx, y + yy, color)
    for row in range(3, h - 2, 6):
        for col in range((row // 6 % 2) * 5 + 3, w - 5, 11):
            canvas.rect(x + col, y + row, 4, 1, s['brick'] if col < w * .7 else s['deep'])
    if battlement:
        for col in range(-2, w + 1, 6):
            canvas.rect(x + col, y - 6, 4, 6, s['light'] if col < w * .3 else s['base'] if col < w * .72 else s['shade'])
        canvas.rect(x - 2, y - 2, w + 4, 3, s['base'])
        canvas.rect(x - 2, y + 1, w + 4, 1, s['deep'])


def cone(canvas, cx, y, half, height):
    for step in range(height):
        reach = max(1, round(half * (step + 1) / height))
        for xx in range(-reach, reach + 1):
            part = (xx + reach) / (2 * reach)
            color = ROOF['light'] if part < .22 else ROOF['base'] if part < .62 else ROOF['shade'] if part < .88 else ROOF['deep']
            if step % 7 == 6 and .1 < part < .92:
                color = ROOF['shade'] if part < .6 else ROOF['deep']
            canvas.dot(cx + xx, y + step, color)


def window(canvas, x, y, w=4, h=7, lit=True):
    canvas.rect(x - 1, y, w + 2, h + 1, STONE['deep'])
    canvas.rect(x, y - 1, w, h + 1, '#5a4a78')
    if lit:
        canvas.rect(x, y + 1, w, h - 1, '#ffd36b')
        canvas.rect(x, y + 1, max(1, w // 2 - 1), h - 1, '#ffedaa')
        canvas.rect(x + w // 2, y, 1, h, '#c98a4b')


def flag(canvas, x, y, color, shade, flip=False):
    canvas.rect(x, y, 1, 15, '#6b5570')
    for step in range(12):
        height = 6 - step // 3 + (1 if step % 6 < 3 else 0)
        for yy in range(max(1, height)):
            canvas.dot(x + (-step - 1 if flip else step + 1), y + yy + (1 if step % 6 >= 3 else 0), shade if yy >= height - 1 else color)


def outline(canvas, color):
    marks = []
    for y in range(canvas.h):
        for x in range(canvas.w):
            if canvas.px[y][x] is None and any(canvas.get(x + dx, y + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                marks.append((x, y))
    for x, y in marks:
        canvas.dot(x, y, color)


def castle():
    c = Canvas(220, 170)
    base = 168
    wall(c, 22, 92, 176, base - 92)                      # curtain wall
    wall(c, 82, 50, 56, 60)                              # keep
    for x, top, width, roof in ((8, 62, 28, 30), (184, 62, 28, 30), (56, 44, 24, 30), (140, 36, 24, 32)):
        wall(c, x, top, width, base - top if x in (8, 184) else 92 - top + 14, battlement=False)
        c.rect(x - 2, top, width + 4, 3, STONE['base'])
        c.rect(x - 2, top + 3, width + 4, 1, STONE['deep'])
        cone(c, x + width // 2, top - roof, width // 2 + 3, roof)
        window(c, x + width // 2 - 2, top + 12, 4, 8)
    cone(c, 110, 8, 20, 30)                              # crown roof
    wall(c, 96, 36, 28, 18, battlement=False)
    window(c, 108, 40, 4, 7)
    for x in (91, 107, 123):
        window(c, x, 66, 5, 9)
    # gate
    for yy in range(38):
        half = 15 if yy > 13 else round(math.sqrt(max(0, 15 ** 2 - (14 - yy) ** 2)))
        for xx in range(-half - 3, half + 4):
            edge = abs(xx) > half
            c.dot(110 + xx, base - 38 + yy, STONE['deep'] if edge else '#5a4a78' if yy < 5 else '#6e4636' if (xx + 60) % 6 == 0 else '#94603f' if xx < 0 else '#83533a')
    c.rect(97, base - 20, 26, 2, '#5a4a78')
    c.dot(108, base - 14, '#ffd36b'); c.dot(112, base - 14, '#ffd36b')
    for x in (44, 64, 152, 172):
        window(c, x, 112, 5, 9)
    # climbing ivy and flowers
    rng = random.Random(8)
    for start, width, reach in ((24, 22, 46), (160, 34, 54), (86, 16, 20)):
        for _ in range(170):
            x = start + rng.random() ** 1.2 * width
            y = base - rng.random() ** 1.4 * reach
            size = rng.choice((1, 2, 2))
            c.rect(x, y, size, size, rng.choice(('#4f9a5a', '#6dbb62', '#8fd271', '#3b7f56')))
        for _ in range(9):
            c.rect(start + rng.random() * width, base - rng.random() * reach * .8, 2, 2, rng.choice(('#ff9cae', '#ffffff', '#ffd36b')))
    for x, y, color, shade, flip in ((110, -6, '#f7b733', '#d98b2b', False), (22, 18, '#5fb7e8', '#3c8dc7', True), (198, 18, '#5fb7e8', '#3c8dc7', False), (68, 0, '#ff9cae', '#e0708a', True), (152, -10, '#ff9cae', '#e0708a', False)):
        flag(c, x, max(0, y), color, shade, flip)
    outline(c, '#5d4866')
    return c


def flowers(canvas, line, rng, count, top=3, depth=60):
    kinds = [('#ffffff', '#ffd36b'), ('#ff9cae', '#fff3b0'), ('#ffd36b', '#ee8a3c'), ('#c9a4f2', '#fff3b0'), ('#ff7f6e', '#ffd36b')]
    for _ in range(count):
        x = rng.randrange(canvas.w)
        y = int(line[x]) + top + int(rng.random() ** 1.3 * depth)
        petal, heart = rng.choice(kinds)
        canvas.dot(x, y + 2, '#3f8a4e', True); canvas.dot(x, y + 3, '#3f8a4e', True)
        for dx, dy in ((0, -1), (-1, 0), (1, 0), (0, 1)):
            canvas.dot(x + dx, y + dy, petal, True)
        canvas.dot(x, y, heart, True)


def tufts(canvas, line, rng, count, color, light, depth=90):
    for _ in range(count):
        x = rng.randrange(canvas.w); y = int(line[x]) + 2 + int(rng.random() * depth)
        for dx, dy in ((-2, 0), (-1, 1), (0, -1), (0, 0), (0, 1), (1, 1), (2, 0)):
            canvas.dot(x + dx, y + dy, light if dx < 0 else color, True)


def main():
    out = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent / 'assets' / 'scenes')
    out.mkdir(parents=True, exist_ok=True)
    rng = random.Random(64)

    sky = Canvas()
    gradient(sky, 0, H, ['#58b4ea', '#6ec2ef', '#8bd0f3', '#a9def5', '#c8ebf6', '#e4f4ee', '#fdf3d6', '#ffe6bd'])
    for y in range(-34, 35):
        for x in range(-34, 35):
            reach = math.hypot(x, y)
            if reach < 15:
                sky.dot(388 + x, 52 + y, '#fff9dd' if reach < 11 else '#ffe68c')
            elif reach < 34 and dither(x + 40, y + 40, (34 - reach) / 30):
                sky.dot(388 + x, 52 + y, '#fdf3d6')
    sky.save(out / 'sky.png')

    clouds = Canvas(W, 150)
    for x, y, scale in ((60, 40, 17), (188, 74, 12), (300, 34, 14), (430, 82, 19), (118, 118, 8), (356, 112, 9), (246, 122, 7)):
        cloud(clouds, x, y, scale, rng)
    clouds.save(out / 'clouds.png')

    far = Canvas(W, 130)
    back = ridge(W, 34, ((2, 12), (3, 7), (7, 2.5)), rng)
    hill(far, back, '#b9e0c9', '#a3d3bd', '#8fc7b2', bands=(14, 40))
    for x in range(6, W, 11):
        if rng.random() < .55:
            pine(far, x, int(back[x]) + 3, rng.choice((9, 11, 13)), ('#6fae9c', '#86c2aa', '#a3d6b9'))
    front = ridge(W, 66, ((1, 9), (3, 8), (5, 3)), rng)
    hill(far, front, '#b4e08f', '#98d07c', '#7dbd6d', bands=(16, 46))
    for x in range(10, W, 17):
        if rng.random() < .6:
            tree(far, x + rng.randrange(-3, 4), int(front[x]) + 5, rng.choice((8, 10, 12)), ('#4d9a63', '#66b56c', '#93d47b', '#b9e68f'), rng)
    far.save(out / 'hills.png')

    castle().save(out / 'castle.png')

    near = Canvas(W, 140)
    line = ridge(W, 26, ((1, 10), (2, 5), (5, 2)), rng)
    hill(near, line, '#a8dc6f', '#86c95e', '#5fa957', rim=3, bands=(34, 96))
    tufts(near, line, rng, 150, '#5fa957', '#b9e87f')
    flowers(near, line, rng, 74, depth=84)
    near.save(out / 'meadow.png')

    # A calm strip for headers and cards.
    strip = Canvas(W, 96)
    gradient(strip, 0, 96, ['#8bd0f3', '#a9def5', '#c8ebf6', '#e4f4ee', '#fdf3d6'])
    for x, y, scale in ((70, 24, 9), (210, 38, 7), (350, 20, 11), (452, 42, 6)):
        cloud(strip, x, y, scale, rng)
    a = ridge(W, 62, ((2, 7), (5, 3)), rng); hill(strip, a, '#b9e0c9', '#a3d3bd', '#8fc7b2', bands=(10, 30))
    b = ridge(W, 76, ((1, 5), (3, 4)), rng); hill(strip, b, '#a8dc6f', '#86c95e', '#5fa957', bands=(10, 24))
    for x in range(12, W, 23):
        if rng.random() < .7:
            tree(strip, x, int(b[x]) + 4, rng.choice((7, 9, 11)), ('#4d9a63', '#66b56c', '#93d47b', '#b9e68f'), rng)
    flowers(strip, b, rng, 34, depth=14)
    strip.save(out / 'strip.png')


if __name__ == '__main__':
    main()
