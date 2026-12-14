import type { BedrockInvoker } from './ai/bedrock';
import type { GuardrailRef } from './ai/guardrail';
import type { AppSecrets } from './config';
import type { Db } from './db';
import type { GithubClient } from './github/client';
import type { GitlabClient } from './gitlab/client';
/** The GitLab access token in SSM Parameter Store; absent in deployments and tests without GitLab. */
export interface GitlabTokenStore {
  get(): Promise<string | null>;
  put(token: string): Promise<void>;
}

/** A secret stored as one SSM SecureString parameter (the Slack webhook URL). `get` answers null while none is stored. */
export interface SecretStore {
  get(): Promise<string | null>;
  put(value: string): Promise<void>;
  remove(): Promise<void>;
}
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
  /** Model access; absent when AI is not configured (AI routes then answer 503). */
  bedrock?: BedrockInvoker;
  /** Guardrail the model calls go through; absent when not configured. */
  guardrail?: GuardrailRef | null;
  now(): number;
  log(entry: Record<string, unknown>): void;
  gitlabToken?: GitlabTokenStore;
  /** Slack incoming webhook URL in SSM; absent in deployments and tests without Slack. */
  slackWebhook?: SecretStore;
  /** Public https origin of the app, for links in notifications; messages carry no link when unset. */
  appUrl?: string;
  /** Pause between Slack messages; real timer when absent. */
  sleep?(ms: number): Promise<void>;
  /** fetch for clients built inside routes (GitLab); the global one when absent. */
  fetch?: typeof fetch;
  /** Client for the connected GitLab host, or null when GitLab is not connected. */
  gitlab?(): Promise<GitlabClient | null>;
}

export interface Reply {
  statusCode: number;
  body: unknown;
}
export const reply = (statusCode: number, body: unknown = {}): Reply => ({ statusCode, body });
