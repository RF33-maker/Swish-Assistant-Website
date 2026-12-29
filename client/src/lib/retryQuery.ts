/**
 * Runs a Supabase query again when the connection dropped or the server
 * failed, which supabase-js reports as an `error` with status 0 or 5xx. Any
 * other error is an answer, and comes straight back.
 */
export async function retryQuery<T extends { error: unknown; status: number }>(
  run: () => PromiseLike<T>,
  waits: number[] = [500, 1500],
): Promise<T> {
  let result = await run();
  for (const wait of waits) {
    if (!result.error || (result.status > 0 && result.status < 500)) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    result = await run();
  }
  return result;
}
