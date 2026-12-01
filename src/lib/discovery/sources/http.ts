import type { FetchLike } from "../types";

export class SourceError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export async function getJson<T>(fetchFn: FetchLike, url: string): Promise<T> {
  const res = await fetchFn(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new SourceError(`${res.status} from ${url}`, res.status);
  return (await res.json()) as T;
}

export async function getText(fetchFn: FetchLike, url: string): Promise<string> {
  const res = await fetchFn(url);
  if (!res.ok) throw new SourceError(`${res.status} from ${url}`, res.status);
  return res.text();
}
