import rolls from "./rolls.json" with { type: "json" };
import ru from "../lang/ru.json" with { type: "json" };

export const labels = ru.HMWRU;
export const statKeys = ["body", "courage", "charm", "brains"];
export const slots = [1, 2, 3, 4];

function checklist(label, options) {
  return {
    type: "ListMany", label, condition: false,
    options: Object.fromEntries(options.map(([key, text]) => [key, { label: text, value: false }]))
  };
}

function track(label) {
  return checklist(label, slots.map(slot => [slot, String(slot)]));
}

// PbtA хранит эти атрибуты на персонаже. Без position система не выводит их второй раз.
export const sheetConfig = {
  ...rolls,
  actorTypes: {
    character: {
      label: labels.Character,
      stats: Object.fromEntries(statKeys.map(key => [key, { label: labels.Stats[key], value: 0 }])),
      details: {
        biography: { label: labels.Description, value: "" },
        notes: { label: labels.Notes, value: "", limited: true }
      },
      attributes: {
        hmwHealth: track(labels.Health),
        hmwFear: track(labels.Fear),
        hmwTrump: track(labels.Trump),
        hmwChance: track(labels.Chance),
        hmwSympathy: { type: "Number", label: labels.Sympathy, value: 0 },
        hmwInjuries: checklist(labels.Injuries, statKeys.map(key => [key, labels.Injury[key]]))
      },
      moveTypes: {
        basic: { label: labels.BasicMoves },
        character: { label: labels.CharacterMoves },
        fate: { label: labels.FateMoves }
      },
      equipmentTypes: {}
    },
    npc: {
      label: labels.Npc,
      stats: {}, attributes: {}, moveTypes: {}, equipmentTypes: {},
      details: { biography: { label: labels.Description, value: "" } }
    }
  }
};
