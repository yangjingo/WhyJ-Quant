// Phase labels are fixed by the tests. Never pass request or response data here.
export function createFixtureTiming(now = () => performance.now()) {
  const start = now();
  let phase = "fixture-setup", since = start;
  let firstRequestMs: number | undefined, lastRequestMs: number | undefined;
  const durations = new Map<string, number>();
  return {
    get phase() { return phase; },
    mark(next: string) {
      const end = now();
      durations.set(phase, (durations.get(phase) ?? 0) + end - since);
      phase = next;
      since = end;
    },
    request() {
      lastRequestMs = Math.round(now() - start);
      firstRequestMs ??= lastRequestMs;
    },
    snapshot() {
      const end = now();
      const phaseMs = Object.fromEntries(durations);
      phaseMs[phase] = (phaseMs[phase] ?? 0) + end - since;
      for (const key of Object.keys(phaseMs)) phaseMs[key] = Math.round(phaseMs[key]!);
      return { phase, elapsedMs: Math.round(end - start), currentMs: Math.round(end - since),
        phaseMs, firstRequestMs, lastRequestMs };
    },
  };
}
