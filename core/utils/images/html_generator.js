/**
 * Файл: core/utils/images/html_generator.js
 * Версия: 4.3.1 (Pure Structural Templater + In-Root SVG Filters)
 * Описание: Шаблонизатор сцен. Поддерживает применение SVG-фильтров из library.json
 * на уровне пулов (фильтры монтируются внутри #root, чтобы не теряться при сборке в index.js).
 */

import fs from "fs";
import path from "path";
import { buildCombinedTransitionKeyframe } from "./transitions.js";
import { resolveCameraRig, computeLayerCamFactor } from "../../build/camera_rig.js";

const VIDEO_EXTENSIONS = [".mp4", ".webm", ".mov", ".m4v"];

const isVideoPath = (p) => VIDEO_EXTENSIONS.includes(path.extname(String(p)).toLowerCase());

// Атрибуты-крючки для точечной стилизации: клип, секция, зона, глубина, пул.
// Обёртка вокруг клипа была бы группой и сломала бы блендинг, поэтому связь
// между слоями выражается атрибутами, а не вложенностью.
function dataAttributes({ zone, clipId, sectionId, depth, pool } = {}) {
  const parts = [];
  if (zone) parts.push(`data-zone="${zone}"`);
  if (clipId) parts.push(`data-clip="${clipId}"`);
  if (sectionId) parts.push(`data-section="${sectionId}"`);
  if (depth !== undefined && depth !== null && Number(depth) !== 0) parts.push(`data-depth="${depth}"`);
  if (pool) parts.push(`data-pool="${pool}"`);
  return parts.length ? " " + parts.join(" ") : "";
}

// Сборка слоев параллакса (-N .. hero .. +N) для сюжетных сцен.
// Версия 4.5.0: работают видео-базы, пресет префикса (layerPresetBase), ручная глубина (layerDepth)
// и per-layer blend (layerBlend) — нужен, когда у видео потеряна альфа и чёрный фон надо «съесть» screen'ом.
export function buildLayersStack(fileObj, file, activePool, isVideo, rootDir, excludedPaths = [], layerRegistry = {}, director = null) {
  const layersToRender = [];
  const frontLayers = [];
  let currentZIndex = 1;
  const camRig = resolveCameraRig(director || {});
  const camFactorMap = activePool?.layerCamFactor || null;

  // Слои, которые обязаны лежать ВЫШЕ субтитров (камень, титр, рамка), поднимаются
  // отдельным хостом #host-visuals-front. Отбор по глубине: n <= frontDepthFrom.
  const frontDepthFrom = activePool?.frontDepthFrom !== undefined
    ? parseInt(activePool.frontDepthFrom, 10)
    : null;
  const isFrontDepth = (n) => frontDepthFrom !== null && !isNaN(frontDepthFrom) && n <= frontDepthFrom;

  const baseName = fileObj?.baseName || path.basename(file, path.extname(file));
  const prefix = `${activePool?.layerPresetBase || baseName}-prlx-b`;
  const depthMap = activePool?.layerDepth || {};
  const blendMap = activePool?.layerBlend || {};
  const filterMap = activePool?.layerFilter || {};
  const motionMap = activePool?.layerMotion || {};
  const motionSecMap = activePool?.layerMotionSeconds || {};
  const motionCycleMap = activePool?.layerMotionCycle || {};
  const opacityMap = activePool?.layerOpacity || {};
  const loopMap = activePool?.layerLoop || {};
  const persistentCfg = activePool?.layerPersistent || null;
  const transformOriginMap = activePool?.layerTransformOrigin || {};
  const layerStyleMap = activePool?.layerStyle || {};

  // Стиль на ВЕСЬ пул (например цветокор): `backdrop-filter` растеризатор не рисует,
  // а обычный `filter` на обёртке кадра работает — им и задаём цвет пула целиком.
  const poolStyle = activePool?.style ? String(activePool.style) : "";

  // Универсальная дверь: произвольный CSS по имени файла. Ставится в конец инлайн-стиля,
  // поэтому перебивает встроенные свойства слоя (transform-origin, animation-duration и т.д.).
  const styleFor = (relPath) => {
    const name = path.basename(relPath).toLowerCase();
    const hit = Object.keys(layerStyleMap).find((k) => k.toLowerCase() === name);
    return `${poolStyle}${hit ? String(layerStyleMap[hit]) : ""}`;
  };
  const poolPath = String(activePool?.path || "");
  const scenesPath = path.join(rootDir, poolPath);
  const prlxDir = activePool?.prlxPath
    ? path.join(rootDir, String(activePool.prlxPath))
    : path.join(scenesPath, "prlx");

  const blendFor = (relPath) => {
    const name = path.basename(relPath).toLowerCase();
    const hit = Object.keys(blendMap).find((k) => k.toLowerCase() === name);
    return hit ? String(blendMap[hit]) : "";
  };

  const parallaxEnabled = activePool?.parallax !== false;

  // Движение по умолчанию для всего пула: motion может быть строкой или массивом.
  const poolMotion = (() => {
    const m = activePool?.motion;
    if (Array.isArray(m)) return m.length ? String(m[0]) : "";
    return typeof m === "string" ? m : "";
  })();

  // Движение конкретного слоя: layerMotion главнее, затем движение пула.
  // Это то же правило, что в motion_for_file.js: файл → пул → none.
  const motionFor = (relPath) => {
    const name = path.basename(relPath).toLowerCase();
    const hit = Object.keys(motionMap).find((k) => k.toLowerCase() === name);
    if (hit) return String(motionMap[hit]);
    if (poolMotion) return poolMotion;
    return parallaxEnabled ? "" : "none";
  };

  // Точка вращения слоя: для «качания на месте» нужно вращать вокруг нижнего центра
  const originFor = (relPath) => {
    const name = path.basename(relPath).toLowerCase();
    const hit = Object.keys(transformOriginMap).find((k) => k.toLowerCase() === name);
    return hit ? String(transformOriginMap[hit]) : "";
  };

  // Целевая длина одного цикла движения. Движок сам подбирает число ЦЕЛЫХ циклов,
  // чтобы анимация закончилась точно на границе слота, а не обрывалась посередине.
  const motionCycleFor = (relPath) => {
    const name = path.basename(relPath).toLowerCase();
    const hit = Object.keys(motionCycleMap).find((k) => k.toLowerCase() === name);
    const val = hit ? parseFloat(motionCycleMap[hit]) : 0;
    return isFinite(val) && val > 0 ? val : 0;
  };

  const motionSecondsFor = (relPath) => {
    const name = path.basename(relPath).toLowerCase();
    const hit = Object.keys(motionSecMap).find((k) => k.toLowerCase() === name);
    const val = hit ? parseFloat(motionSecMap[hit]) : 0;
    return isFinite(val) && val > 0 ? val : 0;
  };

  const opacityFor = (relPath) => {
    const name = path.basename(relPath).toLowerCase();
    const hit = Object.keys(opacityMap).find((k) => k.toLowerCase() === name);
    if (!hit) return null;
    const val = parseFloat(opacityMap[hit]);
    return isFinite(val) ? val : null;
  };

  const loopFor = (relPath) => {
    const name = path.basename(relPath).toLowerCase();
    const hit = Object.keys(loopMap).find((k) => k.toLowerCase() === name);
    return hit ? Boolean(loopMap[hit]) : false;
  };

  // Сквозной параллакс-слой поверх секций (`layerPersistent`): массив имён или объект { "файл": true }.
  const persistentFor = (relPath) => {
    if (!persistentCfg) return false;
    const name = path.basename(relPath).toLowerCase();
    if (Array.isArray(persistentCfg)) {
      return persistentCfg.some((item) => String(item).toLowerCase() === name);
    }
    if (typeof persistentCfg === "object") {
      const hit = Object.keys(persistentCfg).find((k) => k.toLowerCase() === name);
      return hit ? Boolean(persistentCfg[hit]) : false;
    }
    return false;
  };

  // SVG-фильтр на конкретный слой: нужен для вырезки чёрного фона (black_key),
  // когда видео потеряло альфу при экспорте.
  const filterFor = (relPath) => {
    const name = path.basename(relPath).toLowerCase();
    const hit = Object.keys(filterMap).find((k) => k.toLowerCase() === name);
    return hit ? String(filterMap[hit]) : "";
  };

  const scanDirs = [];
  if (poolPath && fs.existsSync(scenesPath)) scanDirs.push(scenesPath);
  if (poolPath && fs.existsSync(prlxDir)) scanDirs.push(prlxDir);

  const excluded = (excludedPaths || [])
    .filter(Boolean)
    .map((p) => String(p).replace(/\\/g, "/").toLowerCase());
  // Сравниваем и полный путь, и имя файла: исключение не ломается при переносе слоёв между папками
  const excludedNames = new Set(excluded.map((p) => p.split("/").pop()));

  const bgLayers = [];
  const fgLayers = [];

  // Если файл с тем же именем есть и в scenesPath, и в prlxDir (например переопределённый слой
  // при общем prlxPath), локальный файл из scenesPath побеждает и дубль не добавляется.
  const seenNames = new Set();
  scanDirs.forEach((dir) => {
    fs.readdirSync(dir).forEach((f) => {
      if (!f.startsWith(prefix)) return;
      const lowerName = f.toLowerCase();
      if (seenNames.has(lowerName)) return;
      seenNames.add(lowerName);

      const relPath = path.relative(rootDir, path.join(dir, f)).replace(/\\/g, "/");
      if (excluded.includes(relPath.toLowerCase())) return;
      if (excludedNames.has(f.toLowerCase())) return;

      const forcedDepth = depthMap[f] !== undefined ? parseInt(depthMap[f], 10) : NaN;
      const n = !isNaN(forcedDepth)
        ? forcedDepth
        : parseInt(f.slice(prefix.length, f.lastIndexOf(".")), 10);
      if (isNaN(n) || n === 0) return;

      // Глубина уже закодирована в имени файла (−N — перед кадром, 0 — герой, +N — глубже).
      // Отдаём её наружу готовым CSS-классом, чтобы реакторы цеплялись за глубину,
      // а не за придуманную роль слоя.
      const depthClass = `layer-depth-${n < 0 ? `n${Math.abs(n)}` : `p${n}`}`;

      const entry = { id: `b${n}`, path: relPath, n, depthClass, blend: blendFor(relPath), filter: filterFor(relPath), motion: motionFor(relPath), motionCycle: motionCycleFor(relPath), motionSeconds: motionSecondsFor(relPath), opacity: opacityFor(relPath), loop: loopFor(relPath), persistent: persistentFor(relPath), transformOrigin: originFor(relPath), styleCss: styleFor(relPath), camFactor: computeLayerCamFactor({ fileName: f, n, poolCamFactorMap: camFactorMap, rig: camRig }) };
      if (isFrontDepth(n)) frontLayers.push(entry);
      else if (n > 0) bgLayers.push(entry);
      else fgLayers.push(entry);
    });
  });

  bgLayers.sort((a, b) => b.n - a.n);
  bgLayers.forEach((layer) =>
    layersToRender.push({
      id: layer.id,
      path: layer.path,
      zIndex: currentZIndex++,
      blend: layer.blend,
      filter: layer.filter,
      motion: layer.motion,
      motionCycle: layer.motionCycle,
      motionSeconds: layer.motionSeconds,
      opacity: layer.opacity,
      loop: layer.loop,
      persistent: layer.persistent,
      transformOrigin: layer.transformOrigin,
      styleCss: layer.styleCss,
      depthClass: layer.depthClass,
      camFactor: layer.camFactor,
    }),
  );

  currentZIndex += 10;
  layersToRender.push({ id: "fg", path: file, zIndex: currentZIndex++, depthClass: "layer-depth-p0", blend: blendFor(file), filter: filterFor(file), motion: motionFor(file), motionCycle: motionCycleFor(file), motionSeconds: motionSecondsFor(file), opacity: opacityFor(file), loop: loopFor(file), persistent: false, transformOrigin: originFor(file), styleCss: styleFor(file), camFactor: computeLayerCamFactor({ fileName: path.basename(file), n: 0, poolCamFactorMap: camFactorMap, rig: camRig }) });

  currentZIndex += 10;
  fgLayers.sort((a, b) => b.n - a.n);
  fgLayers.forEach((layer) =>
    layersToRender.push({
      id: layer.id,
      path: layer.path,
      zIndex: currentZIndex++,
      blend: layer.blend,
      filter: layer.filter,
      motion: layer.motion,
      motionCycle: layer.motionCycle,
      motionSeconds: layer.motionSeconds,
      opacity: layer.opacity,
      loop: layer.loop,
      persistent: layer.persistent,
      transformOrigin: layer.transformOrigin,
      styleCss: layer.styleCss,
      depthClass: layer.depthClass,
      camFactor: layer.camFactor,
    }),
  );

  // Фронт-слои отдаём наружу: они живут в общем документе и рисуются синхронно
  // с окном показа этого клипа. Номер каждого берётся из реестра слоёв:
  // камень — layers.stone.layerIndex, рамка — layers.frame.layerIndex,
  // каждый следующий слой глубже — плюс шаг из layers.frontStep (по умолчанию 20).
  frontLayers.sort((a, b) => b.n - a.n);
  const registry = layerRegistry || {};
  const stoneZ = Number(registry.stone?.layerIndex);
  const frameZ = Number(registry.frame?.layerIndex);
  const stepZ = Number(registry.frontStep?.layerIndex) || 20;
  const baseFrontZ = Number.isFinite(stoneZ) ? stoneZ : 10050;
  const front = frontLayers.map((layer, i) => ({
    path: layer.path,
    n: layer.n,
    // Первый слой — камень (по реестру), второй — рамка (по реестру), дальше шаг.
    z: (i === 1 && Number.isFinite(frameZ)) ? frameZ : baseFrontZ + i * stepZ,
    blend: layer.blend,
    depthClass: layer.depthClass,
  }));

  return { layers: layersToRender, front };
}

// Генерация HTML для сюжетного слоя
export function generateGroupHTML(params) {
  const { clip, layersToRender, OVERLAP, svgFilter, totalDuration } = params;

  // Если на стыке задан реальный переход (T3: crossfade / wipe / blur / blend / zoom_fade),
  // перекрытие окон уже точно рассчитано в applyClipTransitions() по формулам transitions.md,
  // а анимация входа навешивается прямо на .clip-слои (работает в любую секунду клипа).
  const hasRealTransition = Boolean(clip.transitionInMeta);

  // Появление включаем, когда задано animIn (кроме hard_cut/none).
  // Уход (animOut) работает и сам по себе: кадр может войти жёстко, а уйти плавно —
  // иначе на стыке появляется тёмное пятно от лишнего входа.
  const hasFadeIn =
    !hasRealTransition &&
    Boolean(clip.animIn) && clip.animIn !== "hard_cut" && clip.animIn !== "none";
  const hasFadeOut = !hasRealTransition && Boolean(clip.animOut);
  const requiresFade = hasFadeIn || hasFadeOut;
  // Длительность наложения: своя у кадра (overlap в directorOverrides), иначе общая.
  // Так crossfade можно сделать длиннее стандартных 0.25 с — например 0.8 с.
  const requestedOverlap = Number(clip.overlap) > 0 ? Number(clip.overlap) : OVERLAP;
  const actualOverlap = hasFadeIn
    ? Math.max(0, Math.min(requestedOverlap, clip.start || 0))
    : 0;

  let renderStart = (clip.isFirst || hasRealTransition)
    ? clip.start
    : Math.max(0, clip.start - actualOverlap);
  let renderDur = (clip.isFirst || hasRealTransition) ? clip.duration : clip.duration + actualOverlap;

  const durStr = renderDur.toFixed(3);
  const startStr = renderStart.toFixed(3);

  // Единый комбинированный @keyframes (вход + опциональный dual-alpha выход) исключает
  // конфликт двух параллельных анимаций одного CSS-свойства (opacity / clip-path).
  const transitionKf = buildCombinedTransitionKeyframe(clip, renderDur);
  if (transitionKf && Array.isArray(params.extraKeyframes)) {
    params.extraKeyframes.push(transitionKf.css);
  }
  const zBoost = Number(clip.zBoost) || 0;
  const useGroupWrapper = Boolean(transitionKf?.useGroupWrapper);

  const activeSvgFilter = svgFilter || clip.svgFilter || "";
  // Инлайн-анимация перебивает правило класса. Если у кадра есть акцентная тряска,
  // её анимацию нужно перечислить ЗДЕСЬ же, иначе .fx-accent-shake не сыграет.
  const accentAnim = clip.accentShakeClass
    ? `masterAccentShake ${Number(totalDuration || clip.totalDuration || 0).toFixed(3)}s linear forwards`
    : "";
  const fadeAnim = (clip.isFirst || !hasFadeIn || actualOverlap <= 0)
    ? ""
    : `wrapper_fade_in ${actualOverlap}s ease-out forwards`;
  const animList = [fadeAnim, accentAnim].filter(Boolean).join(", ");
  const fadeCss = animList ? `animation: ${animList};` : "";
  const filterCss = activeSvgFilter ? `filter: url(#${activeSvgFilter});` : "";
  const wrapperStyle = `${fadeCss} ${filterCss}`.trim();

  // Для многослойного параллакс-перехода (useGroupWrapper) создаём выделенный внутренний
  // timed-контейнер #tr-group-<id> с class="clip" и data-start/data-duration:
  // 1) вся параллакс-сцена целиком наплывает как единая плотная группа (слои не просвечивают друг сквозь друга);
  // 2) глобальная анимация masterAccentShake остаётся на внешнем #wrap- и не сдвигается по data-start!
  const groupZCss = (useGroupWrapper && Number(clip.groupZ) > 0) ? `z-index: ${clip.groupZ};` : "";
  const groupInitCss = (useGroupWrapper && transitionKf?.initialStyle) ? transitionKf.initialStyle : "";
  const groupAnimCss = useGroupWrapper ? `animation: ${transitionKf.name} ${durStr}s linear forwards;` : "";
  const groupOpen = useGroupWrapper
    ? `<div id="tr-group-${clip.id}" class="anim-wrapper clip" data-start="${startStr}" data-duration="${durStr}" style="position:absolute; inset:0; ${groupZCss} ${groupInitCss} ${groupAnimCss}">\n`
    : "";
  const groupClose = useGroupWrapper ? `</div>` : "";

  // Две тряски не могут жить на одном элементе: обе управляют transform.
  // Поэтому внешняя обёртка держит акцентную тряску (анимация), вложенная — барабанную
  // (реактор ставит transform). Так они не перебивают друг друга.
  let groupHTML = `\n<div id="wrap-${clip.id}" class="anim-wrapper ${clip.accentShakeClass || ''}" style="${wrapperStyle}">\n<div class="anim-wrapper ${clip.shakeClass || ''}" style="position:absolute; inset:0;">\n${groupOpen}`;

  layersToRender.forEach((layer) => {
    let depthClass = "layer-hero";
    let layerN = 0;

    if (layer.id !== "fg") {
      layerN = parseInt(layer.id.replace("b", ""), 10);
      if (!isNaN(layerN)) depthClass = layerN > 0 ? "layer-bg" : "layer-fg";
    }

    // Движение слоя: явное значение из layerMotion главнее и клипа, и параллакса
    // (layerMotion: "none" = слой не двигается вообще).
    let finalMove = layer.motion ? layer.motion : clip.motion;
    if (layer.id !== "fg" && !layer.motion) {
      const parallaxMoves = ["parallax_soft_1", "parallax_soft_2", "parallax_soft_3"];
      const depth = !isNaN(layerN) ? layerN : 1;
      // bg1 -> 0, bg2 -> 1, bg3 -> 2 ; fg-1 -> 2, fg-2 -> 0, fg-3 -> 1
      const idx = depth > 0 ? (depth - 1) % parallaxMoves.length
                            : (Math.abs(depth) + 1) % parallaxMoves.length;
      finalMove = parallaxMoves[idx];
    }

    // Длительность движения. motionCycle — целевая длина цикла: подбираем ближайшее
    // к ней число ЦЕЛЫХ циклов по фактической длине слота, поэтому последний цикл
    // заканчивается ровно на стыке и ничего не обрывается посередине.
    // motionSeconds (если задан) — жёсткая фиксированная длительность всей анимации.
    let moveDurStr = `${durStr}s`;
    let moveIterStr = "";
    if (layer.motionCycle > 0) {
      const rawCycles = clip.duration / layer.motionCycle;
      const low = Math.max(1, Math.floor(rawCycles));
      const high = Math.max(1, Math.ceil(rawCycles));
      const lowErr = Math.abs(clip.duration / low - layer.motionCycle);
      const highErr = Math.abs(clip.duration / high - layer.motionCycle);
      const cycles = lowErr <= highErr ? low : high;
      moveDurStr = `${(clip.duration / cycles).toFixed(3)}s`;
      moveIterStr = ` ${cycles}`;
    } else if (layer.motionSeconds > 0) {
      moveDurStr = `${layer.motionSeconds}s`;
    }
    let animParts = [];
    if (finalMove && finalMove !== "none") {
      animParts.push(`${finalMove} ${moveDurStr} linear${moveIterStr} forwards`);
    }

    let opacityCss = `opacity: var(--base-opacity);`;
    if (transitionKf && !useGroupWrapper) {
      animParts.push(`${transitionKf.name} ${durStr}s linear forwards`);
      if (transitionKf.initialStyle) opacityCss = transitionKf.initialStyle;
    } else if (!transitionKf && requiresFade && (clip.animIn || clip.animOut)) {
      if (clip.animIn)
        animParts.push(`${clip.animIn} ${durStr}s linear forwards`);
      if (clip.animOut)
        animParts.push(`${clip.animOut} ${durStr}s linear forwards`);
      // Стартовую прозрачность обнуляем только при плавном входе: без него
      // кадр должен быть виден сразу, иначе он не появится вовсе.
      if (hasFadeIn && !clip.isFirst) opacityCss = "opacity: 0;";
    }

    const animCss = animParts.length ? `animation: ${animParts.join(", ")};` : "";
    const effectiveLayerZ = layer.zIndex + zBoost;
    const zIndexBase = clip.z * 1000;
    const finalZ = zIndexBase + effectiveLayerZ;
    const layerBlend = layer.blend || clip.blend;
    // !important обязателен: анимации появления (soft_fade и др.) сами задают filter
    // (blur), а CSS-анимация перебивает инлайновый стиль — без !important ключ затирается.
    const layerFilterCss = layer.filter ? `filter: url(#${layer.filter}) !important;` : "";

    // Крючки для стилизации: весь клип, его секция, зона слоя и глубина
    const clipId = path.basename(clip.path, path.extname(clip.path));
    const depthMatch = path.basename(layer.path).match(/prlx-b(-?\d+)/i);
    const layerDepth = depthMatch ? parseInt(depthMatch[1], 10) : 0;
    const layerAttrs = dataAttributes({
      zone: layer.id === "fg" ? "scene" : "parallax",
      clipId,
      sectionId: clip.sectionId,
      depth: layerDepth,
      pool: clip.poolName
    });

    const layerBaseOpacity = layer.opacity !== null && layer.opacity !== undefined ? layer.opacity : clip.opacity;
    const layerLoopAttr = layer.loop ? " loop" : "";
    const camClass = (layer.camFactor !== null && layer.camFactor !== undefined) ? " cam-layer" : "";
    const camFactorCss = (layer.camFactor !== null && layer.camFactor !== undefined) ? `--cam-factor: ${layer.camFactor}; ` : "";

    if (isVideoPath(layer.path)) {
      const mediaOffsetSec = Number(clip.mediaStartOffsetSeconds) || 0;
      const mediaPosAttr = mediaOffsetSec > 0
        ? `data-media-start="${mediaOffsetSec.toFixed(3)}"`
        : `data-hf-media-start-basis="global"`;
      groupHTML += `    <video id="vid-${clip.id}-${layer.id}" src="../${layer.path}" class="video-layer clip ${depthClass}${camClass}"${layerAttrs} data-start="${startStr}" ${mediaPosAttr} data-duration="${durStr}" data-track-index="${finalZ}" style="z-index: ${effectiveLayerZ}; mix-blend-mode: ${layerBlend}; ${layerFilterCss} ${camFactorCss}--base-opacity: ${layerBaseOpacity}; ${opacityCss} ${animCss} ${layer.styleCss || ""}" autoplay muted${layerLoopAttr} playsinline></video>\n`;
    } else {
      groupHTML += `    <div id="img-${clip.id}-${layer.id}" class="image-layer clip ${depthClass}${camClass}"${layerAttrs} data-start="${startStr}" data-duration="${durStr}" data-track-index="${finalZ}" style="z-index: ${effectiveLayerZ}; background-image: url('../${layer.path}'); mix-blend-mode: ${layerBlend}; ${layerFilterCss} ${camFactorCss}${layer.transformOrigin ? `transform-origin: ${layer.transformOrigin}; ` : ""}--base-opacity: ${layerBaseOpacity}; ${opacityCss} ${animCss} ${layer.styleCss || ""}"></div>\n`;
    }
  });

  groupHTML += `${groupClose}</div></div>`;
  return groupHTML;
}

/**
 * Генерация HTML для сквозного параллакс-слоя (`layerPersistent`), объединённого
 * поверх смежных секций и пулов в единое непрерывное окно [start .. start + duration].
 * Живёт в том же `_chunk_images.json` на своём родном `z-index` (строго между соседними слоями сцены).
 */
export function generatePersistentParallaxHTML(seg) {
  const { layer, start, duration, zBase, poolName, sectionId, clipId, opacity, blend, index, shakeClass, accentShakeClass } = seg;
  const startStr = Number(start).toFixed(3);
  const durStr = Number(duration).toFixed(3);

  const layerN = parseInt(String(layer.id || '').replace('b', ''), 10);
  const depthClass = !isNaN(layerN) ? (layerN > 0 ? 'layer-bg' : 'layer-fg') : 'layer-bg';

  let finalMove = layer.motion || 'none';
  if (!layer.motion) {
    const parallaxMoves = ['parallax_soft_1', 'parallax_soft_2', 'parallax_soft_3'];
    const depth = !isNaN(layerN) ? layerN : 1;
    const idx = depth > 0 ? (depth - 1) % parallaxMoves.length : (Math.abs(depth) + 1) % parallaxMoves.length;
    finalMove = parallaxMoves[idx];
  }

  let moveDurStr = `${durStr}s`;
  let moveIterStr = '';
  if (layer.motionCycle > 0) {
    const rawCycles = duration / layer.motionCycle;
    const low = Math.max(1, Math.floor(rawCycles));
    const high = Math.max(1, Math.ceil(rawCycles));
    const lowErr = Math.abs(duration / low - layer.motionCycle);
    const highErr = Math.abs(duration / high - layer.motionCycle);
    const cycles = lowErr <= highErr ? low : high;
    moveDurStr = `${(duration / cycles).toFixed(3)}s`;
    moveIterStr = ` ${cycles}`;
  } else if (layer.motionSeconds > 0) {
    moveDurStr = `${layer.motionSeconds}s`;
  }

  const animCss = finalMove && finalMove !== 'none'
    ? `animation: ${finalMove} ${moveDurStr} linear${moveIterStr} forwards;`
    : '';

  const finalZ = (zBase || 20000) + layer.zIndex;
  const layerBlend = layer.blend || blend || 'normal';
  const layerFilterCss = layer.filter ? `filter: url(#${layer.filter}) !important;` : '';
  const layerBaseOpacity = layer.opacity !== null && layer.opacity !== undefined ? layer.opacity : (opacity ?? 1);
  const layerLoopAttr = layer.loop ? ' loop' : '';

  const depthMatch = path.basename(layer.path).match(/prlx-b(-?\d+)/i);
  const layerDepth = depthMatch ? parseInt(depthMatch[1], 10) : 0;
  const layerAttrs = dataAttributes({
    zone: 'parallax',
    clipId: clipId || 'persist',
    sectionId: sectionId || '',
    depth: layerDepth,
    pool: poolName || ''
  });

  const elId = `prlx-persist-${index}-${layer.id}`;
  const camClass = (layer.camFactor !== null && layer.camFactor !== undefined) ? ' cam-layer' : '';
  const camFactorCss = (layer.camFactor !== null && layer.camFactor !== undefined) ? `--cam-factor: ${layer.camFactor}; ` : '';
  const mediaHtml = isVideoPath(layer.path)
    ? `<video id="${elId}" src="../${layer.path}" class="video-layer clip ${depthClass}${camClass}"${layerAttrs} data-start="${startStr}" data-hf-media-start-basis="global" data-duration="${durStr}" data-track-index="${finalZ}" style="z-index: ${layer.zIndex}; mix-blend-mode: ${layerBlend}; ${layerFilterCss} ${camFactorCss}--base-opacity: ${layerBaseOpacity}; opacity: var(--base-opacity); ${animCss} ${layer.styleCss || ''}" autoplay muted${layerLoopAttr} playsinline></video>`
    : `<div id="${elId}" class="image-layer clip ${depthClass}${camClass}"${layerAttrs} data-start="${startStr}" data-duration="${durStr}" data-track-index="${finalZ}" style="z-index: ${layer.zIndex}; background-image: url('../${layer.path}'); mix-blend-mode: ${layerBlend}; ${layerFilterCss} ${camFactorCss}${layer.transformOrigin ? `transform-origin: ${layer.transformOrigin}; ` : ''}--base-opacity: ${layerBaseOpacity}; opacity: var(--base-opacity); ${animCss} ${layer.styleCss || ''}"></div>`;

  if (accentShakeClass || shakeClass) {
    return `\n<div id="wrap-${elId}" class="anim-wrapper ${accentShakeClass || ''}">\n<div class="anim-wrapper ${shakeClass || ''}" style="position:absolute; inset:0;">\n    ${mediaHtml}\n</div></div>`;
  }
  return `\n${mediaHtml}`;
}

// Генерация HTML для визуальных эффектов (VFX, Глитчи, Атмосфера)
export function generateVisualGroupHTML(clip, extraKeyframes = null) {
  const durStr = clip.duration.toFixed(3);
  const startStr = clip.start.toFixed(3);

  // Реальный переход/плавный вход-выход на .clip-элементе (работает в ЛЮБУЮ секунду клипа,
  // в отличие от старого startsAtZero на обёртке!).
  const vfxTransitionKf = buildCombinedTransitionKeyframe(clip, clip.duration);
  if (vfxTransitionKf && Array.isArray(extraKeyframes)) {
    extraKeyframes.push(vfxTransitionKf.css);
  }

  // ---------------------------------------------------------
  // АРХИТЕКТУРА PERSISTENT: Отрезки фонов, привязанные к таймлайну
  // ---------------------------------------------------------
  if (clip.isPersistent) {
    // Персистентный пул режется на отрезок на каждую секцию, поэтому id обязан быть
    // уникальным для отрезка. Для реакторов, которым нужны все отрезки сразу,
    // есть общий класс pool-<имя>: класс — это «все элементы пула», id — один элемент.
    const wrapperId = `host-vfx-${clip.poolName}-${String(clip.start).replace('.', '_')}`;
    const poolClass = `pool-${clip.poolName}`;
    const mediaId = `vid-vfx-${clip.id}`;

    let motionName = "none";
    if (Array.isArray(clip.motion)) {
      motionName = clip.motion.length > 0 ? clip.motion[0] : "none";
    } else if (typeof clip.motion === "string") {
      motionName = clip.motion;
    }

    const motionCss =
      motionName && motionName !== "none"
        ? `animation: ${motionName} ${durStr}s linear forwards;`
        : "";

    let mediaTag = "";
    // Стиль пула (яркость/контраст частиц) живёт на самом медиа-элементе:
    // обёртка держит бленд, поэтому фильтр на ней смешался бы с ним.
    const persistentStyleCss = clip.style ? String(clip.style) : "";

    // Петлевое затухание: все циклы вписаны в ОДИН кейфрейм длиной с окно клипа.
    // Нельзя повторять анимацию (`… 10 forwards`): её отсчёт идёт от нуля документа,
    // и у клипа, начинающегося на 23-й секунде, повторы заканчиваются раньше него.
    let loopKeyframes = "";
    let loopFadeCss = "";
    if (clip.loop === true && clip.loopSeconds > 0 && clip.fadeSeconds > 0) {
        const dur = Math.max(0.1, Number(durStr));
        const cycles = Math.max(1, Math.round(dur / clip.loopSeconds));
        const keyName = `vfx_loopfade_${String(clip.id || "x").replace(/[^a-zA-Z0-9_]/g, "_")}`;
        const stops = ["0% { opacity: 1; }"];
        for (let i = 0; i < cycles; i++) {
            const cycleEnd = Math.min(dur, (i + 1) * clip.loopSeconds);
            const holdAt = Math.max((i * clip.loopSeconds), cycleEnd - clip.fadeSeconds);
            stops.push(`${(holdAt / dur * 100).toFixed(2)}% { opacity: 1; }`);
            stops.push(`${(cycleEnd / dur * 100).toFixed(2)}% { opacity: 0; }`);
            if (cycleEnd >= dur) break;
            stops.push(`${(cycleEnd / dur * 100).toFixed(2)}% { opacity: 1; }`);
        }
        loopKeyframes = `<style>@keyframes ${keyName} { ${stops.join(' ')} }</style>`;
        loopFadeCss = `animation: ${keyName} ${dur.toFixed(3)}s linear 0s 1 forwards;`;
    }
    let mediaStartAttr = '';
    // HyperFrames читает `data-media-start` в СЕКУНДАХ: с какого места файла начинать.
    if (clip.mediaStartOffsetSeconds !== null && clip.mediaStartOffsetSeconds !== undefined) {
      mediaStartAttr = `data-media-start="${Number(clip.mediaStartOffsetSeconds).toFixed(3)}"`;
    } else if (clip.mediaStartOffsetRatio !== null && clip.mediaStartOffsetRatio !== undefined) {
      mediaStartAttr = `data-media-start-ratio="${clip.mediaStartOffsetRatio}"`;
    }

    const persistentAnimParts = [];
    if (motionName && motionName !== "none") {
      persistentAnimParts.push(`${motionName} ${durStr}s linear forwards`);
    }
    if (loopFadeCss) {
      persistentAnimParts.push(loopFadeCss.replace(/^animation:\s*/i, '').replace(/;\s*$/, ''));
    }
    if (vfxTransitionKf) {
      persistentAnimParts.push(`${vfxTransitionKf.name} ${durStr}s linear forwards`);
    }
    const mediaAnimCss = persistentAnimParts.length
      ? `animation: ${persistentAnimParts.join(", ")};`
      : "";
    const mediaInitOpacityCss = vfxTransitionKf?.initialStyle
      ? vfxTransitionKf.initialStyle
      : "opacity: 1;";

    if (isVideoPath(clip.path)) {
      // Цикл только если явно разрешён в конфиге (loop: true у пула/оверлея).
      // Для слоёв сцены цикл запрещён всегда — кадр не должен повторяться.
      const loopAttr = clip.loop === true || clip.poolLoop === true ? " loop" : "";
      // Базу времени задаём глобальную только когда нет своего сдвига по файлу.
      // При data-media-start глобальная база складывает абсолютное время клипа со сдвигом,
      // и видео уезжает за свой конец (на экране остаётся тёмный последний кадр).
      const basisAttr = clip.mediaStartOffsetSeconds ? '' : ' data-hf-media-start-basis="global"';
      mediaTag = `<video id="${mediaId}" src="../${clip.path}" class="persistent-asset video-asset-layer clip"${dataAttributes({ zone: "vfx", pool: clip.poolName })} ${mediaStartAttr} data-start="${startStr}"${basisAttr} data-duration="${durStr}" data-track-index="${clip.z}" style="--base-opacity: 1; ${mediaInitOpacityCss} ${persistentStyleCss} ${mediaAnimCss}" autoplay muted${loopAttr} playsinline></video>`;
    } else {
      mediaTag = `<div id="${mediaId}" class="persistent-asset visual-layer clip"${dataAttributes({ zone: "vfx", pool: clip.poolName })} data-start="${startStr}" data-duration="${durStr}" style="background-image: url('../${clip.path}'); --base-opacity: 1; ${mediaInitOpacityCss} ${persistentStyleCss} ${mediaAnimCss}"></div>`;
    }

    // Если уже применён новый точный переход vfxTransitionKf прямо на .clip-элементе,
    // старый фолбэк startsAtZero на обёртке не нужен.
    const FADE_SEC = Number(clip.fadeSeconds) > 0 ? Number(clip.fadeSeconds) : 1.8;
    const clipDur = Math.max(0.1, Number(durStr));
    const fadePct = Math.min(45, (FADE_SEC / clipDur) * 100);
    const keyName = `vfx_fade_${String(clip.id || "x").replace(/[^a-zA-Z0-9_]/g, "_")}`;
    const startsAtZero = Number(startStr) < 0.01;
    const needFade = !vfxTransitionKf && startsAtZero && ((clip.animIn && clip.animIn !== "hard_cut") || clip.animOut);
    const keyframesCss = needFade
      ? `<style>@keyframes ${keyName} { 0% { opacity: ${clip.animIn && clip.animIn !== "hard_cut" ? 0 : "var(--base-opacity, 1)"}; } ${fadePct.toFixed(2)}% { opacity: var(--base-opacity, 1); } ${(100 - fadePct).toFixed(2)}% { opacity: var(--base-opacity, 1); } 100% { opacity: ${clip.animOut ? 0 : "var(--base-opacity, 1)"}; } }</style>`
      : "";
    const persistentAnimCss = needFade ? `animation: ${keyName} ${durStr}s linear forwards;` : "";

    return `\n${keyframesCss}${loopKeyframes}\n<div id="${wrapperId}" class="anim-wrapper ${poolClass} ${clip.extraClass || ""}" style="z-index: ${clip.z}; mix-blend-mode: ${clip.blend}; opacity: ${clip.opacity}; --base-opacity: ${clip.opacity}; ${persistentAnimCss}">\n    ${mediaTag}\n</div>`;
  }

  // ---------------------------------------------------------
  // СТАНДАРТНАЯ ОБРАБОТКА (Дискретные слои, глитчи, нарезка)
  // ---------------------------------------------------------
  const wrapperId = `wrap-vfx-${clip.id}`;
  const mediaId = `vid-vfx-${clip.id}`;
  const isStrobe = clip.id.includes("strobe");

  let motionName = "none";
  if (Array.isArray(clip.motion)) {
    motionName = clip.motion.length > 0 ? clip.motion[0] : "none";
  } else if (typeof clip.motion === "string") {
    motionName = clip.motion;
  }

  let animParts = [];
  if (motionName && motionName !== "none") {
    animParts.push(`${motionName} ${durStr}s linear forwards`);
  }

  if (!isStrobe) {
    if (vfxTransitionKf) {
      animParts.push(`${vfxTransitionKf.name} ${durStr}s linear forwards`);
    } else {
      if (clip.animIn && clip.animIn !== "hard_cut" && clip.animIn !== "none")
        animParts.push(`${clip.animIn} ${durStr}s linear forwards`);
      if (clip.animOut && clip.animOut !== "none")
        animParts.push(`${clip.animOut} ${durStr}s linear forwards`);
    }
  }

  // engine_kill_switch больше не нужен: HyperFrames сам скрывает клип по
  // data-start/data-duration (так уже работают слои сцены, у которых его нет).
  const animCss = animParts.length ? `animation: ${animParts.join(", ")};` : "";

  let mediaTag = "";

  // Legacy-пара data-in/data-out больше не генерируется: видимость задают
  // канонические data-start + data-duration (см. AGENTS.md, «Тайминги и порядок слоёв»).
  let mediaStartAttr = '';
  if (
    clip.mediaStartOffsetRatio !== null &&
    clip.mediaStartOffsetRatio !== undefined
  ) {
    mediaStartAttr = `data-media-start-ratio="${clip.mediaStartOffsetRatio}"`;
  }

  const initialOpacity = isStrobe ? 1 : 0;

  // Для слоёв из папки prlx имя базы берём до суффикса -prlx-bN:
  // иначе камень и рамка не попали бы под тот же data-clip, что и сам кадр.
  // У глобальных оверлеев (титр bar-11-prlx-b-1.png) суффикс НЕ отрезаем: иначе титр
  // попал бы под data-clip="bar-11" и случайно стилизовался бы вместе с кадром.
  const rawClipId = path.basename(clip.path, path.extname(clip.path));
  const overlayClipId = clip.zone === "front" ? rawClipId.replace(/-prlx-b-?\d+$/i, "") : rawClipId;

  const activeSvgFilterDisc = clip.svgFilter || "";
  const discFilterCss = activeSvgFilterDisc ? `filter: url(#${activeSvgFilterDisc});` : "";

  // ПАРАЛЛАКС НА ГЛОБАЛЬНОМ ЭФФЕКТЕ.
  // Атмосферные кадры строятся здесь, а не сюжетной веткой, поэтому prlx-слои
  // раньше в них не попадали вовсе: рядом с базой нечего было класть. Логика та же,
  // что у кадров сцены: имя <база>-prlx-b<N>, глубина из layerDepth (иначе из имени),
  // бленд из layerBlend, произвольный CSS из layerStyle, движение из layerMotion
  // либо parallax_soft_N по глубине.
  let parallaxTags = "";
  const pp = clip.poolParallax;
  if (pp && pp.dirAbs) {
    const prlxDir = path.join(pp.dirAbs, "prlx");
    const baseName = path.basename(clip.path, path.extname(clip.path));
    const prefix = `${pp.layerPresetBase || baseName}-prlx-b`;
    if (fs.existsSync(prlxDir)) {
      const pickByFile = (map, fileName) => {
        const key = Object.keys(map).find((k) => k.toLowerCase() === fileName.toLowerCase());
        return key ? String(map[key]) : "";
      };
      const moves = ["parallax_soft_1", "parallax_soft_2", "parallax_soft_3"];
      fs.readdirSync(prlxDir).forEach((f) => {
        if (!f.startsWith(prefix)) return;
        const forced = pp.layerDepth && pp.layerDepth[f] !== undefined
          ? parseInt(pp.layerDepth[f], 10)
          : NaN;
        const n = !isNaN(forced) ? forced : parseInt(f.slice(prefix.length, f.lastIndexOf(".")), 10);
        if (isNaN(n) || n === 0) return;

        const relPath = `${pp.relDir}/prlx/${f}`;
        const blend = pickByFile(pp.layerBlend || {}, f) || "screen";
        const styleCss = pickByFile(pp.layerStyle || {}, f);
        const ownMove = pickByFile(pp.layerMotion || {}, f);
        const idx = n > 0 ? (n - 1) % moves.length : (Math.abs(n) + 1) % moves.length;
        const move = ownMove || moves[idx];

        // Передний слой (n < 0) лежит выше базы, задний — ниже. Сдвиг на 2 внутри той же зоны.
        const layerZ = clip.z + (n < 0 ? 2 : -2);
        const layerAnim = [];
        if (move && move !== "none") layerAnim.push(`${move} ${durStr}s linear forwards`);
        if (clip.animIn && clip.animIn !== "hard_cut" && clip.animIn !== "none") layerAnim.push(`${clip.animIn} ${durStr}s linear forwards`);
        if (clip.animOut && clip.animOut !== "none") layerAnim.push(`${clip.animOut} ${durStr}s linear forwards`);
        const layerAnimCss = layerAnim.length ? `animation: ${layerAnim.join(", ")}; ` : "";

        parallaxTags += `<div id="${mediaId}-b${n}" class="visual-layer clip ${n < 0 ? "layer-fg" : "layer-bg"}" data-zone="${clip.zone || "overlay"}" data-clip="${baseName}" data-depth="${n}" data-start="${startStr}" data-duration="${durStr}" data-track-index="${layerZ}" style="z-index: ${layerZ}; background-image: url('../${relPath}'); mix-blend-mode: ${blend}; opacity: var(--base-opacity, 1); ${layerAnimCss}${styleCss}"></div>`;
      });
    }
  }

  // Блендинг дискретных VFX (см. dom_and_reactors.md §1.1.2 «Группа ломает бленд»):
  // обёртка с z-index и opacity < 1 создаёт stacking context, изолируя mix-blend-mode
  // дочернего элемента. Поэтому без параллакса бленд по умолчанию вешается на обёртку
  // (как в persistent-ветке), а при наличии параллакса — на детей. Управляется из
  // конфига полем blendScope: "wrapper" | "media".
  const hasParallax = parallaxTags.length > 0;
  const blendScope = clip.blendScope || (hasParallax ? "media" : "wrapper");
  const wrapperBlendCss = (blendScope === "wrapper" && clip.blend) ? `mix-blend-mode: ${clip.blend}; ` : "";
  const mediaBlendCss = (blendScope === "media" && clip.blend) ? `mix-blend-mode: ${clip.blend}; ` : "";

  const discInitCss = vfxTransitionKf?.initialStyle
    ? `--base-opacity: 1; ${vfxTransitionKf.initialStyle}`
    : `--base-opacity: 1; opacity: ${initialOpacity};`;

  if (isVideoPath(clip.path)) {
    // Цикл — только по конфигу: пул атмосферы обычно зациклен, оверлей-переход нет
    const loopAttr = clip.loop === true || clip.poolLoop === true ? " loop" : "";
    mediaTag = `<video id="${mediaId}" src="../${clip.path}" class="video-asset-layer clip"${dataAttributes({ zone: clip.zone || "overlay", clipId: overlayClipId, sectionId: clip.sectionId })} ${mediaStartAttr} data-start="${startStr}" data-hf-media-start-basis="global" data-duration="${durStr}" data-track-index="${clip.z}" style="z-index: ${clip.z}; ${discFilterCss} ${mediaBlendCss}${discInitCss} ${animCss}" autoplay muted${loopAttr} playsinline></video>`;
  } else {
    mediaTag = `<div id="${mediaId}" class="visual-layer clip"${dataAttributes({ zone: clip.zone || "overlay", clipId: overlayClipId, sectionId: clip.sectionId })} data-start="${startStr}" data-duration="${durStr}" data-track-index="${clip.z}" style="z-index: ${clip.z}; ${discFilterCss} background-image: url('../${clip.path}'); ${mediaBlendCss}${discInitCss} ${animCss}"></div>`;
  }

  // z-index ставим и на обёртку: реакторы вешают на неё transform, а трансформ создаёт
  // stacking context — без z-index на обёртке порядок оверлеев ломался бы на DOM-порядок.
  // Постоянная мелкая дрожь живёт на отдельном вложенном элементе: иначе её анимация
  // конфликтовала бы с анимацией входа/ухода (обе владеют transform).
  // Имя и параметры анимации приходят из конфига (jitterAnimation), а не зашиты в код.
  const jitterAnim = clip.jitter ? String(clip.jitterAnimation || "").trim() : "";
  const jitterOpen = jitterAnim
    ? `<div class="jitter-inner" style="position: absolute; inset: 0; animation: ${jitterAnim};">`
    : "";
  const jitterClose = jitterAnim ? `</div>` : "";

  return `\n<div id="${wrapperId}" class="anim-wrapper ${clip.extraClass || ""}" style="z-index: ${clip.z}; ${wrapperBlendCss}opacity: ${clip.opacity}; ${clip.style || ""}">${jitterOpen}${mediaTag}${parallaxTags}${jitterClose}</div>`;
}

// СОХРАНЕНИЕ КОМПОЗИЦИИ (С инжектом SVG-фильтров внутрь #root)
// Старые отдельные композиции больше не монтируются: все слои живут в одном документе
// visuals.html. Их файлы оставались на диске, и линтер HyperFrames справедливо ругался
// на размер и плотность дорожек. Пишем их только по явному требованию.
const LEGACY_COMPOSITIONS = new Set([
  'visuals_bg_scene',
  'visuals_fg_scene',
  'visuals_mul_scene',
  'visuals_screen_scene',
  'visuals_front_scene',
  'images_scene',
]);

export function saveComposition(
  compDir,
  styleBlock,
  imagesHTML,
  compositionId,
  resolution,
  totalDuration,
  config = {},
  svgFiltersHTML = "",
) {
  if (LEGACY_COMPOSITIONS.has(compositionId) && config?.flat?.keepLegacyCompositions !== true) return;
  if (!fs.existsSync(compDir)) fs.mkdirSync(compDir, { recursive: true });

  const htmlOutput = `<!DOCTYPE html>
<html>
<head>
${styleBlock}
</head>
<body>
    <div id="root" data-composition-id="${compositionId}" data-width="${resolution.width}" data-height="${resolution.height}" data-duration="${totalDuration}">
${svgFiltersHTML}
${imagesHTML}
    </div>
    <script>
        window.__timelines = window.__timelines || {};
        window.__timelines["${compositionId}"] = document.querySelector('#root');
    </script>
</body>
</html>`;

  fs.writeFileSync(
    path.join(compDir, `${compositionId}.html`),
    htmlOutput,
    "utf8",
  );
}
