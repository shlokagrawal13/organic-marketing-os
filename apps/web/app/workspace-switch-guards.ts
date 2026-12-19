export type SessionReloadResult =
  "authenticated" | "unauthorized" | "error" | "stale";

export function createSessionRefreshGuard() {
  let latestGeneration = 0;
  return {
    begin() {
      const generation = ++latestGeneration;
      return () => generation === latestGeneration;
    },
    invalidate() {
      latestGeneration += 1;
    },
  };
}

export function createWriteTracker(onChange: (pending: boolean) => void) {
  const tokens = new Set<symbol>();
  return {
    begin() {
      const token = Symbol("write");
      const wasEmpty = tokens.size === 0;
      tokens.add(token);
      if (wasEmpty) onChange(true);
      return () => {
        if (!tokens.delete(token)) return;
        if (tokens.size === 0) onChange(false);
      };
    },
    clear() {
      if (tokens.size === 0) return;
      tokens.clear();
      onChange(false);
    },
    isPending() {
      return tokens.size > 0;
    },
  };
}
