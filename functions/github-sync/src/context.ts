import type { AppSecrets } from './config';
import type { Db } from './db';
import type { GithubClient } from './github/client';

/** Everything a route needs; built once per invocation by the handler (and by tests). */
export interface Ctx {
  secrets: AppSecrets;
  /** `service_role` writes. */
  service: Db;
  /** GitHub client authenticated as the App (JWT). */
  appClient: GithubClient;
  /** GitHub client authenticated as an installation. */
  installationClient(installationId: number): GithubClient;
  appSlug: string;
  now(): number;
  log(entry: Record<string, unknown>): void;
}

export interface Reply {
  statusCode: number;
  body: unknown;
}
export const reply = (statusCode: number, body: unknown = {}): Reply => ({ statusCode, body });
