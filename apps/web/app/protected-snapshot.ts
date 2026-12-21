export function accessDenied(error: unknown) {
  const status = (error as { status?: number })?.status;
  return status === 401 || status === 403 || status === 404;
}

// A temporary error must not mask a later denial from a sibling request.
// Reject denials immediately, but defer reporting other failures until all
// access checks have finished.
export async function readProtectedSnapshot<T extends readonly unknown[]>(
  requests: readonly [...T],
) {
  const results = await Promise.all(
    requests.map(async (request) => {
      try {
        return { value: await request };
      } catch (error) {
        if (accessDenied(error)) throw error;
        return { error };
      }
    }),
  );
  const failure = results.find((result) => "error" in result);
  if (failure) throw failure.error;
  return results.map((result) => result.value) as {
    [K in keyof T]: Awaited<T[K]>;
  };
}
