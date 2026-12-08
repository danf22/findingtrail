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
