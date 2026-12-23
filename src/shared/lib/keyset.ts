import type { AppError } from '../../domain/errors';

export interface KeysetChunk<T> {
  items: T[];
  next?: string;
}

/** Pages loaded after the first one. They, and a failure to load more, belong to that very first page. */
export interface MorePages<T> extends KeysetChunk<T> {
  after: KeysetChunk<T>;
  loading: boolean;
  error?: AppError;
}

/**
 * What a paged list shows. `answer` may still be of another list (`of`) while the new one loads or after it failed:
 * nothing of it is shown then, nor of pages or errors that followed an older first page.
 */
export function pagedView<T>(of: string | undefined, answer: { of: string | undefined; page: KeysetChunk<T> } | undefined, more: MorePages<T> | undefined) {
  const first = answer && answer.of === of ? answer.page : undefined;
  const mine = first && more?.after === first ? more : undefined;
  return {
    first,
    loaded: first !== undefined,
    items: [...(first?.items ?? []), ...(mine?.items ?? [])],
    next: mine ? mine.next : first?.next,
    more: mine,
  };
}

/** Every page, for lists that arrive in no useful order; `complete` is false when it stopped after `maxPages`. */
export async function loadAllPages<T>(load: (after?: string) => Promise<KeysetChunk<T>>, maxPages = 10): Promise<{ items: T[]; complete: boolean }> {
  const items: T[] = [];
  let next: string | undefined;
  for (let n = 0; n < maxPages; n++) {
    const page = await load(next);
    items.push(...page.items);
    next = page.next;
    if (next === undefined) return { items, complete: true };
  }
  return { items, complete: false };
}
