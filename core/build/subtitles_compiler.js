/**
 * Файл: core/build/subtitles_compiler.js
 * Версия: 3.10.0 (Tree-Shaking textStyles + fonts by director.subtitlesConfig)
 * Описание: Умный компилятор стилей и шрифтов для субтитров из library.json.
 *           Очищен от хардкодных цветов и блокирующих !important для корректной работы анимаций.
 *           При переданном director компилирует только те textStyles и только те шрифты,
 *           которые реально используются в director.subtitlesConfig (defaultStyle, accentStyle,
 *           overrideBySectionType), чтобы чужие стили и @import'ы из общей библиотеки
 *           не засоряли reactors.css и линтер HyperFrames.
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

    // Умный поиск стилей текста
    const textStyles = library?.textStyles || library?.effectsPool?.textStyles || {};
    const usedStyles = collectUsedTextStyles(director);

    // Шрифты — тоже только нужные: @import на каждый шрифт библиотеки (15 штук)
    // замедляет рендер и тянет сеть даже там, где шрифт не используется.
    // Сравниваем ПО СЕМЕЙСТВУ, а не по ключу: у локальных шрифтов ключ
    // `RubikDistressed`, а в стиле — `font-family: 'Rubik Distressed'`.
    // По ключу @font-face выпадал, и HF ругался font_family_without_font_face.
    const normFamily = (s) => String(s || '').toLowerCase().replace(/['"]/g, '').replace(/\s+/g, '').trim();
    const usedFonts = new Set();
    if (usedStyles) {
        for (const [styleKey, styleData] of Object.entries(textStyles)) {
            if (!usedStyles.has(styleKey)) continue;
            if (styleData && typeof styleData === 'object' && styleData.font) {
                usedFonts.add(normFamily(styleData.font));
            } else if (typeof styleData === 'string') {
                // Легаси-стиль строкой: вытаскиваем font-family из CSS.
                const m = styleData.match(/font-family:\s*['"]?([^;'"]+)/i);
                if (m) usedFonts.add(normFamily(m[1]));
            }
        }
    }

    for (const [fontName, fontFaceRule] of Object.entries(fonts)) {
        const ruleStr = String(fontFaceRule || '');
        const isFontDeclaration = /^\s*@(font-face|import)\b/i.test(ruleStr);
        if (usedStyles) {
            if (isFontDeclaration) {
                const ruleFamily = ruleStr.match(/font-family:\s*['"]?([^;'")]+)/i)?.[1];
                const importFamily = ruleStr.match(/family=([A-Za-z0-9+%]+)/i)?.[1]?.replace(/\+/g, ' ');
                const candidates = [fontName, ruleFamily, importFamily].map(normFamily).filter(Boolean);
                if (!candidates.some(c => usedFonts.has(c))) continue;
            } else {
                // Вспомогательные CSS-правила (::before плашек, @keyframes и др.) не являются
                // объявлениями шрифтов: если правило привязано к .sub-style-<key>, включаем
                // только для используемых стилей; общие правила сохраняем всегда.
                const subStyleMatches = [...ruleStr.matchAll(/\.sub-style-([A-Za-z0-9_-]+)/g)].map(m => m[1]);
                if (subStyleMatches.length > 0 && !subStyleMatches.some(k => usedStyles.has(k))) continue;
            }
        }
        css += `${fontFaceRule}\n`;
    }
    const customCssPool = library?.customCss || pool.customCss || {};
    for (const [, customRule] of Object.entries(customCssPool)) {
        const ruleStr = String(customRule || '');
        if (usedStyles) {
            const subStyleMatches = [...ruleStr.matchAll(/\.sub-style-([A-Za-z0-9_-]+)/g)].map(m => m[1]);
            if (subStyleMatches.length > 0 && !subStyleMatches.some(k => usedStyles.has(k))) continue;
        }
        css += `${ruleStr}\n`;
    }
    if (!webFontsOn && Object.keys(pool.webFonts || {}).length > 0) {
        css += "/* webFonts отключены: effectsPool.webFontsEnabled = false (детерминизм) */\n";
    }
    css += "\n";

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