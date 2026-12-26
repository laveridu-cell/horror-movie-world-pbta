export const MODULE_ID = "horror-movie-world-pbta";
const root = `modules/${MODULE_ID}`;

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

// Записи одного клиента на одном листе выполняем по очереди. В частности,
// два быстрых броска не должны оба получить разовую поправку.
const pending = new WeakMap();

export async function inOrder(actor, task) {
  const operation = Promise.resolve(pending.get(actor)).catch(() => {}).then(task);
  pending.set(actor, operation);
  try {
    return await operation;
  } finally {
    if (pending.get(actor) === operation) pending.delete(actor);
  }
}
