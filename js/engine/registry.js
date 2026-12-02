// Content registry: one validated table per kind of content (weapons,
// enemies, perks, ...). A registry adopts the game's existing table by
// reference, so `WEAPONS.smg` and `registry.get('smg')` are the same object
// and anything registered later is visible to every old lookup too.
//
// Schema: { field: 'number' | 'string' | 'boolean' | 'object' | 'array' | 'function' }
// A trailing '?' makes a field optional. Bad content fails at boot with a
// message naming the entry and field, not mid-round as `undefined`.

const TYPES = {
  number: (v) => typeof v === 'number' && Number.isFinite(v),
  string: (v) => typeof v === 'string',
  boolean: (v) => typeof v === 'boolean',
  object: (v) => v !== null && typeof v === 'object' && !Array.isArray(v),
  array: Array.isArray,
  function: (v) => typeof v === 'function'
};

export class Registry {
  constructor(kind, schema = {}, table = {}) {
    for (const [field, type] of Object.entries(schema)) {
      if (!TYPES[type.replace(/\?$/, '')]) throw new Error(`${kind} schema: "${field}" has unknown type "${type}"`);
    }
    this.kind = kind;
    this.schema = schema;
    this.table = table;
    for (const [id, def] of Object.entries(table)) this.check(id, def);
  }

  check(id, def) {
    if (!/^[a-z][a-zA-Z0-9_]*$/.test(id)) throw new Error(`${this.kind} id "${id}" must be lowerCamel letters/digits`);
    if (!TYPES.object(def)) throw new Error(`${this.kind} "${id}" must be an object`);
    for (const [field, spec] of Object.entries(this.schema)) {
      const optional = spec.endsWith('?');
      const type = spec.replace(/\?$/, '');
      const v = def[field];
      if (v === undefined && optional) continue;
      if (!TYPES[type](v)) throw new Error(`${this.kind} "${id}": "${field}" must be a ${type}, got ${JSON.stringify(v)}`);
    }
  }

  register(id, def) {
    if (Object.hasOwn(this.table, id)) throw new Error(`${this.kind} "${id}" is already registered`);
    this.check(id, def);
    this.table[id] = def;
    return def;
  }

  has(id) { return Object.hasOwn(this.table, id); }

  get(id) {
    if (!this.has(id)) throw new Error(`Unknown ${this.kind} "${id}"`);
    return this.table[id];
  }

  ids() { return Object.keys(this.table); }
  entries() { return Object.entries(this.table); }
}
