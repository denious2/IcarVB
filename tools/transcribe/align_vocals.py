#!/usr/bin/env python3
"""
tools/transcribe/align_vocals.py
Точное пословное выравнивание субтитров (T7) для Icar-VB.

Два движка выравнивания (100% локально на CPU, без облачных API):
  - --engine ctc (по умолчанию, Meta MMS_FA в torchaudio):
      Фонемное CTC-выравнивание (шаг 20 мс).
      * Работает БЕЗ якорей и БЕЗ аудио-LLM — достаточно одного --lyrics media/lyrics.txt!
      * В 2-3x точнее Whisper DTW на границах слов внутри строки (ловит внутренние паузы,
        не цепляет вдохи, реверб-хвосты и гитарные удары).
      * При передаче --anchors dodatkowo ограничивает каждую строку её окном.
  - --engine whisper (stable-ts поверх faster-whisper):
      Запасной построчный DTW-режим + условный RMS onset/offset snap (требует --anchors).

Общие возможности обоих движков:
  1. Demucs (htdemucs --two-stems=vocals) -> чистый data/vocals.wav (кэшируется).
  2. Разворачивание русских чисел (0,01 / -170 / 300) в пропеваемые слова для выравнивания
     и обратное схлопывание таймкодов в оригинальные авторские токены.
  3. Выход: data/words.json + уточнённый media/subtitles.srt.
"""

import argparse
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata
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

_RU_ROMAN = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "yo", "ж": "zh", "з": "z",
    "и": "i", "й": "y", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r",
    "с": "s", "т": "t", "у": "u", "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "shch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
    "є": "ye", "і": "i", "ї": "yi", "ґ": "g", "ў": "u",
}

_LATIN_EXTRA = {
    "ß": "ss", "ä": "ae", "ö": "oe", "ü": "ue",
    "æ": "ae", "œ": "oe", "ø": "o", "ł": "l", "đ": "d", "ð": "d", "þ": "th", "ı": "i",
}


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
    m_dec = re.fullmatch(r"([+-]?)(\d+)[,.](\d+)", core)
    if m_dec:
        sign, int_part, frac_part = m_dec.groups()
        out = ["минус"] if sign == "-" else []
        out.extend(_int_to_ru(int(int_part), feminine=False))
        out.append("целых")
        lead_zeros = len(frac_part) - len(frac_part.lstrip("0"))
        for _ in range(lead_zeros):
            out.append("ноль")
        rest = frac_part.lstrip("0")
        if rest:
            out.extend(_int_to_ru(int(rest), feminine=True))
        return out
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
    text = re.sub(r"(^|[\s:(])-\s+(\d)", r"\1-\2", text.strip())
    return [t for t in text.split() if t]


def prepare_alignment_mapping(text: str, language: str):
    display_tokens = tokenize_display_line(text)
    has_cyrillic = bool(re.search(r"[а-яА-ЯёЁ]", text))
    use_ru_numbers = (language == "ru") or (language in ("auto", "", None) and has_cyrillic)
    align_words = []
    span_counts = []
    for tok in display_tokens:
        expanded = expand_ru_number_token(tok) if use_ru_numbers else [tok]
        cleaned = [re.sub(r"[^\w'-]", "", w, flags=re.UNICODE) for w in expanded]
        cleaned = [w for w in cleaned if w] or [tok]
        align_words.extend(cleaned)
        span_counts.append(len(cleaned))
    return display_tokens, align_words, span_counts


def romanize_word(word: str, valid_chars: set, language: str = "auto") -> str:
    """
    Универсальная мультиязычная романизация для Meta MMS_FA (1130 языков).
    Работает со смешанными строками (RU + EN + DE + FR + ES + PL + UK + ...)
    независимо от параметра language.
    """
    out = []
    for ch in word.lower():
        if ch in _RU_ROMAN:
            out.append(_RU_ROMAN[ch])
        elif ch in _LATIN_EXTRA:
            out.append(_LATIN_EXTRA[ch])
        elif ch in valid_chars:
            out.append(ch)
        else:
            # Снимаем диакритику (é -> e, ñ -> n, ç -> c, ą -> a, š -> s, ğ -> g, ...)
            decomposed = unicodedata.normalize("NFKD", ch)
            for base in decomposed:
                if base in valid_chars:
                    out.append(base)
    res = "".join(c for c in "".join(out) if c in valid_chars)
    return res or "a"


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


def load_lyrics_lines(path: Path) -> list[str]:
    """Читает чистый текст песни (.txt), игнорируя пустые строки и служебные теги [Verse]/[Chorus]."""
    raw = path.read_text(encoding="utf-8-sig")
    out = []
    for line in raw.splitlines():
        s = line.strip()
        if not s:
            continue
        if re.fullmatch(r"\[.*\]", s) or re.fullmatch(r"\(.*\)", s):
            continue
        out.append(s)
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
    shutil.rmtree(tmp_dir, ignore_errors=True)
    print(f"[Demucs] Готово за {time.time() - t0:.1f} с -> {vocals_out}")
    return vocals_out


_BASE_VOWELS = set("аеёиоуыэюяіїєaeiouy")


def _is_vowel(ch: str) -> bool:
    low = ch.lower()
    if low in _BASE_VOWELS or low in ("æ", "œ", "ø", "ı"):
        return True
    base = unicodedata.normalize("NFKD", low)
    return bool(base and base[0] in _BASE_VOWELS)


def split_word_to_syllables(word: str) -> list[str]:
    """
    Делит слово на слоги по гласным (поддерживает кириллицу, английский и европейские языки с диакритикой).
    Пример: 'Высота:' -> ['Вы', 'со', 'та:'], 'über' -> ['ü', 'ber'], 'mañana' -> ['ma', 'ña', 'na'].
    """
    vowels = [i for i, ch in enumerate(word) if _is_vowel(ch)]
    if len(vowels) <= 1:
        return [word]
    cuts = [0]
    for k in range(len(vowels) - 1):
        v1, v2 = vowels[k], vowels[k + 1]
        between = v2 - v1 - 1
        if between <= 1:
            cut = v1 + 1
        else:
            # Оставляем 1 согласную (или ь/ъ/й) у левого слога, остальное — к правому
            mid = v1 + 1
            if word[mid].lower() in ("ь", "ъ", "й", "р", "л", "м", "н") and mid + 1 < v2:
                cut = mid + 1
            else:
                cut = v1 + 1 + (between // 2)
        cuts.append(cut)
    cuts.append(len(word))
    sylls = [word[cuts[i] : cuts[i + 1]] for i in range(len(cuts) - 1)]
    return [s for s in sylls if s]


def attach_proportional_syllables(word_obj: dict) -> dict:
    """Fallback: если нет фонемных границ слогов, раскладывает их по длине внутри слова."""
    if word_obj.get("syllables"):
        return word_obj
    sylls = split_word_to_syllables(word_obj["word"])
    s0, e0 = word_obj["start"], word_obj["end"]
    dur = max(0.04, e0 - s0)
    tot = sum(max(1, len(s)) for s in sylls)
    cur = s0
    out = []
    for s in sylls:
        span = dur * (max(1, len(s)) / tot)
        out.append({"text": s, "start": round(cur, 3), "end": round(cur + span, 3)})
        cur += span
    if out:
        out[-1]["end"] = round(e0, 3)
    word_obj["syllables"] = out
    return word_obj


# ============================================================================
# ПОСТОБРАБОТКА СУБТИТРОВ: анти-галлюцинации, разбивка строк, предлоги, текст
# ============================================================================

_HALLUCINATION_PATTERNS = [
    re.compile(r"dima\s*torzok|дима\s*торзок|торзок", re.IGNORECASE),
    re.compile(r"субтитр[ыа]?\s+(сделал|создавал|подготовил|предоставил|добавил)", re.IGNORECASE),
    re.compile(r"редактор\s+субтитров|корректор\s+субтитров", re.IGNORECASE),
    re.compile(r"подписывайтесь\s+на\s+канал|ставьте\s+лайк", re.IGNORECASE),
    re.compile(r"продолжение\s+следует\.?$", re.IGNORECASE),
    re.compile(r"спасибо\s+за\s+просмотр", re.IGNORECASE),
    re.compile(r"amara\.org|subtitles\s+by|translated\s+by", re.IGNORECASE),
]

# Предлоги, союзы и служебные частицы (1–2 буквы), которые никогда не оставляем висеть в конце строки
_SHORT_PREPS_CONJ = {
    # Русский / Украинский
    "в", "во", "с", "со", "к", "ко", "о", "об", "у", "и", "а", "но", "да",
    "не", "ни", "по", "за", "из", "от", "до", "на", "же", "бы", "ли", "то",
    "ну", "от", "ко", "та", "чи", "зі", "із", "як", "що", "де", "це",
    # English
    "a", "an", "to", "in", "on", "of", "at", "by", "or", "as", "if", "no", "so", "up",
    # Deutsch / Français / Español / Polski
    "im", "am", "zu", "in", "an", "um", "ab", "de", "du", "la", "le", "et", "en", "un",
    "el", "al", "lo", "y", "e", "o", "u", "w", "z", "do", "od", "po", "na", "za", "ku",
}


def is_hallucination_line(text: str) -> bool:
    s = (text or "").strip()
    if not s:
        return True
    return any(pat.search(s) for pat in _HALLUCINATION_PATTERNS)


def _strip_word_punct(tok: str) -> str:
    return re.sub(r"[^\w'-]", "", tok, flags=re.UNICODE).lower()


def _is_hanging_prep(word_text: str) -> bool:
    # Если слово оканчивается на явный конец фразы (. ! ? …) — не переносим
    if re.search(r"[.!?…]+$", word_text.strip()):
        return False
    clean = _strip_word_punct(word_text)
    if not clean or len(clean) > 2:
        return False
    return clean in _SHORT_PREPS_CONJ


def _en_int_to_words(n: int) -> list[str]:
    if n < 0:
        return ["minus"] + _en_int_to_words(-n)
    ones = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
            "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
            "seventeen", "eighteen", "nineteen"]
    tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
    if n < 20:
        return [ones[n]]
    if n < 100:
        return [tens[n // 10]] + ([ones[n % 10]] if n % 10 else [])
    if n < 1000:
        return [ones[n // 100], "hundred"] + (_en_int_to_words(n % 100) if n % 100 else [])
    if n < 100000:
        return _en_int_to_words(n // 1000) + ["thousand"] + (_en_int_to_words(n % 1000) if n % 1000 else [])
    return [str(n)]


def _expand_number_for_display(token: str, use_ru: bool) -> list[str]:
    core = re.sub(r"^[^\w\-+]+|[^\w]+$", "", token)
    if not core or not re.fullmatch(r"[+-]?\d+([,.]\d+)?", core):
        return [token]
    lead_m = re.match(r"^([^\w\-+]*)", token)
    trail_m = re.search(r"([^\w]*)$", token)
    lead = lead_m.group(1) if lead_m else ""
    trail = trail_m.group(1) if trail_m else ""
    if use_ru:
        words = expand_ru_number_token(core)
    else:
        m_dec = re.fullmatch(r"([+-]?)(\d+)[,.](\d+)", core)
        if m_dec:
            sign, ip, fp = m_dec.groups()
            words = (["minus"] if sign == "-" else []) + _en_int_to_words(int(ip)) + ["point"]
            for ch in fp:
                words.extend(_en_int_to_words(int(ch)))
        else:
            words = _en_int_to_words(int(core))
    if words:
        words[0] = lead + words[0]
        words[-1] = words[-1] + trail
    return words


def _rebuild_segment_meta(words: list[dict], seg_id: int) -> dict:
    return {
        "id": seg_id,
        "start": round(words[0]["start"], 3),
        "end": round(words[-1]["end"], 3),
        "text": " ".join(w["word"] for w in words),
        "words": words,
    }


def _rebalance_hanging_prepositions(segments: list[dict]) -> list[dict]:
    """Гарантирует, что предлоги и союзы (1–2 буквы) никогда не остаются в конце строки."""
    if len(segments) < 2:
        return segments
    segs = [list(s["words"]) for s in segments if s.get("words")]
    changed = True
    guard = 0
    while changed and guard < 20:
        changed = False
        guard += 1
        for i in range(len(segs) - 1):
            cur = segs[i]
            nxt = segs[i + 1]
            if len(cur) < 2 or not nxt:
                continue
            gap = nxt[0]["start"] - cur[-1]["end"]
            if gap > 2.5:
                continue
            if _is_hanging_prep(cur[-1]["word"]):
                moved = cur.pop()
                nxt.insert(0, moved)
                changed = True
    segs = [w for w in segs if w]
    return [_rebuild_segment_meta(w, i + 1) for i, w in enumerate(segs)]


def _regroup_words_by_preset(segments: list[dict], preset: str) -> list[dict]:
    if preset == "as_heard" or not segments:
        return _rebalance_hanging_prepositions(segments)

    all_words = [w for s in segments for w in (s.get("words") or [])]
    if not all_words:
        return []

    groups = []
    cur = []

    if preset == "phrase":
        for idx, w in enumerate(all_words):
            prev = cur[-1] if cur else None
            gap = (w["start"] - prev["end"]) if prev else 0.0
            cur_chars = sum(len(x["word"]) + 1 for x in cur)
            prev_ends_sent = bool(prev and re.search(r"[.!?…]+$", prev["word"].strip()))
            # Разрываем на новую фразу по паузе, знаку конца предложения или длине, но не после предлога!
            should_break = False
            if cur:
                if gap >= 0.45:
                    should_break = True
                elif prev_ends_sent and not _is_hanging_prep(prev["word"]):
                    should_break = True
                elif (len(cur) >= 6 or cur_chars + len(w["word"]) > 36) and not _is_hanging_prep(prev["word"]):
                    should_break = True
            if should_break:
                groups.append(cur)
                cur = [w]
            else:
                cur.append(w)
        if cur:
            groups.append(cur)
    elif preset == "short_1_2":
        # 1–2 значимых слова на строку + предлоги/союзы приклеиваются к следующему слову
        sig_count = 0
        for idx, w in enumerate(all_words):
            prev = cur[-1] if cur else None
            gap = (w["start"] - prev["end"]) if prev else 0.0
            is_prep = _is_hanging_prep(w["word"])
            prev_is_prep = bool(prev and _is_hanging_prep(prev["word"]))
            prev_ends_sent = bool(prev and re.search(r"[,;.!?…]+$", prev["word"].strip()))

            if cur and not prev_is_prep:
                cur_chars = sum(len(x["word"]) + 1 for x in cur)
                if gap >= 0.35 or (prev_ends_sent and sig_count >= 1):
                    groups.append(cur)
                    cur = []
                    sig_count = 0
                elif sig_count >= 2:
                    groups.append(cur)
                    cur = []
                    sig_count = 0
                elif sig_count >= 1 and (cur_chars + len(w["word"]) > 18 or is_prep):
                    # Если следующее слово — предлог, начинаем с него новую строку (чтобы он прилип к следующему значимому слову!)
                    groups.append(cur)
                    cur = []
                    sig_count = 0

            cur.append(w)
            if not is_prep:
                sig_count += 1
        if cur:
            groups.append(cur)
    else:
        return _rebalance_hanging_prepositions(segments)

    rebuilt = [_rebuild_segment_meta(g, i + 1) for i, g in enumerate(groups) if g]
    return _rebalance_hanging_prepositions(rebuilt)


def _clean_punct_token(text: str, keep_decimal_punct: bool = True) -> str:
    # Сохраняем запятую/точку внутри чисел (0,01 / 3.14), дефис внутри слов (кто-то) и апостроф (don't)
    s = text.strip()
    if keep_decimal_punct and re.fullmatch(r"[^\w\-+]*[+-]?\d+[,.]\d+[^\w]*", s):
        return re.sub(r"^[^\w\-+]+|[^\w]+$", "", s)
    # Убираем краевую и внутреннюю пунктуацию, оставляя буквы, цифры, внутренний дефис и апостроф
    s = re.sub(r"[.,!?;:«»\"()\[\]{}…—–/\\]+", "", s)
    s = re.sub(r"^-+|-+$", "", s)
    return s.strip()


def postprocess_segments(
    segments: list[dict],
    language: str = "ru",
    line_preset: str = "as_heard",
    lowercase: bool = False,
    no_punct: bool = False,
    numbers_to_words: bool = False,
) -> list[dict]:
    """
    Финальная постобработка субтитров:
      1. Удаление галлюцинаций Whisper (включая DimaTorzok).
      2. Преобразование цифр в слова (если numbers_to_words=True).
      3. Разбивка на строки по пресету (as_heard / phrase / short_1_2) + запрет висячих предлогов.
      4. Очистка знаков препинания (no_punct) и нижний регистр (lowercase).
    """
    # 1. Фильтр галлюцинаций (работаем с глубокой копией, без мутации входа)
    import copy
    cleaned_segs = []
    removed = 0
    for s in copy.deepcopy(segments):
        if is_hallucination_line(s.get("text", "")):
            removed += 1
            continue
        cleaned_segs.append(s)
    if removed:
        print(f"[Filter] Удалено паразитных строк-галлюцинаций (вкл. DimaTorzok): {removed}")
    if not cleaned_segs:
        return []

    full_text = " ".join(s.get("text", "") for s in cleaned_segs)
    use_ru = (language == "ru") or (language in ("auto", "", None) and bool(re.search(r"[а-яА-ЯёЁ]", full_text)))

    # 2. Преобразование цифр в текст (с пропорциональным делением таймкода и слогов)
    if numbers_to_words:
        for s in cleaned_segs:
            new_words = []
            for w in s.get("words", []):
                expanded = _expand_number_for_display(w["word"], use_ru)
                if len(expanded) == 1 and expanded[0] == w["word"]:
                    new_words.append(w)
                else:
                    s0, e0 = w["start"], w["end"]
                    dur = max(0.06, e0 - s0)
                    tot = sum(max(1, len(tok)) for tok in expanded) or 1
                    cur = s0
                    for tok in expanded:
                        span = dur * (max(1, len(tok)) / tot)
                        nw = {
                            "word": tok,
                            "start": round(cur, 3),
                            "end": round(cur + span, 3),
                            **({"prob": w["prob"]} if "prob" in w else {}),
                        }
                        attach_proportional_syllables(nw)
                        new_words.append(nw)
                        cur += span
                    if new_words:
                        new_words[-1]["end"] = round(e0, 3)
            s["words"] = new_words
            if new_words:
                s["text"] = " ".join(x["word"] for x in new_words)

    # 3. Разбивка на строки + запрет висячих предлогов
    grouped = _regroup_words_by_preset(cleaned_segs, line_preset)

    # 4. Очистка пунктуации и нижний регистр
    final_out = []
    for s in grouped:
        out_words = []
        for w in s["words"]:
            txt = w["word"]
            if no_punct:
                txt = _clean_punct_token(txt, keep_decimal_punct=not numbers_to_words)
            if lowercase:
                txt = txt.lower()
            if not txt:
                continue
            nw = dict(w)
            nw["word"] = txt
            if nw.get("syllables"):
                new_sylls = []
                for sy in nw["syllables"]:
                    st = sy["text"]
                    if no_punct:
                        st = _clean_punct_token(st, keep_decimal_punct=not numbers_to_words)
                    if lowercase:
                        st = st.lower()
                    if st:
                        new_sylls.append({"text": st, "start": sy["start"], "end": sy["end"]})
                if new_sylls and "".join(x["text"] for x in new_sylls) == txt:
                    nw["syllables"] = new_sylls
                else:
                    nw.pop("syllables", None)
                    attach_proportional_syllables(nw)
            else:
                attach_proportional_syllables(nw)
            out_words.append(nw)
        if out_words:
            final_out.append(_rebuild_segment_meta(out_words, len(final_out) + 1))

    return final_out


def collapse_aligned_words(aligned_words: list[dict], display_tokens: list[str], span_counts: list[int], fallback_start: float, fallback_end: float) -> list[dict]:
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
            # Собираем реальные фонемные слоги, если они пришли от CTC
            sylls_out = []
            if len(grp) == 1 and grp[0].get("syllables"):
                # Подставляем авторскую пунктуацию на первый/последний слог
                raw_s = [dict(x) for x in grp[0]["syllables"]]
                disp_s = split_word_to_syllables(tok)
                if len(disp_s) == len(raw_s):
                    for ds, rs in zip(disp_s, raw_s):
                        rs["text"] = ds
                    sylls_out = raw_s
                else:
                    sylls_out = raw_s
            elif len(grp) > 1:
                # Например число '0,01.' развёрнуто в ['ноль', 'целых', 'ноль', 'одна'] — сохраняем пропетые слоги!
                for g in grp:
                    if g.get("syllables"):
                        sylls_out.extend(g["syllables"])
                    else:
                        sylls_out.append({"text": g["word"], "start": round(g["start"], 3), "end": round(g["end"], 3)})
            item = {
                "word": tok,
                "start": round(grp[0]["start"], 3),
                "end": round(grp[-1]["end"], 3),
                "prob": round(avg_prob, 3),
            }
            if sylls_out:
                item["syllables"] = sylls_out
            else:
                attach_proportional_syllables(item)
            result.append(item)
        return result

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


# ============================================================================
# ДВИЖОК 1 (основной): Фонемный CTC Forced Alignment (torchaudio MMS_FA)
# ============================================================================

def _ensure_mms_fa_checkpoint(cache_dir: Path | None):
    """Надёжно докачивает MMS_FA model.pt через curl, если ещё нет в кэше (torch.hub может виснуть)."""
    if not cache_dir:
        return
    ckpt = cache_dir / "torch" / "hub" / "checkpoints" / "model.pt"
    if ckpt.exists() and ckpt.stat().st_size > 1_200_000_000:
        return
    ckpt.parent.mkdir(parents=True, exist_ok=True)
    url = "https://dl.fbaipublicfiles.com/mms/torchaudio/ctc_alignment_mling_uroman/model.pt"
    print(f"[CTC] Скачиваю модель Meta MMS_FA (1.17 ГБ, один раз) -> {ckpt}")
    cmd = ["curl.exe" if os.name == "nt" else "curl", "-L", "-C", "-", "--retry", "20", "--retry-delay", "2", "--speed-time", "15", "--speed-limit", "10000", "-o", str(ckpt), url]
    subprocess.run(cmd)


def _compress_vocals_silence(mono_16k, sr: int = 16000, thr_rel: float = 0.08, min_sil_sec: float = 1.2, pad_sec: float = 0.35):
    import numpy as np

    hop = int(sr * 0.02)
    n = len(mono_16k) // hop
    rms = np.sqrt(np.mean(mono_16k[: n * hop].reshape(n, hop) ** 2, axis=1))
    peak = float(np.percentile(rms, 99.5)) + 1e-9
    active = rms > (peak * thr_rel)
    islands = []
    in_seg = False
    s0 = 0
    for i, a in enumerate(active):
        if a and not in_seg:
            s0 = i
            in_seg = True
        elif not a and in_seg:
            islands.append([s0 * 0.02, i * 0.02])
            in_seg = False
    if in_seg:
        islands.append([s0 * 0.02, len(active) * 0.02])

    total = len(mono_16k) / sr
    merged = []
    for a, b in islands:
        if b - a < 0.14:
            continue
        a = max(0.0, a - pad_sec)
        b = min(total, b + pad_sec)
        if merged and a - merged[-1][1] < min_sil_sec:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])

    if not merged:
        return mono_16k, [(0.0, 0.0, total)]

    chunks, smap = [], []
    comp_cursor = 0.0
    for a, b in merged:
        i0, i1 = int(a * sr), int(b * sr)
        chunks.append(mono_16k[i0:i1])
        dur = (i1 - i0) / sr
        smap.append((comp_cursor, a, dur))
        comp_cursor += dur
    return np.concatenate(chunks), smap


def _map_comp_to_orig(t_comp: float, smap) -> float:
    for cs, os_, dur in smap:
        if t_comp <= cs + dur + 1e-6:
            return os_ + max(0.0, min(dur, t_comp - cs))
    cs, os_, dur = smap[-1]
    return os_ + dur


def _ctc_align_slice(model, D: dict, valid_chars: set, audio_16k, t_offset: float, line_text: str, language: str):
    """Выравнивает одну строку на конкретном отрезке 16 kHz аудио с помощью MMS_FA + star wildcard."""
    import numpy as np
    import torch
    import torchaudio

    star_id = D["*"]
    disp_toks, al_words, span_counts = prepare_alignment_mapping(line_text, language)
    tokens = [star_id]
    word_spans = []
    word_syll_spans = []
    for w in al_words:
        sylls = split_word_to_syllables(w)
        c0_word = len(tokens)
        s_spans = []
        for sy in sylls:
            rw = romanize_word(sy, valid_chars, language)
            sc0 = len(tokens)
            for ch in rw:
                if ch in D:
                    tokens.append(D[ch])
            s_spans.append((sy, sc0, len(tokens)))
        word_spans.append((c0_word, len(tokens)))
        word_syll_spans.append(s_spans)
        tokens.append(star_id)

    seg = torch.from_numpy(audio_16k.astype(np.float32)).unsqueeze(0)
    with torch.inference_mode():
        em, _ = model(seg)
        star_col = torch.zeros((em.shape[0], em.shape[1], 1), dtype=em.dtype)
        emission = torch.cat([em, star_col], dim=2)

    T = emission.shape[1]
    frame_dur = (len(audio_16k) / 16000.0) / T
    targets = torch.tensor([tokens], dtype=torch.int32)
    aligned, scores = torchaudio.functional.forced_align(emission, targets, blank=0)
    merged = torchaudio.functional.merge_tokens(aligned[0], scores[0].exp())

    flat_words = []
    for (c0, c1), s_spans, w_raw in zip(word_spans, word_syll_spans, al_words):
        if c1 > c0 and c1 <= len(merged):
            s_t = t_offset + merged[c0].start * frame_dur
            e_t = t_offset + merged[c1 - 1].end * frame_dur
            prob = float(np.mean([sp.score for sp in merged[c0:c1]]))
            sylls_timed = []
            for sy_txt, sc0, sc1 in s_spans:
                if sc1 > sc0 and sc1 <= len(merged):
                    sylls_timed.append({
                        "text": sy_txt,
                        "start": round(t_offset + merged[sc0].start * frame_dur, 3),
                        "end": round(t_offset + merged[sc1 - 1].end * frame_dur, 3),
                    })
            flat_words.append({"word": w_raw, "start": s_t, "end": e_t, "prob": prob, "syllables": sylls_timed})
    return collapse_aligned_words(flat_words, disp_toks, span_counts, t_offset, t_offset + len(audio_16k) / 16000.0)


def _fix_ctc_outliers(segments: list[dict], mono_16k, model, D: dict, valid_chars: set, language: str):
    """
    Чинит редкий артефакт глобального CTC-выравнивания без якорей:
    когда короткое проглоченное слово (например 'Но') или конец слова убегает через паузу (> 2.5 с)
    в соседний вокальный блок. Перевыравнивает такую строку локально в окне вокруг её остальных слов.
    """
    total_dur = len(mono_16k) / 16000.0
    fixed = 0
    for idx, seg in enumerate(segments):
        words = seg["words"]
        if len(words) < 2:
            continue
        has_gap = any((words[i + 1]["start"] - words[i]["end"]) > 2.5 for i in range(len(words) - 1))
        has_stretch = any((w["end"] - w["start"]) > 4.8 for w in words)
        if not (has_gap or has_stretch):
            continue

        # Выбираем «якорное» надёжное слово (самое длинное слово без растяжки)
        normal_words = [w for w in words if (w["end"] - w["start"]) <= 4.5]
        if not normal_words:
            continue
        # Строим локальное окно вокруг медианного времени нормальных слов (обычно хвост строки точен!)
        anchor_w = max(normal_words, key=lambda w: len(w["word"]))
        prev_e = segments[idx - 1]["end"] + 0.05 if idx > 0 else 0.0
        next_s = segments[idx + 1]["start"] - 0.05 if idx + 1 < len(segments) else total_dur

        w0 = max(prev_e, anchor_w["start"] - 2.2)
        w1 = min(next_s, anchor_w["end"] + 1.4)
        if w1 <= w0 + 0.4:
            continue

        new_words = _ctc_align_slice(model, D, valid_chars, mono_16k[int(w0 * 16000) : int(w1 * 16000)], w0, seg["text"], language)
        # Если перевыравнивание убрало гигантскую дыру — принимаем его!
        still_bad = any((new_words[i + 1]["start"] - new_words[i]["end"]) > 2.5 for i in range(len(new_words) - 1))
        if not still_bad:
            seg["words"] = new_words
            seg["start"] = new_words[0]["start"]
            seg["end"] = new_words[-1]["end"]
            fixed += 1
    if fixed:
        print(f"[CTC] Локально довыровнено строк с аномальными паузами: {fixed}")
    return segments


def run_engine_ctc(vocals_path: Path, anchors: list[dict] | None, lyrics_lines: list[str] | None, language: str, pad: float, cache_dir: Path | None):
    import numpy as np
    import soundfile as sf
    import torch
    import torchaudio

    _ensure_mms_fa_checkpoint(cache_dir)

    t0 = time.time()
    bundle = torchaudio.pipelines.MMS_FA
    D = bundle.get_dict(star="*")
    star_id = D["*"]
    valid_chars = {k for k in D.keys() if len(k) == 1 and k.isalpha()}
    model = bundle.get_model().to("cpu").eval()
    print(f"[CTC] Модель Meta MMS_FA загружена за {time.time() - t0:.1f} с.")

    wav, sr = sf.read(str(vocals_path))
    mono = wav.mean(axis=1) if wav.ndim > 1 else wav
    wav_t = torch.from_numpy(mono.astype(np.float32)).unsqueeze(0)
    if sr != bundle.sample_rate:
        wav_t = torchaudio.functional.resample(wav_t, sr, bundle.sample_rate)
    mono_16k = wav_t.squeeze(0).numpy()
    total_dur = len(mono_16k) / bundle.sample_rate

    t_align = time.time()
    segments = []

    if anchors:
        # Режим с якорями: каждая строка выравнивается строго в своём узком окне (максимальная надёжность + точность CTC)
        print(f"[CTC] Построчный режим с якорями: {len(anchors)} строк...")
        for idx, anc in enumerate(anchors):
            prev_end = anchors[idx - 1]["end"] - 0.12 if idx > 0 else 0.0
            next_start = anchors[idx + 1]["start"] + 0.12 if idx + 1 < len(anchors) else total_dur
            w0 = max(0.0, max(prev_end - 0.12, anc["start"] - pad))
            w1 = min(total_dur, min(next_start + 0.12, anc["end"] + pad))
            if w1 <= w0 + 0.35:
                w0 = max(0.0, anc["start"] - 0.35)
                w1 = min(total_dur, anc["end"] + 0.35)
            words = _ctc_align_slice(model, D, valid_chars, mono_16k[int(w0 * 16000) : int(w1 * 16000)], w0, anc["text"], language)
            segments.append({
                "id": anc["id"],
                "start": words[0]["start"],
                "end": words[-1]["end"],
                "text": anc["text"],
                "words": words,
            })
    else:
        # Режим БЕЗ якорей: авто-сжатие тишины + глобальный CTC MMS_FA по всему lyrics.txt!
        assert lyrics_lines, "Нужен --lyrics или --anchors"
        comp, smap = _compress_vocals_silence(mono_16k, bundle.sample_rate)
        print(f"[CTC] Режим БЕЗ якорей: {len(lyrics_lines)} строк, вокал сжат {total_dur:.1f} с -> {len(comp)/16000:.1f} с ({len(smap)} блоков).")

        ems = []
        chunk_len = 25 * bundle.sample_rate
        with torch.inference_mode():
            for pos in range(0, len(comp), chunk_len):
                seg = torch.from_numpy(comp[pos : pos + chunk_len]).unsqueeze(0)
                if seg.shape[1] < 400:
                    continue
                em, _ = model(seg)
                star_col = torch.zeros((em.shape[0], em.shape[1], 1), dtype=em.dtype)
                ems.append(torch.cat([em, star_col], dim=2))
        emission = torch.cat(ems, dim=1)
        frame_dur = (len(comp) / bundle.sample_rate) / emission.shape[1]

        tokens = [star_id]
        word_spans = []
        word_syll_spans = []
        all_al_words = []
        line_meta = []
        for li, line in enumerate(lyrics_lines, 1):
            disp_toks, al_words, span_counts = prepare_alignment_mapping(line, language)
            w_off = len(word_spans)
            for w in al_words:
                sylls = split_word_to_syllables(w)
                c0_word = len(tokens)
                s_spans = []
                for sy in sylls:
                    rw = romanize_word(sy, valid_chars, language)
                    sc0 = len(tokens)
                    for ch in rw:
                        if ch in D:
                            tokens.append(D[ch])
                    s_spans.append((sy, sc0, len(tokens)))
                word_spans.append((c0_word, len(tokens)))
                word_syll_spans.append(s_spans)
                all_al_words.append(w)
                tokens.append(star_id)
            line_meta.append((li, line, disp_toks, span_counts, w_off, len(al_words)))

        targets = torch.tensor([tokens], dtype=torch.int32)
        aligned, scores = torchaudio.functional.forced_align(emission, targets, blank=0)
        merged = torchaudio.functional.merge_tokens(aligned[0], scores[0].exp())

        for li, line, disp_toks, span_counts, w_off, w_cnt in line_meta:
            flat_words = []
            for k in range(w_off, w_off + w_cnt):
                c0, c1 = word_spans[k]
                s_t = _map_comp_to_orig(merged[c0].start * frame_dur, smap)
                e_t = _map_comp_to_orig(merged[c1 - 1].end * frame_dur, smap)
                prob = float(np.mean([sp.score for sp in merged[c0:c1]]))
                sylls_timed = []
                for sy_txt, sc0, sc1 in word_syll_spans[k]:
                    if sc1 > sc0 and sc1 <= len(merged):
                        sylls_timed.append({
                            "text": sy_txt,
                            "start": round(_map_comp_to_orig(merged[sc0].start * frame_dur, smap), 3),
                            "end": round(_map_comp_to_orig(merged[sc1 - 1].end * frame_dur, smap), 3),
                        })
                flat_words.append({"word": all_al_words[k], "start": s_t, "end": e_t, "prob": prob, "syllables": sylls_timed})
            words = collapse_aligned_words(flat_words, disp_toks, span_counts, flat_words[0]["start"], flat_words[-1]["end"])
            segments.append({
                "id": li,
                "start": words[0]["start"],
                "end": words[-1]["end"],
                "text": line,
                "words": words,
            })

        segments = _fix_ctc_outliers(segments, mono_16k, model, D, valid_chars, language)

    # Гарантируем строгую монотонность и минимальную длительность слова >= 0.05 с
    for idx, seg in enumerate(segments):
        words = seg["words"]
        for wi, w in enumerate(words):
            if wi > 0 and w["start"] < words[wi - 1]["end"]:
                w["start"] = words[wi - 1]["end"]
            if w["end"] < w["start"] + 0.05:
                w["end"] = round(w["start"] + 0.06, 3)
        if idx > 0 and words[0]["start"] < segments[idx - 1]["end"] + 0.01:
            words[0]["start"] = round(segments[idx - 1]["end"] + 0.01, 3)
            if words[0]["end"] < words[0]["start"] + 0.05:
                words[0]["end"] = round(words[0]["start"] + 0.06, 3)
        seg["start"] = words[0]["start"]
        seg["end"] = words[-1]["end"]

    dt = round(time.time() - t_align, 2)
    print(f"[CTC] Выравнивание завершено за {dt:.1f} с ({len(segments)} строк).")
    return segments, dt


# ============================================================================
# ДВИЖОК 2 (запасной): Whisper DTW (stable-ts + условный RMS snap)
# ============================================================================

def _conditional_rms_snap(segments: list[dict], anchors: list[dict], rms, total_dur: float, pad: float):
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
                    if len(words) == 1:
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

        for wi, w in enumerate(words):
            if wi > 0 and w["start"] < words[wi - 1]["end"]:
                w["start"] = words[wi - 1]["end"]
            if w["end"] < w["start"] + 0.07:
                w["end"] = round(w["start"] + 0.08, 3)
        if out and words[0]["start"] < out[-1]["end"] + 0.02:
            words[0]["start"] = round(out[-1]["end"] + 0.02, 3)
            if words[0]["end"] < words[0]["start"] + 0.07:
                words[0]["end"] = round(words[0]["start"] + 0.08, 3)

        out.append({"id": seg["id"], "start": words[0]["start"], "end": words[-1]["end"], "text": seg["text"], "words": words})
    return out


def run_engine_whisper(vocals_path: Path, anchors: list[dict], model_name: str, language: str, pad: float, threads: int, no_rms_snap: bool):
    import numpy as np
    import soundfile as sf
    import stable_whisper

    wav, sr = sf.read(str(vocals_path))
    mono = wav.mean(axis=1) if wav.ndim > 1 else wav
    total_dur = len(mono) / sr

    print(f"[Whisper] Загружаю faster-whisper '{model_name}' (cpu, int8, threads={threads})...")
    t_load = time.time()
    model = stable_whisper.load_faster_whisper(model_name, device="cpu", compute_type="int8", cpu_threads=threads)
    print(f"[Whisper] Модель готова за {time.time() - t_load:.1f} с. Построчный DTW-alignment ({len(anchors)} строк)...")

    t0 = time.time()
    raw_segments = []
    tmp_dir = vocals_path.parent / "_align_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)

    for idx, anc in enumerate(anchors):
        prev_end = anchors[idx - 1]["end"] - 0.15 if idx > 0 else 0.0
        next_start = anchors[idx + 1]["start"] + 0.15 if idx + 1 < len(anchors) else total_dur
        w0 = max(0.0, max(prev_end - 0.15, anc["start"] - pad))
        w1 = min(total_dur, min(next_start + 0.15, anc["end"] + pad))
        if w1 <= w0 + 0.35:
            w0 = max(0.0, anc["start"] - 0.4)
            w1 = min(total_dur, anc["end"] + 0.4)

        chunk_path = tmp_dir / f"line_{anc['id']:04d}.wav"
        sf.write(str(chunk_path), wav[int(w0 * sr) : int(w1 * sr)], sr)

        display_tokens, align_words, span_counts = prepare_alignment_mapping(anc["text"], language)
        res = model.align(
            str(chunk_path), " ".join(align_words),
            language=language, vad=False, original_split=True, max_word_dur=3.5, suppress_silence=True, verbose=None,
        )
        chunk_path.unlink(missing_ok=True)

        aligned_flat = []
        for seg in res.segments:
            for w in seg.words:
                tok = w.word.strip()
                if tok:
                    aligned_flat.append({"word": tok, "start": float(w.start) + w0, "end": float(w.end) + w0, "prob": float(getattr(w, "probability", 0.0))})

        words = collapse_aligned_words(aligned_flat, display_tokens, span_counts, anc["start"], anc["end"])
        raw_segments.append({"id": anc["id"], "start": words[0]["start"], "end": words[-1]["end"], "text": anc["text"], "words": words, "_win0": w0})

    shutil.rmtree(tmp_dir, ignore_errors=True)
    dt = round(time.time() - t0, 2)
    print(f"[Whisper] Завершено за {dt:.1f} с.")

    if no_rms_snap:
        final_segments = [{k: v for k, v in s.items() if not k.startswith("_")} for s in raw_segments]
    else:
        hop = int(sr * 0.01)
        rms = np.sqrt(np.mean(mono[: (len(mono) // hop) * hop].reshape(-1, hop) ** 2, axis=1))
        final_segments = _conditional_rms_snap(raw_segments, anchors, rms, total_dur, pad)
        print("[Whisper] Применён условный RMS onset/offset snap.")
    return final_segments, dt


def run_draft_whisper(vocals_path: Path, model_name: str, language: str, threads: int):
    """
    Автономный черновик БЕЗ текста и БЕЗ мультимодальной LLM:
    сжимает тишину/проигрыши на vocals.wav и распознаёт вокал через faster-whisper (vad_filter=False).
    Результат — черновые сегменты (для media/lyrics.txt + subtitles.srt + words.json),
    которые режиссёр может подправить и прогнать через точный CTC MMS_FA.
    """
    import numpy as np
    import soundfile as sf
    from faster_whisper import WhisperModel

    wav, sr = sf.read(str(vocals_path))
    mono = wav.mean(axis=1) if wav.ndim > 1 else wav
    if sr != 16000:
        import torch
        import torchaudio
        mono_16k = torchaudio.functional.resample(
            torch.from_numpy(mono.astype(np.float32)).unsqueeze(0), sr, 16000
        ).squeeze(0).numpy()
    else:
        mono_16k = mono.astype(np.float32)

    comp, smap = _compress_vocals_silence(mono_16k, 16000)
    tmp_wav = vocals_path.parent / "_draft_comp_16k.wav"
    sf.write(str(tmp_wav), comp, 16000)

    print(f"[Draft Whisper] Загружаю faster-whisper '{model_name}' (cpu, int8, threads={threads})...")
    t0 = time.time()
    model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads)
    out = []
    whisper_lang = None if not language or language.lower() == "auto" else language
    segs_iter, info = model.transcribe(
        str(tmp_wav),
        language=whisper_lang,
        vad_filter=False,
        word_timestamps=True,
        condition_on_previous_text=False,
        no_speech_threshold=0.75,
    )
    if getattr(info, "language", None):
        print(f"[Draft Whisper] Язык: {info.language} (p={getattr(info, 'language_probability', 0.0):.2f})")

    def _make_prop_sylls(word_txt: str, ws: float, we: float) -> list[dict]:
        parts = split_word_to_syllables(word_txt)
        dur = max(0.04, we - ws)
        tot = sum(max(1, len(p)) for p in parts) or 1
        cur = ws
        res = []
        for p in parts:
            span = dur * (max(1, len(p)) / tot)
            res.append({"text": p, "start": round(cur, 3), "end": round(cur + span, 3)})
            cur += span
        if res:
            res[-1]["end"] = round(we, 3)
        return res

    for s in segs_iter:
        txt = (s.text or "").strip()
        if not txt:
            continue
        words = []
        for w in (s.words or []):
            wt = (w.word or "").strip()
            if not wt:
                continue
            ws = round(_map_comp_to_orig(float(w.start), smap), 3)
            we = round(_map_comp_to_orig(float(w.end), smap), 3)
            if we <= ws + 0.04:
                we = round(ws + 0.06, 3)
            words.append({
                "word": wt,
                "start": ws,
                "end": we,
                "prob": round(float(getattr(w, "probability", 0.0)), 3),
                "syllables": _make_prop_sylls(wt, ws, we),
            })
        if not words:
            ws = round(_map_comp_to_orig(float(s.start), smap), 3)
            we = round(max(ws + 0.1, _map_comp_to_orig(float(s.end), smap)), 3)
            words = [{"word": txt, "start": ws, "end": we, "prob": 0.0, "syllables": _make_prop_sylls(txt, ws, we)}]
        out.append({
            "id": len(out) + 1,
            "start": words[0]["start"],
            "end": words[-1]["end"],
            "text": " ".join(w["word"] for w in words),
            "words": words,
        })

    tmp_wav.unlink(missing_ok=True)
    dt = round(time.time() - t0, 2)
    print(f"[Draft Whisper] Черновик готов за {dt:.1f} с ({len(out)} строк).")
    return out, dt


def prepare_existing_vocals(audio_path: Path, vocals_path: Path):
    """Если пользователь уже загрузил готовую дорожку вокала — пропускаем Demucs."""
    vocals_path.parent.mkdir(parents=True, exist_ok=True)
    if audio_path.resolve() == vocals_path.resolve():
        print(f"[STAGE] vocals_ready: Используется готовый вокал {vocals_path.name}")
        return
    if audio_path.suffix.lower() == ".wav":
        shutil.copy2(audio_path, vocals_path)
        print(f"[STAGE] vocals_ready: Скопирован готовый WAV-вокал -> {vocals_path.name}")
        return
    print(f"[STAGE] vocals_ready: Конвертирую готовый вокал {audio_path.name} -> WAV (без Demucs)...")
    res = subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(audio_path), "-ac", "2", "-ar", "44100", str(vocals_path)],
        capture_output=True, text=True,
    )
    if res.returncode != 0:
        raise RuntimeError(f"FFmpeg не смог конвертировать вокал: {res.stderr.strip()}")


def main():
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
            sys.stderr.reconfigure(encoding="utf-8", line_buffering=True)
        except Exception:
            pass

    p = argparse.ArgumentParser(description="NS Subtitle Transcriber: Demucs + CTC MMS_FA / Whisper")
    p.add_argument("--audio", required=True, help="Путь к исходному аудиофайлу трека")
    p.add_argument("--vocals", required=True, help="Путь к кэшу vocals.wav (создаётся через Demucs)")
    p.add_argument("--engine", choices=["ctc", "whisper"], default="ctc", help="Движок выравнивания: ctc (по умолчанию, фонемный MMS_FA) или whisper (stable-ts)")
    p.add_argument("--lyrics", help="Чистый текст песни (.txt) — для CTC-выравнивания БЕЗ якорей и БЕЗ аудио-LLM!")
    p.add_argument("--anchors", help="Файл якорей (.srt или .json) — необязателен для ctc, обязателен для whisper")
    p.add_argument("--draft", action="store_true", help="Автономный черновик с нуля (Demucs + Whisper) — создаёт lyrics.txt, subtitles.srt и words.json")
    p.add_argument("--out-lyrics", help="Куда сохранить черновик lyrics.txt (используется с --draft)")
    p.add_argument("--out-words", help="Куда сохранить words.json")
    p.add_argument("--out-srt", help="Куда сохранить уточнённый subtitles.srt")
    p.add_argument("--model", default="turbo", help="Модель faster-whisper (для --engine whisper или --draft)")
    p.add_argument("--language", default="ru", help="Язык текста (по умолчанию: ru)")
    p.add_argument("--pad", type=float, default=0.7, help="Запас окна вокруг якоря, сек (по умолчанию: 0.7)")
    p.add_argument("--threads", type=int, default=8, help="Потоков CPU для Whisper")
    p.add_argument("--demucs-jobs", type=int, default=4, help="Потоков CPU для Demucs")
    p.add_argument("--demucs-only", action="store_true", help="Только выделить vocals.wav")
    p.add_argument("--skip-demucs", action="store_true", help="Пропустить Demucs (входной файл уже является дорожкой вокала)")
    p.add_argument("--force-demucs", action="store_true", help="Пересчитать vocals.wav заново")
    p.add_argument("--no-rms-snap", action="store_true", help="Отключить условный RMS snap (для --engine whisper)")
    p.add_argument("--line-preset", choices=["as_heard", "phrase", "short_1_2"], default="as_heard", help="Пресет разбивки на строки: as_heard | phrase | short_1_2")
    p.add_argument("--lowercase", action="store_true", help="Без больших букв (нижний регистр)")
    p.add_argument("--no-punct", action="store_true", help="Убрать знаки препинания")
    p.add_argument("--numbers-to-words", action="store_true", help="Преобразовать цифры в текст (слова)")
    p.add_argument("--cache-dir", help="Папка кэша моделей (.models_cache)")
    args = p.parse_args()

    cache_dir = Path(args.cache_dir) if args.cache_dir else None
    if cache_dir:
        cache_dir.mkdir(parents=True, exist_ok=True)
        os.environ["HF_HOME"] = str(cache_dir / "huggingface")
        os.environ["TORCH_HOME"] = str(cache_dir / "torch")
        os.environ["XDG_CACHE_HOME"] = str(cache_dir / "xdg")

    audio_path = Path(args.audio)
    vocals_path = Path(args.vocals)
    if not audio_path.exists():
        print(f"ERROR: Аудио не найдено: {audio_path}", file=sys.stderr)
        sys.exit(1)

    if args.skip_demucs:
        prepare_existing_vocals(audio_path, vocals_path)
    else:
        print("[STAGE] demucs: Выделяю дорожку вокала (HTDemucs)...")
        ensure_vocals_demucs(audio_path, vocals_path, force=args.force_demucs, jobs=args.demucs_jobs)

    if args.demucs_only:
        print("[STAGE] done: Готово (--demucs-only).")
        return

    if args.draft:
        print("[STAGE] draft: Распознаю черновик субтитров (faster-whisper)...")
        final_segments, dt = run_draft_whisper(vocals_path, args.model, args.language, args.threads)
        model_label = f"draft_whisper_{args.model}"
        engine_used = "draft_whisper"
        anchors = None
    else:
        anchors = load_anchors(Path(args.anchors)) if args.anchors else None
        lyrics_lines = load_lyrics_lines(Path(args.lyrics)) if args.lyrics else None
        engine_used = args.engine

        if args.engine == "ctc":
            if not anchors and not lyrics_lines:
                print("ERROR: Для --engine ctc укажи --lyrics <file.txt> или --anchors <file.srt|json> (или --draft для черновика с нуля)", file=sys.stderr)
                sys.exit(1)
            print("[STAGE] align: Фонемное выравнивание слов и слогов (Meta MMS_FA CTC)...")
            ctc_lang = "ru" if not args.language or args.language.lower() == "auto" else args.language
            final_segments, dt = run_engine_ctc(vocals_path, anchors, lyrics_lines, ctc_lang, args.pad, cache_dir)
            model_label = "mms_fa_ctc"
        else:
            if not anchors:
                print("ERROR: Для --engine whisper требуется --anchors <file.srt|json>", file=sys.stderr)
                sys.exit(1)
            print("[STAGE] align: Построчное выравнивание (Whisper DTW)...")
            final_segments, dt = run_engine_whisper(vocals_path, anchors, args.model, args.language, args.pad, args.threads, args.no_rms_snap)
            model_label = f"whisper_{args.model}"

    final_segments = postprocess_segments(
        final_segments,
        language=args.language,
        line_preset=args.line_preset,
        lowercase=args.lowercase,
        no_punct=args.no_punct,
        numbers_to_words=args.numbers_to_words,
    )

    if args.draft and args.out_lyrics:
        out_l = Path(args.out_lyrics)
        out_l.parent.mkdir(parents=True, exist_ok=True)
        out_l.write_text("\n".join(s["text"] for s in final_segments) + "\n", encoding="utf-8")
        print(f"[OK] Черновик текста -> {out_l} ({len(final_segments)} строк)")

    total_words = sum(len(s["words"]) for s in final_segments)
    payload = {
        "version": 1,
        "sourceAudio": audio_path.name,
        "engine": engine_used,
        "model": model_label,
        "anchorFree": anchors is None,
        "language": args.language,
        "elapsedSec": dt,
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

    print("[STAGE] done: Транскрибация завершена!")


if __name__ == "__main__":
    main()
