export const MODULE_ID = "horror-movie-world-pbta";
const root = `modules/${MODULE_ID}`;

// Отложенная загрузка для компонентов, не участвующих в настройке листа.
export function dataSource(file) {
  return () => {
    const url = foundry.utils.getRoute(`${root}/data/${file}`);
    return foundry.utils.fetchJsonWithTimeout(url);
  };
}

export function renderTemplate(file, context) {
  return foundry.applications.handlebars.renderTemplate(`${root}/templates/${file}`, context);
}

export function isActive() {
  return game.system.id === "pbta" && game.modules.get(MODULE_ID)?.active === true;
}

export function isCharacter(actor) {
  return isActive() && actor?.type === "character" && !actor.limited
    && !actor.system?.playbook?.uuid && !!actor.system?.attributes?.hmwHealth
    && !!actor.system.attributes.hmwInjuries;
}

export function canEdit(actor) {
  return isCharacter(actor) && actor.isOwner && !actor.pack;
}
