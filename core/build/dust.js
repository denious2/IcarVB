/**
 * УДАЛЕНО в v5.146.
 *
 * Пыль была отдельной композицией из четырёх слоёв (виньетка, лампа, шум, цветокор).
 * Всё это переехало в самостоятельные слои общего визуального документа:
 *
 *   виньетка → director.overlays.vignette
 *   лампа    → director.overlays.lamp
 *   шум      → director.overlays.noise
 *   зерно    → director.overlays.grain
 *   цветокор → director.overlays.colorGrade + #host-color-grade в index.js
 *
 * Файл больше не вызывается из core/run.js. Оставлен как надгробие, чтобы механика
 * не воскресла под старым именем. Можно удалить целиком.
 */
export {};
