#!/usr/bin/env python3
"""Генератор тёмных индустриальных микро-SFX для движка Icar-VB (проект NOMOEX-32).

Версия 2.0 — серьёзный саунд-дизайн без «мультяшных» синусоидальных писков:
  * Вся механика, щелчки, обрыв проволоки и осколки строятся из фильтрованного шума
    (биквадратные фильтры lowpass/highpass/bandpass) и коротких физических гребенчатых
    резонаторов (waveguide comb), с финальной обработкой в тёмной комнате через FFmpeg.
  * Низкочастотные опоры (гул сканера и саб-удар шлема) жёстко привязаны к тональности
    трека «The School Of Life» — B♭ minor (B♭1 = 58.27 Гц, B♭0 = 29.14 Гц, F2 = 87.31 Гц),
    а ритм клавиатуры — к сетке долей из data/beats.json (~100.5 BPM / 0.30 с).
  * Хвост финальной гитары (06_crt_shutdown) вырезается напрямую из реального финала
    основного трека и растягивается тёмным низкочастотным ревербом.
  * Основной трек project.audioFile НЕ изменяется и НЕ склеивается со звуками:
    все 7 отдельных SFX-файлов кладутся в корень projects/<клип>/media/ (как требует
    core/build/audio.js) для независимого подключения через director.audioTracks
    с индивидуальными start, duration и volume (архивные .wav дублируются в media/sfx-sound/).

Зависимости: стандартный Python 3 + ffmpeg в PATH. Полностью детерминированный (seed).
"""

import argparse
import array
import json
import math
import random
import shutil
import subprocess
import wave
from pathlib import Path

SR = 44100

# Тональность «The School Of Life»: B♭ minor (A♯ minor)
BB0 = 29.135
BB1 = 58.270
F2 = 87.307
BB2 = 116.541


class Biquad:
    """Классический 2-полюсный цифровой биквадратный фильтр (RBJ Audio EQ Cookbook)."""

    def __init__(self, mode: str, freq: float, q: float = 0.707):
        freq = max(20.0, min(SR * 0.45, freq))
        w0 = 2.0 * math.pi * freq / SR
        cw = math.cos(w0)
        sw = math.sin(w0)
        alpha = sw / (2.0 * max(0.1, q))

        if mode == "lp":
            b0 = (1.0 - cw) * 0.5
            b1 = 1.0 - cw
            b2 = (1.0 - cw) * 0.5
        elif mode == "hp":
            b0 = (1.0 + cw) * 0.5
            b1 = -(1.0 + cw)
            b2 = (1.0 + cw) * 0.5
        elif mode == "bp":
            b0 = alpha
            b1 = 0.0
            b2 = -alpha
        else:
            raise ValueError(f"Unknown filter mode: {mode}")

        a0 = 1.0 + alpha
        a1 = -2.0 * cw
        a2 = 1.0 - alpha

        self.b0 = b0 / a0
        self.b1 = b1 / a0
        self.b2 = b2 / a0
        self.a1 = a1 / a0
        self.a2 = a2 / a0
        self.x1 = 0.0
        self.x2 = 0.0
        self.y1 = 0.0
        self.y2 = 0.0

    def step(self, x: float) -> float:
        y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2 - self.a1 * self.y1 - self.a2 * self.y2
        self.x2 = self.x1
        self.x1 = x
        self.y2 = self.y1
        self.y1 = y
        return y


class DampedComb:
    """Физический металлический резонатор (линия задержки с демпфированием верхних частот)."""

    def __init__(self, delay_ms: float, feedback: float = 0.72, damp: float = 0.35):
        self.n = max(4, int(round(delay_ms * SR / 1000.0)))
        self.buf = [0.0] * self.n
        self.idx = 0
        self.fb = feedback
        self.damp = damp
        self.lp = 0.0

    def step(self, x: float) -> float:
        out = self.buf[self.idx]
        self.lp = out * (1.0 - self.damp) + self.lp * self.damp
        self.buf[self.idx] = x + self.lp * self.fb
        self.idx = (self.idx + 1) % self.n
        return out


def normalize_stereo(L: list[float], R: list[float], peak: float = 0.88) -> tuple[list[float], list[float]]:
    mx = max((max(abs(a), abs(b)) for a, b in zip(L, R)), default=0.0)
    if mx > 1e-6:
        g = peak / mx
        L = [x * g for x in L]
        R = [x * g for x in R]
    return L, R


def write_wav_stereo(path: Path, left: list[float], right: list[float]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = array.array("h")
    n = min(len(left), len(right))
    for i in range(n):
        l = max(-0.98, min(0.98, left[i]))
        r = max(-0.98, min(0.98, right[i]))
        pcm.append(int(l * 32767))
        pcm.append(int(r * 32767))
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())


def read_wav_stereo(path: Path) -> tuple[list[float], list[float]]:
    with wave.open(str(path), "rb") as wf:
        ch = wf.getnchannels()
        n = wf.getnframes()
        raw = wf.readframes(n)
    arr = array.array("h")
    arr.frombytes(raw)
    if ch == 2:
        left = [arr[i] / 32768.0 for i in range(0, len(arr), 2)]
        right = [arr[i + 1] / 32768.0 for i in range(0, len(arr), 2)]
    else:
        left = [v / 32768.0 for v in arr]
        right = list(left)
    return left, right


def master_to_wav_and_mp3(raw_wav: Path, final_wav: Path, final_mp3: Path, af: str) -> None:
    """Прогоняет сырой синтез через тёмный мастеринг-тракт FFmpeg в .wav и .mp3."""
    final_wav.parent.mkdir(parents=True, exist_ok=True)
    final_mp3.parent.mkdir(parents=True, exist_ok=True)
    res1 = subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(raw_wav), "-af", af, "-ar", str(SR), "-ac", "2", str(final_wav)],
        capture_output=True,
        text=True,
    )
    if res1.returncode != 0:
        raise RuntimeError(f"FFmpeg WAV ошибка ({final_wav.name}): {res1.stderr}")

    res2 = subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(final_wav), "-c:a", "libmp3lame", "-b:a", "256k", str(final_mp3)],
        capture_output=True,
        text=True,
    )
    if res2.returncode != 0:
        raise RuntimeError(f"FFmpeg MP3 ошибка ({final_mp3.name}): {res2.stderr}")


def sfx_01_corpol_scanner(rng: random.Random) -> tuple[list[float], list[float], str]:
    """00:00–00:04.6 — тёмный индустриальный гул балласта в B♭ minor + сдержанный треск сканера."""
    dur = 4.6
    n = int(dur * SR)
    L = [0.0] * n
    R = [0.0] * n

    lp_hum = Biquad("lp", 175.0, 0.9)
    bp_air_l = Biquad("bp", 420.0, 1.4)
    bp_air_r = Biquad("bp", 460.0, 1.4)
    bp_crackle = Biquad("bp", 2300.0, 2.2)

    for i in range(n):
        t = i / SR
        # Тяжёлый низкий трансформаторный гул строго в тональности трека (B♭1 = 58.27 Гц + B♭0 + квинта F2)
        raw_hum = (
            0.55 * math.sin(2.0 * math.pi * BB1 * t)
            + 0.30 * math.sin(2.0 * math.pi * BB0 * t)
            + 0.18 * math.sin(2.0 * math.pi * F2 * t)
            + 0.12 * math.sin(2.0 * math.pi * BB2 * t)
        )
        # Лёгкая аналоговая сатурация и строгий lowpass — давление, никакого писка
        hum = lp_hum.step(math.tanh(raw_hum * 1.9))

        # Тёмный серверный воздух (фильтрованный шум)
        air_l = bp_air_l.step(rng.uniform(-1.0, 1.0)) * 0.28
        air_r = bp_air_r.step(rng.uniform(-1.0, 1.0)) * 0.28

        # Короткий приглушённый треск данных только на пиксельном распаде (2.3–4.1 с)
        cr = 0.0
        if 2.3 <= t <= 4.1:
            g_env = math.sin(math.pi * (t - 2.3) / 1.8)
            burst = rng.uniform(-1.0, 1.0) if rng.random() < (0.06 + 0.16 * g_env) else 0.0
            cr = bp_crackle.step(burst) * 0.42 * g_env

        env = min(1.0, t / 0.45) * min(1.0, max(0.0, (dur - t) / 0.65))
        L[i] = (hum * 0.85 + air_l + cr * 0.9) * env
        R[i] = (hum * 0.85 + air_r - cr * 0.75) * env

    L, R = normalize_stereo(L, R, 0.85)
    af = "highpass=f=28,lowpass=f=4200,aecho=0.8:0.7:42|95:0.22|0.14,alimiter=limit=0.9"
    return L, R, af


def sfx_02_cyber_typing(rng: random.Random, beats: list[float]) -> tuple[list[float], list[float], str]:
    """00:12.14–00:15.05 — тяжёлые сухие механические удары клавиш/реле строго в бит."""
    dur = 2.90
    n = int(dur * SR)
    L = [0.0] * n
    R = [0.0] * n

    # Берём реальные доли из beats.json в окне 12.14–14.95 с (шаг ~0.30 с)
    rel_hits = [b - 12.14 for b in beats if 12.14 <= b <= 14.88]
    if len(rel_hits) < 6:
        rel_hits = [0.00, 0.30, 0.60, 0.90, 1.20, 1.50, 1.80, 2.10, 2.40, 2.68]

    for idx, ht in enumerate(rel_hits):
        st = int(round(ht * SR))
        vel = 0.62 + 0.36 * (idx / max(1, len(rel_hits) - 1))
        pan_l = 0.48 + 0.18 * math.sin(idx * 1.9)
        pan_r = 1.0 - pan_l

        # Три чистых шумовых слоя на каждый удар: щёлчок колпачка + корпус переключателя + глухой удар станины
        hp_snap = Biquad("hp", 3100.0 + (idx % 3) * 350.0, 0.9)
        bp_body = Biquad("bp", 1050.0 + (idx % 4) * 140.0, 3.0)
        bp_thud = Biquad("bp", 185.0 + (idx % 2) * 25.0, 1.6)
        comb = DampedComb(0.62 + (idx % 3) * 0.11, feedback=0.42, damp=0.55)

        ln = int(0.085 * SR)
        for k in range(ln):
            if st + k >= n:
                break
            t = k / SR
            rn = rng.uniform(-1.0, 1.0)
            # Никаких синусоид — только жёсткие короткие импульсы отфильтрованного шума
            snap = hp_snap.step(rn) * math.exp(-t * 420.0) * 1.35
            body = bp_body.step(rn) * math.exp(-t * 145.0) * 1.15
            thud = bp_thud.step(rn) * math.exp(-t * 68.0) * 1.25
            mech = comb.step(snap * 0.45 + body * 0.55) * math.exp(-t * 110.0) * 0.55
            s = math.tanh((snap + body + thud + mech) * 1.7) * vel
            L[st + k] += s * pan_l
            R[st + k] += s * pan_r

    L, R = normalize_stereo(L, R, 0.88)
    af = "highpass=f=85,lowpass=f=6400,aecho=0.8:0.55:19|41:0.20|0.10,alimiter=limit=0.92"
    return L, R, af


def sfx_03_flipclock_click(rng: random.Random) -> tuple[list[float], list[float], str]:
    """Сухой реалистичный механический щелчок перекидного табло 11:59 (чистый foley-шум)."""
    dur = 0.36
    n = int(dur * SR)
    L = [0.0] * n
    R = [0.0] * n

    # 1) 0.005 с — срыв фиксатора; 2) 0.044 с — сухой хлопок жёсткой пластины о корпус
    events = [
        (0.005, 0.52, 3400.0, 1650.0, 260.0, 480.0, 180.0),
        (0.044, 1.00, 2900.0, 1280.0, 165.0, 320.0, 95.0),
    ]
    for t0, amp, f_hp, f_bp, f_low, dec_fast, dec_body in events:
        st = int(t0 * SR)
        ln = int(0.09 * SR)
        hp = Biquad("hp", f_hp, 0.9)
        bp = Biquad("bp", f_bp, 2.4)
        lp_th = Biquad("bp", f_low, 1.8)
        for k in range(ln):
            if st + k >= n:
                break
            t = k / SR
            rn = rng.uniform(-1.0, 1.0)
            s = (
                hp.step(rn) * math.exp(-t * dec_fast) * 1.25
                + bp.step(rn) * math.exp(-t * dec_body) * 1.35
                + lp_th.step(rn) * math.exp(-t * 72.0) * 1.05
            )
            v = math.tanh(s * 1.8) * amp
            L[st + k] += v * 0.96
            R[st + k] += v * 1.00

    L, R = normalize_stereo(L, R, 0.88)
    af = "highpass=f=90,lowpass=f=6800,aecho=0.8:0.5:15:0.16,alimiter=limit=0.92"
    return L, R, af


def sfx_04_wire_snap(rng: random.Random) -> tuple[list[float], list[float], str]:
    """01:46 — жёсткий металлический разрыв стальной проволоки/сетки (waveguide comb, без FM-boing)."""
    dur = 0.85
    n = int(dur * SR)
    L = [0.0] * n
    R = [0.0] * n

    # Негармоническая пачка коротких металлических резонаторов (имитация жёсткой стальной сетки)
    combs_l = [DampedComb(0.47, 0.78, 0.42), DampedComb(0.83, 0.75, 0.48), DampedComb(1.37, 0.70, 0.52)]
    combs_r = [DampedComb(0.53, 0.77, 0.44), DampedComb(0.91, 0.74, 0.49), DampedComb(1.51, 0.69, 0.54)]
    hp_ex = Biquad("hp", 1400.0, 0.8)
    bp_grit = Biquad("bp", 2600.0, 1.7)

    # Три быстрых разрыва нитей сетки
    snaps = [(0.012, 0.82), (0.075, 1.00), (0.148, 0.70)]
    for i in range(n):
        t = i / SR
        exc = 0.0
        for t0, amp in snaps:
            dt = t - t0
            if 0.0 <= dt <= 0.035:
                rn = rng.uniform(-1.0, 1.0)
                exc += rn * math.exp(-dt * 260.0) * amp
        exc_f = hp_ex.step(exc)
        grit = bp_grit.step(exc) * 0.65
        ml = sum(c.step(exc_f * 0.55) for c in combs_l) * 0.55
        mr = sum(c.step(exc_f * 0.55) for c in combs_r) * 0.55
        tail_env = min(1.0, max(0.0, (dur - t) / 0.18))
        L[i] = math.tanh((exc_f * 0.7 + ml + grit) * 1.8) * tail_env
        R[i] = math.tanh((exc_f * 0.7 + mr + grit * 0.9) * 1.8) * tail_env

    L, R = normalize_stereo(L, R, 0.86)
    af = "highpass=f=380,lowpass=f=5800,aecho=0.8:0.65:24|58:0.24|0.12,alimiter=limit=0.90"
    return L, R, af


def sfx_05_helmet_shatter(rng: random.Random) -> tuple[list[float], list[float], str]:
    """03:12.37 — тяжёлый тёмный саб-удар в B♭ + хруст корпуса + реалистичная россыпь осколков."""
    dur = 2.05
    n = int(dur * SR)
    L = [0.0] * n
    R = [0.0] * n

    # 1. Глубокий саб-удар строго в тональности трека (B♭2 -> B♭1 -> 36 Гц) + плотный шумовой хруст
    lp_sub = Biquad("lp", 155.0, 0.85)
    bp_crunch = Biquad("bp", 920.0, 0.9)
    hp_crack = Biquad("hp", 2200.0, 0.8)
    ph = 0.0
    for i in range(int(0.85 * SR)):
        t = i / SR
        f_sub = 36.0 + (BB2 - 36.0) * math.exp(-t * 19.0)
        ph += 2.0 * math.pi * f_sub / SR
        sub = lp_sub.step(math.tanh(math.sin(ph) * 2.1)) * math.exp(-t * 4.2) * 1.15
        rn = rng.uniform(-1.0, 1.0)
        crunch = bp_crunch.step(rn) * math.exp(-t * 16.0) * 1.05
        crack = hp_crack.step(rn) * math.exp(-t * 65.0) * 1.25
        v = math.tanh((sub + crunch + crack) * 1.9)
        L[i] += v
        R[i] += v

    # 2. Россыпь тёмных осколков металла/визора (36 коротких шумовых микро-ударов, без тональных колокольчиков)
    for j in range(36):
        delay = 0.025 + (j / 36.0) ** 1.55 * 1.48 + rng.uniform(0.0, 0.03)
        st = int(delay * SR)
        ln = int(rng.uniform(0.025, 0.065) * SR)
        f_c = rng.uniform(1350.0, 4400.0)
        q_c = rng.uniform(2.0, 3.6)
        dec = rng.uniform(110.0, 260.0)
        amp = rng.uniform(0.16, 0.46) * (1.0 - 0.58 * (j / 36.0))
        pan = rng.uniform(0.08, 0.92)
        bp_d = Biquad("bp", f_c, q_c)
        comb_d = DampedComb(rng.uniform(0.45, 1.25), feedback=0.46, damp=0.58)
        for k in range(ln):
            if st + k >= n:
                break
            t = k / SR
            rn = rng.uniform(-1.0, 1.0)
            grain = bp_d.step(rn) * math.exp(-t * dec)
            shard = (grain * 0.72 + comb_d.step(grain) * 0.45) * amp
            L[st + k] += shard * (1.0 - pan)
            R[st + k] += shard * pan

    L, R = normalize_stereo(L, R, 0.90)
    af = "highpass=f=28,lowpass=f=6000,aecho=0.8:0.75:31|73|142:0.32|0.22|0.14,alimiter=limit=0.94"
    return L, R, af


def sfx_06_crt_shutdown(rng: random.Random, main_audio: Path, tmp_dir: Path) -> tuple[list[float], list[float], str]:
    """04:13.0–04:18.8 — реальный тёмный реверб-хвост финального аккорда + глухой щелчок реле монитора."""
    dur = 5.8
    n = int(dur * SR)
    L = [0.0] * n
    R = [0.0] * n

    # 1. Вырезаем финальный искажённый аккорд B♭ из реального трека (252.60–253.75 с) и уводим в тёмный реверб
    if main_audio.is_file():
        tail_wav = tmp_dir / "_guitar_tail_tmp.wav"
        tail_af = (
            "afade=t=in:st=0:d=0.08,"
            "apad=pad_dur=4.9,"
            "highpass=f=55,lowpass=f=1750,"
            "aecho=0.82:0.86:63|128|215|340:0.52|0.44|0.34|0.24,"
            "aecho=0.78:0.84:160|310:0.36|0.24,"
            "afade=t=out:st=2.4:d=3.1"
        )
        res = subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error",
                "-ss", "252.60", "-t", "1.15",
                "-i", str(main_audio),
                "-af", tail_af,
                "-ar", str(SR), "-ac", "2", "-t", f"{dur:.2f}",
                str(tail_wav),
            ],
            capture_output=True,
            text=True,
        )
        if res.returncode == 0 and tail_wav.is_file():
            gl, gr = read_wav_stereo(tail_wav)
            for i in range(min(n, len(gl))):
                L[i] += gl[i] * 0.95
                R[i] += gr[i] * 0.95
            tail_wav.unlink(missing_ok=True)

    # 2. Глухой физический щелчок выключения питания ЭЛТ + короткий разряд статики (на +1.15 с ≈ 254.15 с)
    # НИКАКОГО мультяшного падающего писка!
    st = int(1.15 * SR)
    ln = int(0.32 * SR)
    hp_sw = Biquad("hp", 2600.0, 0.9)
    bp_sw = Biquad("bp", 780.0, 2.0)
    bp_th = Biquad("bp", 125.0, 1.5)
    bp_st = Biquad("bp", 1900.0, 1.6)
    for k in range(ln):
        if st + k >= n:
            break
        t = k / SR
        rn = rng.uniform(-1.0, 1.0)
        relay = (
            hp_sw.step(rn) * math.exp(-t * 360.0) * 1.15
            + bp_sw.step(rn) * math.exp(-t * 140.0) * 1.05
            + bp_th.step(rn) * math.exp(-t * 48.0) * 1.35
        )
        discharge = bp_st.step(rn) * math.exp(-t * 15.0) * 0.35
        v = math.tanh((relay + discharge) * 1.5) * 0.65
        L[st + k] += v
        R[st + k] += v

    L, R = normalize_stereo(L, R, 0.86)
    af = "highpass=f=32,lowpass=f=5200,alimiter=limit=0.90"
    return L, R, af


def sfx_07_radio_static(rng: random.Random) -> tuple[list[float], list[float], str]:
    """Тёмная подложка помех наблюдения CORPOL для 3 голых брейков PROPER THOUGHT (не меняет основной трек)."""
    dur = 2.60
    n = int(dur * SR)
    L = [0.0] * n
    R = [0.0] * n

    bp_bed = Biquad("bp", 1550.0, 1.3)
    hp_tick = Biquad("hp", 3000.0, 1.0)

    for i in range(n):
        t = i / SR
        rn = rng.uniform(-1.0, 1.0)
        # Короткий сухой squelch-щелчок включения и выключения микрофона
        sq_in = math.exp(-t * 180.0) * 1.6 if t < 0.04 else 0.0
        sq_out = math.exp(-(dur - t) * 160.0) * 1.4 if t > (dur - 0.05) else 0.0
        # Очень сдержанная полосовая радио-статика с редкими микро-провалами
        env = min(1.0, t / 0.03) * min(1.0, max(0.0, (dur - t) / 0.06))
        crackle = hp_tick.step(rn) * (0.65 if rng.random() < 0.025 else 0.0)
        bed = bp_bed.step(rn) * (0.28 + sq_in + sq_out)
        s = math.tanh((bed + crackle) * 1.4) * env
        L[i] = s * 0.95
        R[i] = s * 0.95

    L, R = normalize_stereo(L, R, 0.72)
    af = "highpass=f=520,lowpass=f=2800,acrusher=level_in=1:level_out=1:bits=10:mode=log:aa=1,alimiter=limit=0.85"
    return L, R, af


def main() -> int:
    parser = argparse.ArgumentParser(description="Генератор серьёзных индустриальных SFX v2 для Icar-VB (NOMOEX-32).")
    parser.add_argument("--project", default="NOMOEX-32", help="Имя папки клипа внутри projects/ (по умолчанию NOMOEX-32)")
    args = parser.parse_args()

    if not shutil.which("ffmpeg"):
        raise SystemExit("FFmpeg не найден в PATH.")

    engine_root = Path(__file__).resolve().parents[2]
    proj_dir = engine_root / "projects" / args.project
    if not proj_dir.is_dir():
        raise SystemExit(f"Проект не найден: {proj_dir}")

    cfg = json.loads((proj_dir / "configs" / "config.json").read_text(encoding="utf-8"))
    audio_rel = cfg.get("project", {}).get("audioFile", "media/The school of life 11.mp3")
    main_audio = proj_dir / audio_rel

    beats: list[float] = []
    beats_path = proj_dir / "data" / "beats.json"
    if beats_path.is_file():
        bdata = json.loads(beats_path.read_text(encoding="utf-8"))
        beats = [float(x) for x in bdata.get("beats", [])]

    media_dir = proj_dir / "media"
    wav_dir = media_dir / "sfx-sound"
    wav_dir.mkdir(parents=True, exist_ok=True)

    # Удаляем устаревшие v1-файлы, если остались от предыдущего запуска
    for stale in [
        media_dir / f"sfx_{args.project.lower().replace('-', '')}_stem.mp3",
        media_dir / "The school of life 11_radio_breaks.mp3",
    ]:
        if stale.is_file():
            stale.unlink()
            print(f"  Удалён устаревший файл v1: media/{stale.name}")

    rng = random.Random(32058)
    print(f"=== Генерация индустриальных SFX v2 для {args.project} (тональность B♭ minor / 58.27 Гц) ===")

    specs = [
        ("sfx_01_corpol_scanner", sfx_01_corpol_scanner(rng)),
        ("sfx_02_cyber_typing", sfx_02_cyber_typing(rng, beats)),
        ("sfx_03_flipclock_click", sfx_03_flipclock_click(rng)),
        ("sfx_04_wire_snap", sfx_04_wire_snap(rng)),
        ("sfx_05_helmet_shatter", sfx_05_helmet_shatter(rng)),
        ("sfx_06_crt_shutdown", sfx_06_crt_shutdown(rng, main_audio, wav_dir)),
        ("sfx_07_radio_static", sfx_07_radio_static(rng)),
    ]

    for name, (sl, sr, af) in specs:
        raw_wav = wav_dir / f"_{name}_raw.wav"
        final_wav = wav_dir / f"{name}.wav"
        final_mp3 = media_dir / f"{name}.mp3"
        write_wav_stereo(raw_wav, sl, sr)
        master_to_wav_and_mp3(raw_wav, final_wav, final_mp3, af)
        raw_wav.unlink(missing_ok=True)
        print(f"  OK: media/{name}.mp3  (+ архив media/sfx-sound/{name}.wav)")

    print("\nГотово. Все дорожки готовы для раздельного подключения в director-config.json -> audioTracks.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
