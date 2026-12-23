/**
 * Файл: core/build/camera_rig.js
 * Версия: 1.0.0 (T5: Единый виртуальный риг 2.5D-камеры)
 * Описание: Общая виртуальная камера для многослойного 2.5D-параллакса и субтитров.
 *
 * Как работает:
 *   - На `:root` объявляются 4 управляемые переменные камеры:
 *     `--cam-x` (сдвиг X), `--cam-y` (сдвиг Y), `--cam-zoom` (наезд), `--cam-rot` (крен).
 *   - Каждый слой сцены/параллакса (класс `.cam-layer`) получает свой `--cam-factor`
 *     (автоматически от глубины `n` либо вручную через `layerCamFactor` / `cameraRig.layerFactor`)
 *     и умножает на него движение камеры через отдельные CSS-свойства `translate` / `scale` / `rotate`,
 *     НЕ конфликтуя с `transform` собственных анимаций (`clouds_drift_x`, `parallax_soft_*`, и др.).
 *   - Для субтитров используется `.cam-layer.cam-no-overscan` (движение в 2.5D без лишнего overscan-зума).
 */

export const CAMERA_PRESETS = {
    handheld: {
        overscan: 1.08,
        motion: {
            x: 'calc((var(--sine-slow) - 0.5) * 38px + (var(--sine-med) - 0.5) * 10px)',
            y: 'calc((var(--sine-med) - 0.5) * 18px)',
            zoom: 'calc(var(--bass) * 0.025)',
            rot: 'calc((var(--sine-slow) - 0.5) * 0.7deg)'
        }
    },
    bass_depth: {
        overscan: 1.06,
        motion: {
            x: 'calc((var(--sine-slow) - 0.5) * 20px)',
            y: 'calc(var(--bass) * -12px)',
            zoom: 'calc(var(--bass) * 0.065 + var(--accent) * 0.035)',
            rot: 'calc((var(--sine-slow) - 0.5) * 0.5deg + var(--bass) * 0.4deg)'
        }
    },
    cinematic_drift: {
        overscan: 1.10,
        motion: {
            x: 'calc((var(--sine-slow) - 0.5) * 56px)',
            y: 'calc((var(--sine-slow) - 0.5) * -16px)',
            zoom: 'calc(var(--sine-slow) * 0.045)',
            rot: 'calc((var(--sine-slow) - 0.5) * 0.9deg)'
        }
    }
};

/**
 * Вычисляет итоговые настройки рига камеры из `director.cameraRig` (с учётом пресета).
 * Возвращает `null`, если риг выключен.
 */
export function resolveCameraRig(director = {}) {
    const raw = director?.cameraRig;
    if (!raw || raw.enabled !== true) return null;

    const preset = raw.preset && CAMERA_PRESETS[raw.preset] ? CAMERA_PRESETS[raw.preset] : null;
    const overscan = Number(raw.overscan) >= 1
        ? Number(raw.overscan)
        : (preset ? preset.overscan : 1.06);

    const motion = {
        x: raw.motion?.x ?? preset?.motion?.x ?? '0px',
        y: raw.motion?.y ?? preset?.motion?.y ?? '0px',
        zoom: raw.motion?.zoom ?? preset?.motion?.zoom ?? '0',
        rot: raw.motion?.rot ?? preset?.motion?.rot ?? '0deg'
    };

    const depthScale = {
        hero: Number(raw.depthScale?.hero) >= 0 ? Number(raw.depthScale.hero) : 1.0,
        fgStep: Number(raw.depthScale?.fgStep) >= 0 ? Number(raw.depthScale.fgStep) : 0.35,
        bgFalloff: Number(raw.depthScale?.bgFalloff) > 0 ? Number(raw.depthScale.bgFalloff) : 0.45,
        minBg: Number(raw.depthScale?.minBg) >= 0 ? Number(raw.depthScale.minBg) : 0.15
    };

    const transition = typeof raw.transition === 'string' && raw.transition.trim()
        ? raw.transition.trim()
        : '';

    return {
        enabled: true,
        preset: raw.preset || '',
        overscan,
        motion,
        depthScale,
        layerFactor: raw.layerFactor && typeof raw.layerFactor === 'object' ? raw.layerFactor : {},
        transition
    };
}

/**
 * Вычисляет коэффициент глубины `--cam-factor` для конкретного слоя:
 *   1. Явное значение в `pool.layerCamFactor[file]` или `director.cameraRig.layerFactor[file]`;
 *   2. Автоматический оптический расчёт от глубины `n`:
 *      - `n === 0` (герой / фокус) → `1.0`
 *      - `n < 0` (передний план, ближе к объективу) → `1.0 + min(|n|, 3) * 0.35` (`b-1` → `1.35`, `b-2` → `1.70`)
 *      - `n > 0` (задний план, глубже) → `max(0.15, 1 / (1 + n * 0.45))` (`b1` → `0.69`, `b2` → `0.53`, `b3` → `0.43`, `b4` → `0.36`)
 */
export function computeLayerCamFactor({ fileName, n = 0, poolCamFactorMap = null, rig = null }) {
    if (!rig) return null;
    const lower = String(fileName || '').toLowerCase();

    const pick = (map) => {
        if (!map || typeof map !== 'object') return null;
        const hit = Object.keys(map).find(k => k.toLowerCase() === lower);
        if (hit === undefined) return null;
        const val = Number(map[hit]);
        return Number.isFinite(val) ? val : null;
    };

    const fromPool = pick(poolCamFactorMap);
    if (fromPool !== null) return Number(fromPool.toFixed(3));

    const fromGlobal = pick(rig.layerFactor);
    if (fromGlobal !== null) return Number(fromGlobal.toFixed(3));

    const ds = rig.depthScale;
    const depth = Number(n) || 0;
    if (depth === 0) return Number(ds.hero.toFixed(3));
    if (depth < 0) {
        return Number((ds.hero + Math.min(Math.abs(depth), 3) * ds.fgStep).toFixed(3));
    }
    return Number(Math.max(ds.minBg, ds.hero / (1 + depth * ds.bgFalloff)).toFixed(3));
}

/** Возвращает объединённую строку всех CSS-выражений камеры (для авто-детекта используемых сигналов). */
export function getCameraRigExpressionText(director = {}) {
    const rig = resolveCameraRig(director);
    if (!rig) return '';
    return `${rig.motion.x} ${rig.motion.y} ${rig.motion.zoom} ${rig.motion.rot}`;
}

/** Компилирует CSS-блок рига 2.5D-камеры для включения в `compositions/reactors.css`. */
export function compileCameraRigCss(director = {}, log = () => {}) {
    const rig = resolveCameraRig(director);
    if (!rig) return '';

    const transitionCss = rig.transition
        ? `\n    transition: ${rig.transition};`
        : '';

    let css = `/* === ЕДИНЫЙ ВИРТУАЛЬНЫЙ РИГ 2.5D-КАМЕРЫ (CAMERA RIG) === */\n`;
    css += `@property --cam-x { syntax: '<length>'; inherits: true; initial-value: 0px; }\n`;
    css += `@property --cam-y { syntax: '<length>'; inherits: true; initial-value: 0px; }\n`;
    css += `@property --cam-zoom { syntax: '<number>'; inherits: true; initial-value: 0; }\n`;
    css += `@property --cam-rot { syntax: '<angle>'; inherits: true; initial-value: 0deg; }\n\n`;

    css += `:root {\n`;
    css += `    --cam-overscan: ${rig.overscan};\n`;
    css += `    --cam-x: ${rig.motion.x};\n`;
    css += `    --cam-y: ${rig.motion.y};\n`;
    css += `    --cam-zoom: ${rig.motion.zoom};\n`;
    css += `    --cam-rot: ${rig.motion.rot};\n`;
    css += `}\n\n`;

    css += `.cam-layer {\n`;
    css += `    translate: calc(var(--cam-x, 0px) * var(--cam-factor, 1)) calc(var(--cam-y, 0px) * var(--cam-factor, 1));\n`;
    css += `    scale: calc(1 + (var(--cam-overscan, 1) - 1) * var(--cam-factor, 1) + var(--cam-zoom, 0) * var(--cam-factor, 1));\n`;
    css += `    rotate: calc(var(--cam-rot, 0deg) * var(--cam-factor, 1));${transitionCss}\n`;
    css += `}\n\n`;

    css += `.cam-layer.cam-no-overscan {\n`;
    css += `    scale: calc(1 + var(--cam-zoom, 0) * var(--cam-factor, 1));\n`;
    css += `}\n\n`;

    log(`🎥 Виртуальный риг 2.5D-камеры активен${rig.preset ? ` (пресет: ${rig.preset})` : ''} · overscan: ${rig.overscan}`);
    return css;
}
