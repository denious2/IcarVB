#!/usr/bin/env python3
"""Генератор графических PNG-оверлеев (RGBA 1920x1080) для комикс-драматургии и Sin City акцентов в Icar-VB.

Применялось в проекте: NOMOEX-32 («The School Of Life» — Lyric Video / Comic Edition).

Создаёт в projects/<клип>/media/comic-overlays/:
  1) sincity_cctv_rec.png    — красный диод «● REC» и угловые рамки камеры CCTV (акцент Sin City)
  2) sincity_scanner_beam.png — горизонтальный красный лазерный луч сканера CORPOL
  3) flipclock_1200_red.png  — перекидное механическое табло «12:00» с красными цифрами для кульминации 03:16
  4) kbd_boil_1.png, kbd_boil_2.png, kbd_boil_3.png — 3-кадровый «кипящий» слой (8–12 fps)
     разлетающихся клавиш и ударных комикс-линий для сцены удара по клавиатуре (00:12–00:14)
  5) kbd_ghost_trail.png     — призрачный шлейф удара кибер-руки (ghost trail)

Зависимости: только стандартный Python 3 (zlib, struct, math, random). Полностью детерминированный.
"""

import argparse
import math
import random
import struct
import zlib
from pathlib import Path

W, H = 1920, 1080


class Canvas:
    """Быстрый RGBA-холст на bytearray с альфа-блендингом и базовыми примитивами."""

    def __init__(self, width: int = W, height: int = H):
        self.w = width
        self.h = height
        self.buf = bytearray(width * height * 4)

    def blend_pixel(self, x: int, y: int, r: int, g: int, b: int, a: int) -> None:
        if x < 0 or x >= self.w or y < 0 or y >= self.h or a <= 0:
            return
        idx = (y * self.w + x) * 4
        if a >= 255:
            self.buf[idx] = r
            self.buf[idx + 1] = g
            self.buf[idx + 2] = b
            self.buf[idx + 3] = 255
            return
        da = self.buf[idx + 3]
        if da == 0:
            self.buf[idx] = r
            self.buf[idx + 1] = g
            self.buf[idx + 2] = b
            self.buf[idx + 3] = a
            return
        sa = a / 255.0
        inv = 1.0 - sa
        out_a = sa + (da / 255.0) * inv
        if out_a <= 1e-6:
            return
        self.buf[idx] = int((r * sa + self.buf[idx] * (da / 255.0) * inv) / out_a)
        self.buf[idx + 1] = int((g * sa + self.buf[idx + 1] * (da / 255.0) * inv) / out_a)
        self.buf[idx + 2] = int((b * sa + self.buf[idx + 2] * (da / 255.0) * inv) / out_a)
        self.buf[idx + 3] = min(255, int(out_a * 255.0))

    def fill_rect(self, x0: int, y0: int, x1: int, y1: int, r: int, g: int, b: int, a: int) -> None:
        x0 = max(0, min(self.w, x0))
        x1 = max(0, min(self.w, x1))
        y0 = max(0, min(self.h, y0))
        y1 = max(0, min(self.h, y1))
        if x0 >= x1 or y0 >= y1 or a <= 0:
            return
        if a >= 255:
            row_bytes = bytes((r, g, b, 255)) * (x1 - x0)
            for y in range(y0, y1):
                st = (y * self.w + x0) * 4
                self.buf[st : st + len(row_bytes)] = row_bytes
        else:
            for y in range(y0, y1):
                for x in range(x0, x1):
                    self.blend_pixel(x, y, r, g, b, a)

    def stroke_rect(self, x0: int, y0: int, x1: int, y1: int, t: int, r: int, g: int, b: int, a: int) -> None:
        self.fill_rect(x0, y0, x1, y0 + t, r, g, b, a)
        self.fill_rect(x0, y1 - t, x1, y1, r, g, b, a)
        self.fill_rect(x0, y0, x0 + t, y1, r, g, b, a)
        self.fill_rect(x1 - t, y0, x1, y1, r, g, b, a)

    def fill_circle(self, cx: float, cy: float, radius: float, r: int, g: int, b: int, a: int, soft: float = 0.0) -> None:
        x0 = max(0, int(cx - radius - 2))
        x1 = min(self.w - 1, int(cx + radius + 2))
        y0 = max(0, int(cy - radius - 2))
        y1 = min(self.h - 1, int(cy + radius + 2))
        for y in range(y0, y1 + 1):
            dy = y - cy
            for x in range(x0, x1 + 1):
                dx = x - cx
                d = math.hypot(dx, dy)
                if d <= radius:
                    if soft > 0.0:
                        k = max(0.0, 1.0 - (d / radius) ** soft)
                        self.blend_pixel(x, y, r, g, b, int(a * k))
                    else:
                        self.blend_pixel(x, y, r, g, b, a)

    def draw_thick_line(self, x0: float, y0: float, x1: float, y1: float, thickness: float, r: int, g: int, b: int, a: int) -> None:
        steps = max(1, int(math.hypot(x1 - x0, y1 - y0) * 1.3))
        rad = max(1, int(thickness * 0.5))
        for i in range(steps + 1):
            t = i / steps
            px = int(round(x0 + (x1 - x0) * t))
            py = int(round(y0 + (y1 - y0) * t))
            self.fill_rect(px - rad, py - rad, px + rad + 1, py + rad + 1, r, g, b, a)

    def draw_rotated_box(
        self,
        cx: float,
        cy: float,
        bw: float,
        bh: float,
        angle_deg: float,
        fill_rgba: tuple[int, int, int, int],
        border_rgba: tuple[int, int, int, int],
        border_w: int = 3,
    ) -> None:
        rad = math.radians(angle_deg)
        ca, sa = math.cos(rad), math.sin(rad)
        hw, hh = bw * 0.5, bh * 0.5
        diag = math.hypot(hw, hh) + 4
        x0 = max(0, int(cx - diag))
        x1 = min(self.w - 1, int(cx + diag))
        y0 = max(0, int(cy - diag))
        y1 = min(self.h - 1, int(cy + diag))
        fr, fg, fb, fa = fill_rgba
        br, bg, bb, ba = border_rgba
        for y in range(y0, y1 + 1):
            dy = y - cy
            for x in range(x0, x1 + 1):
                dx = x - cx
                lx = dx * ca + dy * sa
                ly = -dx * sa + dy * ca
                if abs(lx) <= hw and abs(ly) <= hh:
                    if abs(lx) >= hw - border_w or abs(ly) >= hh - border_w:
                        self.blend_pixel(x, y, br, bg, bb, ba)
                    else:
                        self.blend_pixel(x, y, fr, fg, fb, fa)

    def save_png(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        stride = self.w * 4
        raw = bytearray()
        for y in range(self.h):
            raw.append(0)
            st = y * stride
            raw.extend(self.buf[st : st + stride])
        comp = zlib.compress(bytes(raw), level=6)

        def chunk(tag: bytes, data: bytes) -> bytes:
            return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

        ihdr = struct.pack(">IIBBBBB", self.w, self.h, 8, 6, 0, 0, 0)
        png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", comp) + chunk(b"IEND", b"")
        path.write_bytes(png)


# Чёткий индустриальный 5x7 пиксель-вектор для надписей «REC» и «CORPOL»
FONT_5X7 = {
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def draw_pixel_text(c: Canvas, text: str, x0: int, y0: int, scale: int, rgba: tuple[int, int, int, int]) -> None:
    r, g, b, a = rgba
    cx = x0
    for ch in text:
        glyph = FONT_5X7.get(ch, FONT_5X7[" "])
        for row_i, row in enumerate(glyph):
            for col_i, bit in enumerate(row):
                if bit == "1":
                    c.fill_rect(cx + col_i * scale, y0 + row_i * scale, cx + (col_i + 1) * scale, y0 + (row_i + 1) * scale, r, g, b, a)
        cx += 6 * scale


def draw_splitflap_digit(c: Canvas, digit: str, x0: int, y0: int, w: int, h: int, color: tuple[int, int, int]) -> None:
    """Рисует крупную цифру перекидного механического табло (1, 2 или 0) с разрывом посередине."""
    r, g, b = color
    t = max(24, int(w * 0.22))
    # Верхняя и нижняя половины карточки
    c.fill_rect(x0, y0, x0 + w, y0 + h, 14, 15, 18, 248)
    c.stroke_rect(x0, y0, x0 + w, y0 + h, 4, 58, 62, 70, 235)

    px0, px1 = x0 + int(w * 0.18), x0 + int(w * 0.82)
    py0, py1 = y0 + int(h * 0.14), y0 + int(h * 0.86)
    ym = (py0 + py1) // 2

    if digit == "1":
        rx = x0 + int(w * 0.56)
        c.fill_rect(rx, py0, rx + t, py1, r, g, b, 255)
        c.fill_rect(rx - t, py0, rx, py0 + t, r, g, b, 255)
        c.fill_rect(px0 + int(w * 0.1), py1 - t, px1, py1, r, g, b, 255)
    elif digit == "2":
        c.fill_rect(px0, py0, px1, py0 + t, r, g, b, 255)
        c.fill_rect(px1 - t, py0, px1, ym + t // 2, r, g, b, 255)
        c.fill_rect(px0, ym - t // 2, px1, ym + t // 2, r, g, b, 255)
        c.fill_rect(px0, ym - t // 2, px0 + t, py1, r, g, b, 255)
        c.fill_rect(px0, py1 - t, px1, py1, r, g, b, 255)
    elif digit == "0":
        c.fill_rect(px0, py0, px1, py0 + t, r, g, b, 255)
        c.fill_rect(px0, py1 - t, px1, py1, r, g, b, 255)
        c.fill_rect(px0, py0, px0 + t, py1, r, g, b, 255)
        c.fill_rect(px1 - t, py0, px1, py1, r, g, b, 255)

    # Чёрная щель перекидного шарнира строго по центру карточки
    mid_y = y0 + h // 2
    c.fill_rect(x0 - 2, mid_y - 5, x0 + w + 2, mid_y + 5, 4, 4, 6, 255)
    c.fill_rect(x0 + 6, mid_y - 12, x0 + 20, mid_y + 12, 34, 36, 42, 255)
    c.fill_rect(x0 + w - 20, mid_y - 12, x0 + w - 6, mid_y + 12, 34, 36, 42, 255)


def make_sincity_cctv_rec(out_path: Path) -> None:
    """Красный диод REC + строгие HUD-уголки CCTV в стиле Sin City."""
    c = Canvas()
    # Тёмная подложка под блок REC в правом верхнем углу (с чистым отступом от уголка рамки)
    c.fill_rect(1608, 74, 1820, 144, 8, 8, 10, 195)
    c.stroke_rect(1608, 74, 1820, 144, 2, 229, 9, 20, 200)
    # Светящийся красный диод Sin City
    c.fill_circle(1650, 109, 30, 229, 9, 20, 95, soft=1.4)
    c.fill_circle(1650, 109, 15, 255, 24, 36, 255)
    c.fill_circle(1645, 104, 4, 255, 195, 195, 230)
    # Надпись REC
    draw_pixel_text(c, "REC", 1686, 88, 6, (245, 245, 245, 245))

    # Чёткие красные угловые прицельные уголки камеры (4 угла экрана)
    red = (229, 9, 20, 215)
    L = 54
    T = 4
    for (x0, y0, dx, dy) in [(48, 48, 1, 1), (1872, 48, -1, 1), (48, 1032, 1, -1), (1872, 1032, -1, -1)]:
        c.fill_rect(min(x0, x0 + dx * L), min(y0, y0 + dy * T), max(x0, x0 + dx * L), max(y0, y0 + dy * T), *red)
        c.fill_rect(min(x0, x0 + dx * T), min(y0, y0 + dy * L), max(x0, x0 + dx * T), max(y0, y0 + dy * L), *red)

    c.save_png(out_path)


def make_sincity_scanner_beam(out_path: Path) -> None:
    """Красный горизонтальный луч оптического сканера CORPOL (движется по вертикали CSS-анимацией)."""
    c = Canvas()
    cy = H // 2
    # Мягкий вертикальный ореол красного лазера
    for dy in range(-44, 45):
        dist = abs(dy) / 44.0
        alpha = int(145 * ((1.0 - dist) ** 2.4))
        if alpha > 2:
            c.fill_rect(0, cy + dy, W, cy + dy + 1, 229, 9, 24, alpha)
    # Бритвенное яркое ядро луча
    c.fill_rect(0, cy - 3, W, cy + 4, 255, 34, 48, 245)
    c.fill_rect(0, cy - 1, W, cy + 2, 255, 190, 195, 255)
    # Тонкие измерительные риски сканера по краям
    for x in range(80, W - 80, 120):
        c.fill_rect(x, cy - 14, x + 2, cy + 14, 255, 55, 65, 170)
    c.save_png(out_path)


def make_flipclock_1200_red(out_path: Path) -> None:
    """Перекидное табло 12:00 в нуарном корпусе с красными цифрами Sin City для 03:16."""
    c = Canvas()
    # Внешний металлический корпус табло строго по центру кадра
    bx0, by0, bx1, by1 = 440, 300, 1480, 780
    c.fill_rect(bx0 - 18, by0 - 18, bx1 + 18, by1 + 18, 6, 7, 9, 238)
    c.stroke_rect(bx0 - 18, by0 - 18, bx1 + 18, by1 + 18, 4, 95, 100, 110, 210)
    c.fill_rect(bx0, by0, bx1, by1, 10, 11, 14, 250)

    # Тонкая верхняя полоска статуса CORPOL OVERRIDE + красный светодиод
    c.fill_circle(482, 332, 14, 229, 9, 20, 120, soft=1.4)
    c.fill_circle(482, 332, 7, 255, 26, 36, 255)
    draw_pixel_text(c, "CORPOL SYNC 00", 510, 320, 3, (170, 178, 186, 210))

    # 4 перекидные карточки: 1 2 : 0 0 в красном Sin City
    crimson = (238, 22, 34)
    cw, ch = 192, 332
    y_card = 392
    draw_splitflap_digit(c, "1", 495, y_card, cw, ch, crimson)
    draw_splitflap_digit(c, "2", 712, y_card, cw, ch, crimson)
    # Двоеточие
    c.fill_circle(960, y_card + 112, 16, 255, 28, 40, 255)
    c.fill_circle(960, y_card + 220, 16, 255, 28, 40, 255)
    draw_splitflap_digit(c, "0", 1016, y_card, cw, ch, crimson)
    draw_splitflap_digit(c, "0", 1233, y_card, cw, ch, crimson)

    c.save_png(out_path)


def make_keyboard_boil_frames(out_dir: Path) -> None:
    """3-кадровый комикс-слой «кипящих» разлетающихся клавиш + ударные спидлайны (00:12–00:14)."""
    # Базовые координаты 16 разлетающихся клавиш вокруг центра удара (960, 620)
    base_keys = [
        (520, 420, 74, 68, -28),
        (640, 310, 66, 62, 19),
        (770, 260, 72, 66, -14),
        (1140, 250, 70, 64, 24),
        (1290, 320, 76, 70, -21),
        (1410, 440, 68, 62, 34),
        (430, 560, 64, 60, -42),
        (1490, 580, 74, 68, 29),
        (560, 740, 72, 66, 17),
        (1340, 760, 70, 64, -31),
        (700, 820, 62, 58, -12),
        (1190, 840, 68, 62, 22),
        (380, 350, 54, 50, -37),
        (1540, 360, 56, 52, 41),
        (860, 190, 58, 54, 11),
        (1040, 195, 60, 56, -18),
    ]
    rng = random.Random(32012)
    for frame_idx in range(1, 4):
        c = Canvas()
        # 1. Комиксные радиальные ударные спидлайны от точки удара кулака/руки
        cx_imp, cy_imp = 960.0, 590.0
        for s_i in range(28):
            ang = math.radians(s_i * (360.0 / 28.0) + rng.uniform(-3.5, 3.5))
            r0 = rng.uniform(220.0, 360.0)
            r1 = rng.uniform(520.0, 920.0)
            x0, y0 = cx_imp + math.cos(ang) * r0, cy_imp + math.sin(ang) * r0
            x1, y1 = cx_imp + math.cos(ang) * r1, cy_imp + math.sin(ang) * r1
            c.draw_thick_line(x0, y0, x1, y1, rng.uniform(2.5, 5.5), 245, 245, 245, rng.randint(155, 235))

        # 2. Разлетающиеся клавиши (чёрный корпус, толстая белая обводка, светлая верхняя грань)
        for (kx, ky, kw, kh, ka) in base_keys:
            jx = kx + rng.uniform(-14.0, 14.0)
            jy = ky + rng.uniform(-12.0, 12.0)
            ja = ka + rng.uniform(-9.0, 9.0)
            # Тень-сдвиг
            c.draw_rotated_box(jx + 7, jy + 9, kw, kh, ja, (0, 0, 0, 160), (0, 0, 0, 160), 2)
            # Сама клавиша
            c.draw_rotated_box(jx, jy, kw, kh, ja, (16, 16, 18, 245), (242, 242, 242, 245), 4)
            # Внутренний блик клавиши
            c.draw_rotated_box(jx - 3, jy - 3, kw * 0.62, kh * 0.56, ja, (38, 40, 44, 220), (210, 210, 210, 190), 2)

        c.save_png(out_dir / f"kbd_boil_{frame_idx}.png")


def make_keyboard_ghost_trail(out_path: Path) -> None:
    """Призрачный шлейф удара руки (ghost trail) — тонкие эхо-штрихи и ударная волна без грубых полос."""
    c = Canvas()
    cx, cy = 960.0, 600.0
    # 3 смещённые полупрозрачные ударные дуги (эхо движения кулака/кибер-руки с убывающей прозрачностью)
    for step, (dx, dy, rad, alpha) in enumerate([(-64, -92, 250.0, 48), (-34, -48, 225.0, 88), (-10, -14, 195.0, 140)]):
        for deg in range(-155, -25, 2):
            a0 = math.radians(deg)
            a1 = math.radians(deg + 2)
            x0, y0 = cx + dx + math.cos(a0) * rad, cy + dy + math.sin(a0) * rad
            x1, y1 = cx + dx + math.cos(a1) * rad, cy + dy + math.sin(a1) * rad
            c.draw_thick_line(x0, y0, x1, y1, 5 - step, 235, 240, 246, alpha)
        c.fill_circle(cx + dx * 0.4, cy + dy * 0.4, 155, 255, 255, 255, int(alpha * 0.16), soft=2.2)
    c.save_png(out_path)


def main() -> int:
    parser = argparse.ArgumentParser(description="Генератор комикс-оверлеев и Sin City акцентов для Icar-VB (NOMOEX-32).")
    parser.add_argument("--project", default="NOMOEX-32", help="Имя папки клипа внутри projects/ (по умолчанию NOMOEX-32)")
    args = parser.parse_args()

    engine_root = Path(__file__).resolve().parents[2]
    proj_dir = engine_root / "projects" / args.project
    if not proj_dir.is_dir():
        raise SystemExit(f"Проект не найден: {proj_dir}")

    out_dir = proj_dir / "media" / "comic-overlays"
    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"=== Генерация графических комикс-оверлеев для {args.project} ===")

    make_sincity_cctv_rec(out_dir / "sincity_cctv_rec.png")
    print("  OK: media/comic-overlays/sincity_cctv_rec.png")

    make_sincity_scanner_beam(out_dir / "sincity_scanner_beam.png")
    print("  OK: media/comic-overlays/sincity_scanner_beam.png")

    make_flipclock_1200_red(out_dir / "flipclock_1200_red.png")
    print("  OK: media/comic-overlays/flipclock_1200_red.png")

    make_keyboard_boil_frames(out_dir)
    print("  OK: media/comic-overlays/kbd_boil_1..3.png")

    make_keyboard_ghost_trail(out_dir / "kbd_ghost_trail.png")
    print("  OK: media/comic-overlays/kbd_ghost_trail.png")

    print("Готово.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
