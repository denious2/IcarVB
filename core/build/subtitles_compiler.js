/**
 * Файл: core/build/subtitles_compiler.js
 * Версия: 3.9.0 (Tree-Shaking textStyles by director.subtitlesConfig)
 * Описание: Умный компилятор стилей и шрифтов для субтитров из library.json.
 *           Очищен от хардкодных цветов и блокирующих !important для корректной работы анимаций.
 *           При переданном director компилирует только те textStyles, которые реально
 *           используются в director.subtitlesConfig (defaultStyle + overrideBySectionType),
 *           чтобы чужие стили из общей библиотеки не засоряли reactors.css и линтер HyperFrames.
 */

import fs from 'fs';
import path from 'path';

function collectUsedTextStyles(director) {
    if (!director || typeof director !== 'object') return null;
    const subsCfg = director.subtitlesConfig;
    if (!subsCfg || subsCfg.enabled === false) return new Set();

    const used = new Set();
    used.add(subsCfg.defaultStyle || 'base_box');
    if (subsCfg.accentStyle) used.add(subsCfg.accentStyle);

    const overrides = subsCfg.overrideBySectionType || {};
    for (const ov of Object.values(overrides)) {
        if (ov && typeof ov === 'object' && ov.style) {
            used.add(ov.style);
        }
    }
    return used;
}

export function compileSubtitlesStyles(library, director = null) {
    let css = "/* === COMPILED SUBTITLES & FONTS === */\n\n";

    // Умный поиск: ищем шрифты в корне или в effectsPool
    const pool = library?.effectsPool || {};
    const localFonts = library?.fonts || pool.fonts || {};
    // Сетевые шрифты подключаются только явным флагом: каждый @import — запрос в интернет
    // во время рендера, а HyperFrames требует детерминизма (и офлайн-воспроизводимости).
    const webFontsOn = pool.webFontsEnabled === true;
    const webFonts = webFontsOn ? (pool.webFonts || {}) : {};
    const fonts = { ...localFonts, ...webFonts };
    for (const [fontName, fontFaceRule] of Object.entries(fonts)) {
        css += `${fontFaceRule}\n`;
    }
    if (!webFontsOn && Object.keys(pool.webFonts || {}).length > 0) {
        css += "/* webFonts отключены: effectsPool.webFontsEnabled = false (детерминизм) */\n";
    }
    css += "\n";

    // Умный поиск стилей текста
    const textStyles = library?.textStyles || library?.effectsPool?.textStyles || {};
    const usedStyles = collectUsedTextStyles(director);

    for (const [styleKey, styleData] of Object.entries(textStyles)) {
        if (usedStyles && !usedStyles.has(styleKey)) continue;
        css += `.sub-style-${styleKey} {\n`;
        
        // Защита от легаси: если стиль передан сырой строкой
        if (typeof styleData === 'string') {
            css += `    ${styleData}\n}\n\n`;
            continue;
        }
        
        // Базовые шрифтовые настройки (!important допустим, чтобы перебить сброс стилей браузера)
        const fontFamily = styleData.font || 'Jura';
        css += `    font-family: '${fontFamily}', sans-serif !important;\n`;
        css += `    font-size: ${styleData.fontSize || '68px'} !important;\n`;
        css += `    font-weight: ${styleData.fontWeight || 'normal'} !important;\n`;
        
        // АНИМИРУЕМЫЕ СВОЙСТВА (СТРОГО БЕЗ !IMPORTANT)
        if (styleData.color) css += `    color: ${styleData.color};\n`;
        if (styleData.opacity !== undefined) css += `    opacity: ${styleData.opacity};\n`;
        if (styleData.letterSpacing) css += `    letter-spacing: ${styleData.letterSpacing};\n`;
        
        const stroke = styleData.stroke;
        if (stroke && stroke.width && stroke.width !== '0px') {
            const w = stroke.width;
            const c = stroke.color || '#000000';
            css += `    -webkit-text-stroke: ${w} ${c};\n`;
            css += `    text-shadow: -${w} -${w} 0 ${c}, ${w} -${w} 0 ${c}, -${w} ${w} 0 ${c}, ${w} ${w} 0 ${c};\n`;
        }

        const box = styleData.box;
        if (box && box.enabled) {
            if (box.backgroundColor) css += `    background-color: ${box.backgroundColor};\n`;
            if (box.padding) css += `    padding: ${box.padding};\n`;
            if (box.borderRadius) css += `    border-radius: ${box.borderRadius};\n`;
            css += `    -webkit-box-decoration-break: clone;\n`;
            css += `    box-decoration-break: clone;\n`;
        } else {
            css += `    background-color: transparent;\n`;
        }

        css += `    margin: 0.5em 0;\n`;
        css += `    line-height: 1.4;\n`;
        css += `}\n\n`;
    }

    return css;
}