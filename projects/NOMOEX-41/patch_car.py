#!/usr/bin/env python3
"""Эксперимент супер-детализации кропа машины с бесшовной вклейкой обратно в кадр.

Шаг 1: python patch_car.py crop
  — Вырезает 16:9 фрагмент вокруг машины из 8998_detailed и сохраняет координаты в _crop_info.json.

Шаг 2: python patch_car.py blend "<путь_к_улучшенному_кропу>"
  — Масштабирует базовый кадр до нативного разрешения улучшенного кропа (~2K),
    подгоняет цветовой тон по краю, мягко вклеивает по размытой маске и сохраняет:
      * 8998_super_2k.jpg      — итоговый полноразмерный кадр
      * 8998_compare_zoom.jpg  — сравнение машины крупно (Оригинал | 1K | Вклейка 2K)
"""

import json
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageOps

DIR = Path(__file__).resolve().parent
ORIG_PATH = DIR / "8998.jpg"
BASE_1K_PATH = Path(
    r"C:\Users\webpr\.gemini\antigravity-cli\brain\cd448a11-a895-403d-974e-9d235704848b\8998_detailed_1797522593960.jpg"
)
CROP_PATH = DIR / "_car_crop_16x9.png"
INFO_PATH = DIR / "_crop_info.json"
OUT_FINAL = DIR / "8998_super_2k.jpg"
OUT_COMPARE = DIR / "8998_compare_zoom.jpg"


def do_crop() -> int:
    with Image.open(ORIG_PATH) as im_orig:
        im_orig = ImageOps.exif_transpose(im_orig)
        ow, oh = im_orig.size

    src_path = BASE_1K_PATH if BASE_1K_PATH.is_file() else (DIR / "8998_detailed.jpg")
    if not src_path.is_file():
        raise SystemExit(f"Не найден базовый 1K файл: {src_path}")

    with Image.open(src_path) as im_base:
        im_base = ImageOps.exif_transpose(im_base).convert("RGB")
        bw, bh = im_base.size

        # Кроп 16:9 вокруг красной машины (x: 10%..86%, центр по y ~ 35.5%)
        x0 = int(round(bw * 0.10))
        x1 = int(round(bw * 0.86))
        cw = x1 - x0
        ch = int(round(cw * 9 / 16))
        yc = int(round(bh * 0.355))
        y0 = max(0, yc - ch // 2)
        y1 = min(bh, y0 + ch)
        y0 = y1 - ch

        crop = im_base.crop((x0, y0, x1, y1))
        crop.save(CROP_PATH)

    info = {
        "orig_size": [ow, oh],
        "base_1k_size": [bw, bh],
        "base_1k_path": str(src_path),
        "crop_box_rel": [x0 / bw, y0 / bh, x1 / bw, y1 / bh],
        "crop_box_px": [x0, y0, x1, y1],
        "crop_size": [cw, ch],
    }
    INFO_PATH.write_text(json.dumps(info, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Оригинал 8998.jpg:  {ow}x{oh}")
    print(f"База 1K:            {bw}x{bh}")
    print(f"Кроп 16:9 вырезан:  {cw}x{ch} -> {CROP_PATH}")
    return 0


def match_border_color(base_region: Image.Image, patch: Image.Image) -> Image.Image:
    """Мягкая подгонка среднего RGB кропа к базе по внешнему кольцу (8% от краёв)."""
    w, h = patch.size
    bx = max(8, int(w * 0.08))
    by = max(8, int(h * 0.08))

    b_px = base_region.load()
    p_px = patch.load()
    sr = sg = sb = 0.0
    cnt = 0
    step = max(1, min(w, h) // 120)
    for y in range(0, h, step):
        for x in range(0, w, step):
            if x < bx or x >= w - bx or y < by or y >= h - by:
                br, bg, bb = b_px[x, y]
                pr, pg, pb = p_px[x, y]
                sr += br - pr
                sg += bg - pg
                sb += bb - pb
                cnt += 1
    if cnt == 0:
        return patch

    dr = max(-18.0, min(18.0, sr / cnt))
    dg = max(-18.0, min(18.0, sg / cnt))
    db = max(-18.0, min(18.0, sb / cnt))
    print(f"Автокоррекция оттенка кропа по краю: dR={dr:+.1f}, dG={dg:+.1f}, dB={db:+.1f}")

    # Быстрая LUT-подгонка по каналам
    lut_r = [max(0, min(255, int(round(i + dr)))) for i in range(256)]
    lut_g = [max(0, min(255, int(round(i + dg)))) for i in range(256)]
    lut_b = [max(0, min(255, int(round(i + db)))) for i in range(256)]
    r, g, b = patch.split()
    return Image.merge("RGB", (r.point(lut_r), g.point(lut_g), b.point(lut_b)))


def make_feather_mask(w: int, h: int) -> Image.Image:
    """Мягкая маска: 0 по краям, плавный переход в 255 по центру (машина + след)."""
    mask = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(mask)
    mx = int(w * 0.10)
    my = int(h * 0.14)
    draw.rounded_rectangle([mx, my, w - mx, h - my], radius=int(min(w, h) * 0.12), fill=255)
    blur_r = max(12, int(min(w, h) * 0.075))
    return mask.filter(ImageFilter.GaussianBlur(radius=blur_r))


def do_blend(enhanced_crop_path: Path) -> int:
    if not INFO_PATH.is_file():
        raise SystemExit("Сначала выполните: python patch_car.py crop")
    if not enhanced_crop_path.is_file():
        raise SystemExit(f"Не найден улучшенный кроп: {enhanced_crop_path}")

    info = json.loads(INFO_PATH.read_text(encoding="utf-8"))
    rx0, ry0, rx1, ry1 = info["crop_box_rel"]
    base_path = Path(info["base_1k_path"])

    with Image.open(enhanced_crop_path) as im_patch:
        im_patch = ImageOps.exif_transpose(im_patch).convert("RGB")
        pw, ph = im_patch.size

        # Подбираем итоговое разрешение кадра так, чтобы улучшенный кроп лёг 1:1 без сжатия!
        target_w = int(round(pw / (rx1 - rx0)))
        with Image.open(base_path) as im_base_raw:
            im_base_raw = ImageOps.exif_transpose(im_base_raw).convert("RGB")
            bw, bh = im_base_raw.size
            target_h = int(round(target_w * bh / bw))
            base_up = im_base_raw.resize((target_w, target_h), Image.Resampling.LANCZOS)

        px0 = int(round(rx0 * target_w))
        py0 = int(round(ry0 * target_h))
        px1 = int(round(rx1 * target_w))
        py1 = int(round(ry1 * target_h))
        box_w, box_h = px1 - px0, py1 - py0

        patch_fit = im_patch.resize((box_w, box_h), Image.Resampling.LANCZOS)
        base_region = base_up.crop((px0, py0, px1, py1))
        patch_matched = match_border_color(base_region, patch_fit)
        mask = make_feather_mask(box_w, box_h)

        final = base_up.copy()
        final.paste(patch_matched, (px0, py0), mask)
        final.save(OUT_FINAL, quality=95, subsampling=0)
        print(f"Итоговый 2K-кадр сохранён: {OUT_FINAL} ({target_w}x{target_h})")

        # Сравнение 3-в-1 (крупный план машины + границы вклейки)
        with Image.open(ORIG_PATH) as im_orig:
            im_orig = ImageOps.exif_transpose(im_orig).convert("RGB")
            orig_up = im_orig.resize((target_w, target_h), Image.Resampling.LANCZOS)

        # Берём область чуть шире кропа, чтобы сразу видеть и машину, и зону шва!
        cx0 = max(0, px0 - int(box_w * 0.08))
        cy0 = max(0, py0 - int(box_h * 0.12))
        cx1 = min(target_w, px1 + int(box_w * 0.08))
        cy1 = min(target_h, py1 + int(box_h * 0.12))

        c_orig = orig_up.crop((cx0, cy0, cx1, cy1))
        c_1k = base_up.crop((cx0, cy0, cx1, cy1))
        c_2k = final.crop((cx0, cy0, cx1, cy1))

        cw, ch = c_orig.size
        hdr = 44
        comp = Image.new("RGB", (cw, (ch + hdr) * 3), (20, 20, 20))
        draw = ImageDraw.Draw(comp)
        for idx, (label, img) in enumerate(
            [
                ("1. ОРИГИНАЛ (8998.jpg)", c_orig),
                ("2. ПРОХОД 1K (целый кадр 9:16)", c_1k),
                (f"3. ВКЛЕЙКА 2K ({target_w}x{target_h}, кроп 16:9 + мягкий шов)", c_2k),
            ]
        ):
            y_off = idx * (ch + hdr)
            draw.text((16, y_off + 12), label, fill=(245, 225, 120))
            comp.paste(img, (0, y_off + hdr))
        comp.save(OUT_COMPARE, quality=92)
        print(f"Сравнение крупно сохранено: {OUT_COMPARE}")
    return 0


def main() -> int:
    if len(sys.argv) < 2 or sys.argv[1] not in ("crop", "blend"):
        print("Использование:\n  python patch_car.py crop\n  python patch_car.py blend <путь_к_кропу>")
        return 1
    if sys.argv[1] == "crop":
        return do_crop()
    if len(sys.argv) < 3:
        raise SystemExit("Укажите путь к улучшенному кропу после blend")
    return do_blend(Path(sys.argv[2]))


if __name__ == "__main__":
    raise SystemExit(main())
