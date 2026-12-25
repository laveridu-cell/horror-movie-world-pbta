import { dataSource } from "./resources.js";

// Конфигурация доступна для чтения. Применение через pbtaSheetConfig не подключено.
export const load = dataSource("sheet-config.json");
