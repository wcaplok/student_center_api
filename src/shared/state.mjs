
export const rows = (state, key) => state.center?.[key] ?? [];

export function save(db, change) {
  const state = db.state;
  const before = structuredClone(state.center);
  try { const result = change(); db.save(); return result; }
  catch (error) { if (db.state === state) state.center = before; throw error; }
}
