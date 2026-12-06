export function distribution(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.length ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length : null;
  const at = (p: number) => {
    if (!sorted.length) return null;
    const i = (sorted.length - 1) * p;
    const lo = Math.floor(i);
    return sorted[lo] + (sorted[Math.ceil(i)] - sorted[lo]) * (i - lo);
  };
  return { count: values.length, min: at(0), p10: at(0.1), p50: at(0.5), p90: at(0.9), max: at(1), mean };
}

export function histogram(values: Iterable<string | number>): Record<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = String(value);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

export function connectedGroups(ids: Iterable<number>, neighbors: (id: number) => Iterable<number>) {
  const groupOf = new Map<number, number>();
  const groups: number[][] = [];
  for (const id of ids) {
    if (groupOf.has(id)) continue;
    const group = [id];
    const index = groups.length;
    groupOf.set(id, index);
    for (let cursor = 0; cursor < group.length; cursor++) {
      for (const next of neighbors(group[cursor])) {
        if (groupOf.has(next)) continue;
        groupOf.set(next, index);
        group.push(next);
      }
    }
    groups.push(group);
  }
  return { groupOf, groups };
}
