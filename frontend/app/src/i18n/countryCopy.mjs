// Fills the active country's wording into the shared text at the places the shared text marks, and refuses
// a mark left empty or country wording that nothing asks for.

export const COUNTRY_MARKER = '@country';
export const SLOT_PREFIX = '@country:';
export const SLOTS_KEY = '@slots';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v !== null && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);
const show = (path) => path.join('.') || '(top)';

export function fillCountry(shared, country, label = 'country') {
  const slots = isObject(country[SLOTS_KEY]) ? country[SLOTS_KEY] : {};
  const usedPaths = new Set();
  const usedSlots = new Set();

  const fill = (node, path, mirror, inArray) => {
    if (node === COUNTRY_MARKER) {
      if (inArray) throw new Error(`${label}: "${COUNTRY_MARKER}" at ${show(path)} is inside an array; use "${SLOT_PREFIX}<name>"`);
      if (mirror === undefined) throw new Error(`${label}: the country leaves ${show(path)} empty`);
      usedPaths.add(show(path));
      return clone(mirror);
    }
    if (typeof node === 'string' && node.startsWith(SLOT_PREFIX)) {
      const name = node.slice(SLOT_PREFIX.length);
      if (!(name in slots)) throw new Error(`${label}: the country has no "${SLOTS_KEY}" entry "${name}" (asked for at ${show(path)})`);
      usedSlots.add(name);
      return clone(slots[name]);
    }
    if (Array.isArray(node)) return node.map((item, i) => fill(item, [...path, `[${i}]`], undefined, true));
    if (isObject(node)) {
      const out = {};
      for (const [key, value] of Object.entries(node)) {
        out[key] = fill(value, [...path, key], !inArray && isObject(mirror) ? mirror[key] : undefined, inArray);
      }
      return out;
    }
    return node;
  };

  const filled = fill(shared, [], country, false);

  const unasked = [];
  const check = (node, path) => {
    for (const [key, value] of Object.entries(node)) {
      if (path.length === 0 && (key === SLOTS_KEY || key.startsWith('_'))) continue;
      const here = [...path, key];
      if (usedPaths.has(show(here))) continue;
      if (isObject(value)) check(value, here);
      else unasked.push(show(here));
    }
  };
  check(country, []);
  for (const name of Object.keys(slots)) if (!usedSlots.has(name)) unasked.push(`${SLOTS_KEY}.${name}`);
  if (unasked.length) throw new Error(`${label}: the country provides what no marker asks for: ${unasked.join(', ')}`);

  return filled;
}

export function countryMarkers(shared) {
  const out = [];
  const walk = (node, path) => {
    if (node === COUNTRY_MARKER) out.push({ path: show(path), slot: null });
    else if (typeof node === 'string' && node.startsWith(SLOT_PREFIX)) out.push({ path: show(path), slot: node.slice(SLOT_PREFIX.length) });
    else if (Array.isArray(node)) node.forEach((item, i) => walk(item, [...path, `[${i}]`]));
    else if (isObject(node)) for (const [key, value] of Object.entries(node)) if (!(path.length === 0 && key.startsWith('_'))) walk(value, [...path, key]);
  };
  walk(shared, []);
  return out;
}
