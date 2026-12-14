import type { SecretStore } from './context';
export interface AppSecrets {
  appId: string;
  privateKey: string;
  webhookSecret: string;
}

export type ParamGetter = (name: string) => Promise<string>;

/** Loads the three GitHub App secrets from SSM Parameter Store once per container. */
export function createConfigLoader(getParam: ParamGetter, prefix: string): () => Promise<AppSecrets> {
  let cached: Promise<AppSecrets> | null = null;
  const base = prefix.replace(/\/+$/, '');
  return () => {
    cached ??= Promise.all([
      getParam(`${base}/app-id`),
      getParam(`${base}/private-key`),
      getParam(`${base}/webhook-secret`),
    ]).then(([appId, privateKey, webhookSecret]) => ({ appId: appId.trim(), privateKey, webhookSecret }));
    // A failed load must be retried on the next invocation.
    cached.catch(() => {
      cached = null;
    });
    return cached;
  };
}

/** SSM SecureString reader (decrypts). The SDK is imported lazily so tests never load it. */
export function ssmParamGetter(): ParamGetter {
  return async (name) => {
    const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm');
    const out = await new SSMClient({}).send(new GetParameterCommand({ Name: name, WithDecryption: true }));
    const value = out.Parameter?.Value;
    if (!value) throw new Error('missing_parameter');
    return value;
  };
}
/**
 * The GitLab access token as one SSM SecureString parameter. `get` answers null while none is stored. The SDK is
 * imported lazily so tests never load it.
 */
export function ssmTokenStore(name: string): { get(): Promise<string | null>; put(token: string): Promise<void> } {
  return {
    async get() {
      const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm');
      try {
        const out = await new SSMClient({}).send(new GetParameterCommand({ Name: name, WithDecryption: true }));
        return out.Parameter?.Value || null;
      } catch (e) {
        if (e instanceof Error && e.name === 'ParameterNotFound') return null;
        throw e;
      }
    },
    async put(token) {
      const { SSMClient, PutParameterCommand } = await import('@aws-sdk/client-ssm');
      await new SSMClient({}).send(new PutParameterCommand({ Name: name, Value: token, Type: 'SecureString', Overwrite: true, Tier: 'Standard' }));
    },
  };
}

/** One SSM SecureString parameter (the Slack webhook URL). `ParameterNotFound` counts as absent. SDK imported lazily. */
export function ssmSecretStore(name: string): SecretStore {
  const notFound = (e: unknown) => e instanceof Error && e.name === 'ParameterNotFound';
  return {
    async get() {
      const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm');
      try {
        const out = await new SSMClient({}).send(new GetParameterCommand({ Name: name, WithDecryption: true }));
        return out.Parameter?.Value || null;
      } catch (e) {
        if (notFound(e)) return null;
        throw e;
      }
    },
    async put(value) {
      const { SSMClient, PutParameterCommand } = await import('@aws-sdk/client-ssm');
      await new SSMClient({}).send(new PutParameterCommand({ Name: name, Value: value, Type: 'SecureString', Overwrite: true, Tier: 'Standard' }));
    },
    async remove() {
      const { SSMClient, DeleteParameterCommand } = await import('@aws-sdk/client-ssm');
      try {
        await new SSMClient({}).send(new DeleteParameterCommand({ Name: name }));
      } catch (e) {
        if (!notFound(e)) throw e;
      }
    },
  };
}
