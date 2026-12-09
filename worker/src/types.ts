export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  OPENROUTER_API_KEY?: string;
  OPENROUTER_MODEL: string;
  OPENROUTER_BASE_URL?: string;
  NEWS_PER_QUERY?: string;
  FEEDS_PER_RUN?: string;
  EXTRA_FEEDS?: string;
  APP_PASSWORD?: string;
}

export type Json = Record<string, any>;

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
