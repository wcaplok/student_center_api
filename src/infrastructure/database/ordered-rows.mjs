// Leave gaps so prepending/inserting a profile does not rewrite every existing row.
// Explicit reorder or exhausted gaps are rebalanced in the same transaction.
export function allocatePositions(before, after, ranks) {
  const afterIds = new Set(after.map(profile => profile?.id));
  const oldIds = new Set(before.map(profile => profile.id));
  const retainedBefore = before.filter(profile => afterIds.has(profile.id)).map(profile => profile.id);
  const retainedAfter = after.filter(profile => oldIds.has(profile?.id)).map(profile => profile.id);
  const rebalance = () => after.map((_, index) => BigInt(index) * 1024n);
  if (JSON.stringify(retainedBefore) !== JSON.stringify(retainedAfter)) return rebalance();
  const positions = [];
  let index = 0;
  while (index < after.length) {
    const existing = ranks.get(after[index]?.id);
    if (existing !== undefined) { positions.push(existing); index++; continue; }
    let end = index;
    while (end < after.length && !ranks.has(after[end]?.id)) end++;
    const count = BigInt(end - index);
    const right = end < after.length ? ranks.get(after[end].id) : undefined;
    const left = positions.length ? positions.at(-1) : right !== undefined ? right - (count + 1n) * 1024n : -1024n;
    const step = right === undefined ? 1024n : (right - left) / (count + 1n);
    if (step < 1n) return rebalance();
    for (let offset = 1n; offset <= count; offset++) positions.push(left + step * offset);
    index = end;
  }
  return positions;
}
