export async function mapWithConcurrency<Input, Output>(
  items: readonly Input[],
  limit: number,
  run: (item: Input, index: number) => Promise<Output>,
): Promise<Output[]> {
  const size = Math.min(Math.max(1, limit), items.length);
  const results = Array.from<Output>({ length: items.length });
  if (items.length === 0) return results;
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index] as Input, index);
    }
  }
  await Promise.all(Array.from({ length: size }, () => worker()));
  return results;
}
