import type { SearchCriterion } from './search.js';

export interface RawSummary {
  uid: number;
  flags: string[];
  internalDate?: Date | string;
  size?: number;
  headers?: Buffer;
  bodyStructure?: unknown;
  source?: Buffer;
}

export interface ListPage {
  total: number;
  messages: RawSummary[];
}

export interface InboxReader {
  list(params: { limit: number; offset: number; since?: Date }): Promise<ListPage>;
  search(criteria: readonly SearchCriterion[], params: { limit: number; offset: number }): Promise<ListPage>;
  fetchMessage(uid: number): Promise<RawSummary | null>;
  fetchHeaders(uid: number): Promise<RawSummary | null>;
  close(): Promise<void>;
}
