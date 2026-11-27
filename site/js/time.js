// Recipe times: one fixed set of slots for every recipe, always in this order.
// The parts don't overlap, so they add up to the total:
//   Prep  - hands-on work off the heat: chopping, mixing, shaping
//   Cook  - time on the heat (stove, oven, grill, slow cooker), watched or not
//   Wait  - hands-off time off the heat: chilling, rising, marinating, resting, cooling
//   Total - start to serving
// A part a recipe doesn't have is left out of the data and not shown.
//
// Data shape:  "time": { "prep": { "minutes": 15 }, "wait": { "overnight": true, "for": "chilling" } }
// "for" is an optional short note shown under the value (e.g. "baking", "rising").

export const TIME_SLOTS = [
  { key: "prep", label: "Prep", hint: "Hands-on work: chopping, mixing, shaping" },
  { key: "cook", label: "Cook", hint: "Time on the stove, in the oven or on the grill" },
  { key: "wait", label: "Wait", hint: "Hands-off time: chilling, rising, marinating, resting" },
];

export function formatMinutes(m) {
  const h = Math.floor(m / 60), min = m % 60;
  return [h && `${h} hr`, min && `${min} min`].filter(Boolean).join(" ") || "0 min";
}

const formatPart = (p) => (p.overnight ? "Overnight" : formatMinutes(p.minutes));

// Returns [{ key, label, hint, value, note }] for the slots this recipe uses, plus Total.
export function timeRows(time = {}) {
  const rows = TIME_SLOTS.filter((s) => time[s.key]).map((s) => ({
    ...s, value: formatPart(time[s.key]), note: time[s.key].for || null,
  }));
  // A total only adds information when there are at least two parts to add up.
  if (rows.length > 1) {
    const parts = TIME_SLOTS.map((s) => time[s.key]).filter(Boolean);
    const sum = parts.reduce((n, p) => n + (p.minutes || 0), 0);
    const overnight = parts.some((p) => p.overnight);
    const value = [sum && formatMinutes(sum), overnight && "overnight"].filter(Boolean).join(" + ");
    rows.push({ key: "total", label: "Total", hint: "Start to serving", value: value[0].toUpperCase() + value.slice(1), note: null });
  }
  return rows;
}

