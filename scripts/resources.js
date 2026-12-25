export const MODULE_ID = "horror-movie-world-pbta";
const root = `modules/${MODULE_ID}`;

// Данные читаются только при обращении к компоненту, уже после инициализации Foundry.
export function dataSource(file) {
  return () => {
    const url = foundry.utils.getRoute(`${root}/data/${file}`);
    return foundry.utils.fetchJsonWithTimeout(url);
  };
}

export function renderTemplate(file, context) {
  return foundry.applications.handlebars.renderTemplate(`${root}/templates/${file}`, context);
}
