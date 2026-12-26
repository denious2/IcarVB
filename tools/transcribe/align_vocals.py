#!/usr/bin/env python3
"""
tools/transcribe/align_vocals.py
Точное пословное выравнивание субтитров (T7) для Icar-VB.

Пайплайн (подтверждён экспериментами на шугейзе и индастриал-метале):
  1. Demucs (htdemucs --two-stems=vocals) -> чистый data/vocals.wav (кэшируется).
  2. Построчный Forced Alignment (stable-ts поверх faster-whisper) вокруг грубых якорей строк.
     Автоматически разворачивает числа (0,01 / -170 / 300) в пропеваемые русские слова
     и схлопывает их таймкоды обратно в оригинальные авторские токены.
  3. Условный RMS onset/offset snap по энергии vocals.wav (только для одиночных слов
     или при низкой уверенности/прилипании к краю окна — без срыва на гитарном bleed).
  4. Выход: data/words.json + уточнённый media/subtitles.srt.
"""

import argparse
import datetime
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path


# === Конвертер русских чисел для Forced Alignment (сохраняет авторское написание в титрах) ===
_UNITS_M = ["ноль", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"]
_UNITS_F = ["ноль", "одна", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"]
_TEENS = [
    "десять", "одиннадцать", "двенадцать", "тринадцать", "четырнадцать",
    "пятнадцать", "шестнадцать", "семнадцать", "восемнадцать", "девятнадцать",
]
_TENS = ["", "", "двадцать", "тридцать", "сорок", "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто"]
_HUNDREDS = ["", "сто", "двести", "триста", "четыреста", "пятьсот", "шестьсот", "семьсот", "восемьсот", "девятьсот"]


def _int_to_ru(n: int, feminine: bool = False) -> list[str]:
    if n < 0:
        return ["минус"] + _int_to_ru(-n, feminine=feminine)
    if n == 0:
        return ["ноль"]
    words = []
    if n >= 1000:
        th = n // 1000
        words.extend(_int_to_ru(th, feminine=True))
        rem10, rem100 = th % 10, th % 100
        if rem10 == 1 and rem100 != 11:
            words.append("тысяча")
        elif 2 <= rem10 <= 4 and not (12 <= rem100 <= 14):
            words.append("тысячи")
        else:
            words.append("тысяч")
        n %= 1000
    if n >= 100:
        words.append(_HUNDREDS[n // 100])
        n %= 100
    if 10 <= n <= 19:
        words.append(_TEENS[n - 10])
    else:
        if n >= 20:
            words.append(_TENS[n // 10])
            n %= 10
        if n > 0:
            words.append((_UNITS_F if feminine else _UNITS_M)[n])
    return words


def expand_ru_number_token(token: str) -> list[str]:
    """Разворачивает числовой токен (например '0,01.', '-170.', '300') в пропеваемые слова."""
    core = re.sub(r"^[^\w\-+]+|[^\w]+$", "", token)
    if not core:
        return [token]
    # Десятичная дробь: 0,01 или -1.5
    m_dec = re.fullmatch(r"([+-]?)(\d+)[,.](\d+)", core)
    if m_dec:
        sign, int_part, frac_part = m_dec.groups()
        out = []
        if sign == "-":
            out.append("минус")
        out.extend(_int_to_ru(int(int_part), feminine=False))
        out.append("целых")
        # Ведущие нули после запятой пропеваются: 0,01 -> "ноль одна"
        lead_zeros = len(frac_part) - len(frac_part.lstrip("0"))
        for _ in range(lead_zeros):
            out.append("ноль")
        rest = frac_part.lstrip("0")
        if rest:
            out.extend(_int_to_ru(int(rest), feminine=True))
        return out
    # Целое число: -170, 300, 0
    m_int = re.fullmatch(r"([+-]?)(\d+)", core)
    if m_int:
        sign, digits = m_int.groups()
        val = int(digits)
        if val <= 99999:
            out = ["минус"] if sign == "-" else []
            out.extend(_int_to_ru(val, feminine=False))
            return out
    return [token]


def tokenize_display_line(text: str) -> list[str]:
    """
    Разбивает строку на отображаемые токены.
    Склеивает одиночный знак '-' перед числом ('- 170.' -> '-170.'), чтобы он не стал отдельным пустым словом.
    """
    text = re.sub(r"(^|[\s:(])-\s+(\d)", r"\1-\2", text.strip())
    return [t for t in text.split() if t]


def prepare_alignment_mapping(text: str, language: str):
    """
    Возвращает (display_tokens, align_words_flat, span_counts),
    где span_counts[i] — сколько развёрнутых слов соответствует display_tokens[i].
    """
    display_tokens = tokenize_display_line(text)
    align_words = []
    span_counts = []
    for tok in display_tokens:
        if language == "ru":
            expanded = expand_ru_number_token(tok)
        else:
            expanded = [tok]
        # Убираем пунктуацию из align-слов, чтобы stable-ts не спотыкался
        cleaned = [re.sub(r"[^\wа-яА-ЯёЁ'-]", "", w) for w in expanded]
        cleaned = [w for w in cleaned if w] or [tok]
        align_words.extend(cleaned)
        span_counts.append(len(cleaned))
    return display_tokens, align_words, span_counts


def sec_to_srt_time(s: float) -> str:
    ms = int(round(max(0.0, s) * 1000))
    hh, ms = divmod(ms, 3600000)
    mm, ms = divmod(ms, 60000)
    ss, ms = divmod(ms, 1000)
    return f"{hh:02d}:{mm:02d}:{ss:02d},{ms:03d}"


def parse_srt_time(t: str) -> float:
    h, m, rest = t.strip().replace(",", ".").split(":")
    return int(h) * 3600 + int(m) * 60 + float(rest)


def load_anchors(path: Path) -> list[dict]:
    raw = path.read_text(encoding="utf-8-sig").strip()
    if path.suffix.lower() == ".json":
        data = json.loads(raw)
        segs = data["segments"] if isinstance(data, dict) else data
        return [
            {"id": i + 1, "start": float(s["start"]), "end": float(s["end"]), "text": str(s["text"]).strip()}
            for i, s in enumerate(segs)
            if str(s.get("text", "")).strip()
        ]
    # SRT
    blocks = re.split(r"\r?\n\s*\r?\n", raw)
    out = []
    for blk in blocks:
        lines = [l.strip() for l in blk.splitlines() if l.strip()]
        t_idx = next((i for i, l in enumerate(lines) if "-->" in l), -1)
        if t_idx == -1:
            continue
        t0_str, t1_str = [p.strip() for p in lines[t_idx].split("-->")[:2]]
        txt = " ".join(lines[t_idx + 1 :]).strip()
        if not txt:
            continue
        out.append({
            "id": len(out) + 1,
            "start": parse_srt_time(t0_str),
            "end": parse_srt_time(t1_str),
            "text": txt,
        })
    return out


def write_srt(segments: list[dict], out_path: Path):
    lines = []
    for i, s in enumerate(segments, 1):
        lines.append(f"{i}\n{sec_to_srt_time(s['start'])} --> {sec_to_srt_time(s['end'])}\n{s['text'].strip()}\n")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(lines), encoding="utf-8")


def ensure_vocals_demucs(audio_path: Path, vocals_out: Path, force: bool = False, jobs: int = 4) -> Path:
    if vocals_out.exists() and vocals_out.stat().st_size > 500_000 and not force:
        print(f"[Demucs] Использую кэш вокала: {vocals_out}")
        return vocals_out

    tmp_dir = vocals_out.parent / "_demucs_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    print(f"[Demucs] Выделяю вокал (htdemucs --two-stems=vocals, CPU, -j {jobs})...")
    t0 = time.time()
    cmd = [
        sys.executable, "-m", "demucs",
        "-n", "htdemucs",
        "--two-stems=vocals",
        "-d", "cpu",
        "-j", str(jobs),
        "-o", str(tmp_dir),
        str(audio_path),
    ]
    res = subprocess.run(cmd)
    expected = tmp_dir / "htdemucs" / audio_path.stem / "vocals.wav"
    if res.returncode != 0 or not expected.exists():
        raise RuntimeError(f"Demucs завершился с ошибкой (код {res.returncode})")

    vocals_out.parent.mkdir(parents=True, exist_ok=True)
    if vocals_out.exists():
        vocals_out.unlink()
    expected.replace(vocals_out)

    # Удаляем no_vocals.wav и временную папку Demucs
    import shutil
    shutil.rmtree(tmp_dir, ignore_errors=True)
    print(f"[Demucs] Готово за {time.time() - t0:.1f} с -> {vocals_out}")
    return vocals_out


def collapse_aligned_words(aligned_words: list[dict], display_tokens: list[str], span_counts: list[int], fallback_start: float, fallback_end: float) -> list[dict]:
    """Схлопывает выровненные развёрнутые слова обратно в оригинальные авторские токены."""
    if not aligned_words:
        n = max(1, len(display_tokens))
        step = max(0.05, (fallback_end - fallback_start) / n)
        return [
            {
                "word": tok,
                "start": round(fallback_start + i * step, 3),
                "end": round(fallback_start + (i + 1) * step, 3),
                "prob": 0.0,
            }
            for i, tok in enumerate(display_tokens)
        ]

    total_expected = sum(span_counts)
    result = []
    if len(aligned_words) == total_expected:
        cursor = 0
        for tok, count in zip(display_tokens, span_counts):
            grp = aligned_words[cursor : cursor + count]
            cursor += count
            avg_prob = sum(w["prob"] for w in grp) / max(1, len(grp))
            result.append({
                "word": tok,
                "start": round(grp[0]["start"], 3),
                "end": round(grp[-1]["end"], 3),
                "prob": round(avg_prob, 3),
            })
        return result

    # Запасной пропорциональный маппинг, если токенизатор разделил/склеил слово иначе
    s0, e0 = aligned_words[0]["start"], aligned_words[-1]["end"]
    n_al = len(aligned_words)
    cursor = 0
    for tok, count in zip(display_tokens, span_counts):
        i0 = min(n_al - 1, int(round((cursor / total_expected) * n_al)))
        cursor += count
        i1 = min(n_al - 1, max(i0, int(round((cursor / total_expected) * n_al)) - 1))
        grp = aligned_words[i0 : i1 + 1]
        avg_prob = sum(w["prob"] for w in grp) / max(1, len(grp))
        result.append({
            "word": tok,
            "start": round(grp[0]["start"] if grp else s0, 3),
            "end": round(grp[-1]["end"] if grp else e0, 3),
            "prob": round(avg_prob, 3),
        })
    return result


def conditional_rms_snap(segments: list[dict], anchors: list[dict], rms, total_dur: float, pad: float):
    """
    Условный RMS onset/offset snap по чистому vocals.wav:
    - Не перетирает уверенные попадания stable-ts (prob >= 0.25 и не у края окна) — защищает от гитарного bleed.
    - Чинит одиночные слова (1 токен в строке), прилипания к краю окна и неуверенные начала (prob < 0.25).
    """
    import numpy as np

    out = []
    for idx, (seg, anc) in enumerate(zip(segments, anchors)):
        words = [dict(w) for w in seg["words"]]
        prev_end = out[-1]["end"] + 0.03 if out else 0.0
        next_start = anchors[idx + 1]["start"] - 0.06 if idx + 1 < len(anchors) else total_dur

        w_search0 = max(prev_end, min(seg["start"], anc["start"]) - min(0.45, pad * 0.7))
        w_search1 = min(next_start, max(seg["end"], anc["end"]) + min(0.45, pad * 0.7))

        if w_search1 > w_search0 + 0.15:
            i0, i1 = int(w_search0 * 100), int(w_search1 * 100)
            local = rms[i0:i1]
            peak = float(local.max()) if len(local) else 0.0
            noise_floor = float(np.percentile(local, 15)) if len(local) >= 10 else 0.0
            # Снапим только если в окне есть выраженный голос выше фонового bleed
            if peak > 0.015 and peak > noise_floor * 2.4:
                on_thr = max(noise_floor * 2.2, 0.22 * peak)
                off_thr = max(noise_floor * 1.8, 0.16 * peak)
                on_idx = np.where(local >= on_thr)[0]
                off_idx = np.where(local >= off_thr)[0]
                if len(on_idx) and len(off_idx):
                    ac_s = (i0 + int(on_idx[0])) * 0.01
                    ac_e = (i0 + int(off_idx[-1])) * 0.01

                    first = words[0]
                    stuck_at_edge = first["start"] <= seg.get("_win0", 0.0) + 0.08
                    low_conf = first.get("prob", 0.0) < 0.25
                    single_word = len(words) == 1

                    if single_word:
                        # Для одиночного слова стабильнее брать акустический старт, если stable-ts прилип к краю или ушёл далеко
                        if stuck_at_edge or low_conf or abs(first["start"] - ac_s) > 0.25:
                            first["start"] = round(ac_s, 3)
                        if abs(first["end"] - ac_e) > 0.25 or first["end"] <= first["start"] + 0.12:
                            first["end"] = round(max(first["start"] + 0.15, ac_e), 3)
                    else:
                        if stuck_at_edge or (low_conf and abs(first["start"] - ac_s) > 0.18):
                            first["start"] = round(ac_s, 3)
                            if first["end"] < first["start"] + 0.08:
                                first["end"] = round(min(words[1]["start"], first["start"] + 0.22), 3)
                        last = words[-1]
                        if last["end"] < ac_e - 0.35 or last["end"] > ac_e + 0.45:
                            last["end"] = round(max(last["start"] + 0.12, ac_e), 3)

        # Гарантируем монотонность и минимальную длину слова (>= 0.07 с)
        for wi, w in enumerate(words):
            if wi > 0 and w["start"] < words[wi - 1]["end"]:
                w["start"] = words[wi - 1]["end"]
            if w["end"] < w["start"] + 0.07:
                w["end"] = round(w["start"] + 0.08, 3)
        # Не залезаем на предыдущую строку
        if out and words[0]["start"] < out[-1]["end"] + 0.02:
            words[0]["start"] = round(out[-1]["end"] + 0.02, 3)
            if words[0]["end"] < words[0]["start"] + 0.07:
                words[0]["end"] = round(words[0]["start"] + 0.08, 3)

        out.append({
            "id": seg["id"],
            "start": words[0]["start"],
            "end": words[-1]["end"],
            "text": seg["text"],
            "words": words,
        })
    return out


def main():
    p = argparse.ArgumentParser(description="Icar-VB: Demucs + per-line Forced Alignment + conditional RMS snap")
    p.add_argument("--audio", required=True, help="Путь к исходному аудиофайлу трека")
    p.add_argument("--vocals", required=True, help="Путь к кэшу vocals.wav (создаётся через Demucs)")
    p.add_argument("--anchors", help="Путь к .srt или .json с грубыми якорями и авторским текстом")
    p.add_argument("--out-words", help="Куда сохранить data/words.json")
    p.add_argument("--out-srt", help="Куда сохранить уточнённый subtitles.srt")
    p.add_argument("--model", default="turbo", help="Модель faster-whisper (по умолчанию: turbo)")
    p.add_argument("--language", default="ru", help="Язык текста (по умолчанию: ru)")
    p.add_argument("--pad", type=float, default=0.7, help="Запас окна выравнивания вокруг якоря, сек (по умолчанию: 0.7)")
    p.add_argument("--threads", type=int, default=8, help="Потоков CPU для CTranslate2")
    p.add_argument("--demucs-jobs", type=int, default=4, help="Потоков CPU для Demucs")
    p.add_argument("--demucs-only", action="store_true", help="Только выделить vocals.wav без выравнивания")
    p.add_argument("--force-demucs", action="store_true", help="Пересчитать vocals.wav заново")
    p.add_argument("--no-rms-snap", action="store_true", help="Отключить условный RMS onset/offset snap")
    p.add_argument("--cache-dir", help="Папка кэша моделей (.models_cache)")
    args = p.parse_args()

    if args.cache_dir:
        cdir = Path(args.cache_dir)
        cdir.mkdir(parents=True, exist_ok=True)
        os.environ["HF_HOME"] = str(cdir / "huggingface")
        os.environ["TORCH_HOME"] = str(cdir / "torch")
        os.environ["XDG_CACHE_HOME"] = str(cdir / "xdg")

    audio_path = Path(args.audio)
    vocals_path = Path(args.vocals)
    if not audio_path.exists():
        print(f"ERROR: Аудио не найдено: {audio_path}", file=sys.stderr)
        sys.exit(1)

    ensure_vocals_demucs(audio_path, vocals_path, force=args.force_demucs, jobs=args.demucs_jobs)
    if args.demucs_only:
        print("Готово (--demucs-only).")
        return

    if not args.anchors:
        print("ERROR: Для выравнивания укажи --anchors <file.srt|file.json>", file=sys.stderr)
        sys.exit(1)

    anchors_path = Path(args.anchors)
    if not anchors_path.exists():
        print(f"ERROR: Файл якорей не найден: {anchors_path}", file=sys.stderr)
        sys.exit(1)

    anchors = load_anchors(anchors_path)
    if not anchors:
        print("ERROR: В файле якорей не найдено ни одной строки.", file=sys.stderr)
        sys.exit(1)
    print(f"[Align] Загружено строк-якорей: {len(anchors)} из {anchors_path.name}")

    import numpy as np
    import soundfile as sf
    import stable_whisper

    wav, sr = sf.read(str(vocals_path))
    mono = wav.mean(axis=1) if wav.ndim > 1 else wav
    total_dur = len(mono) / sr

    print(f"[Align] Загружаю faster-whisper '{args.model}' (cpu, int8, threads={args.threads})...")
    t_load = time.time()
    model = stable_whisper.load_faster_whisper(args.model, device="cpu", compute_type="int8", cpu_threads=args.threads)
    print(f"[Align] Модель готова за {time.time() - t_load:.1f} с. Начинаю построчный Forced Alignment...")

    t0 = time.time()
    raw_segments = []
    tmp_dir = vocals_path.parent / "_align_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)

    for idx, anc in enumerate(anchors):
        prev_end = anchors[idx - 1]["end"] - 0.15 if idx > 0 else 0.0
        next_start = anchors[idx + 1]["start"] + 0.15 if idx + 1 < len(anchors) else total_dur

        w0 = max(0.0, max(prev_end - 0.15, anc["start"] - args.pad))
        w1 = min(total_dur, min(next_start + 0.15, anc["end"] + args.pad))
        if w1 <= w0 + 0.35:
            w0 = max(0.0, anc["start"] - 0.4)
            w1 = min(total_dur, anc["end"] + 0.4)

        chunk_path = tmp_dir / f"line_{anc['id']:04d}.wav"
        sf.write(str(chunk_path), wav[int(w0 * sr) : int(w1 * sr)], sr)

        display_tokens, align_words, span_counts = prepare_alignment_mapping(anc["text"], args.language)
        align_text = " ".join(align_words)

        res = model.align(
            str(chunk_path),
            align_text,
            language=args.language,
            vad=False,
            original_split=True,
            max_word_dur=3.5,
            suppress_silence=True,
            verbose=None,
        )
        chunk_path.unlink(missing_ok=True)

        aligned_flat = []
        for seg in res.segments:
            for w in seg.words:
                tok = w.word.strip()
                if tok:
                    aligned_flat.append({
                        "word": tok,
                        "start": float(w.start) + w0,
                        "end": float(w.end) + w0,
                        "prob": float(getattr(w, "probability", 0.0)),
                    })

        words = collapse_aligned_words(aligned_flat, display_tokens, span_counts, anc["start"], anc["end"])
        raw_segments.append({
            "id": anc["id"],
            "start": words[0]["start"],
            "end": words[-1]["end"],
            "text": anc["text"],
            "words": words,
            "_win0": w0,
        })

    import shutil
    shutil.rmtree(tmp_dir, ignore_errors=True)
    dt = time.time() - t0
    print(f"[Align] Построчное выравнивание завершено за {dt:.1f} с ({len(raw_segments)} строк).")

    if args.no_rms_snap:
        final_segments = [{k: v for k, v in s.items() if not k.startswith("_")} for s in raw_segments]
    else:
        hop = int(sr * 0.01)
        rms = np.sqrt(np.mean(mono[: (len(mono) // hop) * hop].reshape(-1, hop) ** 2, axis=1))
        final_segments = conditional_rms_snap(raw_segments, anchors, rms, total_dur, args.pad)
        print("[Align] Применён условный RMS onset/offset snap.")

    total_words = sum(len(s["words"]) for s in final_segments)
    payload = {
        "version": 1,
        "sourceAudio": audio_path.name,
        "model": args.model,
        "language": args.language,
        "rmsSnap": not args.no_rms_snap,
        "elapsedSec": round(dt, 2),
        "generatedAt": datetime.datetime.now().isoformat(timespec="seconds"),
        "segments": final_segments,
    }

    if args.out_words:
        out_w = Path(args.out_words)
        out_w.parent.mkdir(parents=True, exist_ok=True)
        out_w.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[OK] words.json -> {out_w} ({len(final_segments)} строк, {total_words} слов)")

    if args.out_srt:
        out_s = Path(args.out_srt)
        write_srt(final_segments, out_s)
        print(f"[OK] subtitles.srt -> {out_s}")


if __name__ == "__main__":
    main()
