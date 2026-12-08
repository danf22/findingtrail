import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { generateDemoDataset } from '@aikido-insights/domain';
import { env } from '$amplify/env/seed-demo';
import type { Schema } from '../../data/resource';

const CONCURRENCY = 20;

type Op = () => Promise<unknown>;

async function runAll(ops: Op[]) {
  for (let i = 0; i < ops.length; i += CONCURRENCY) {
    await Promise.all(ops.slice(i, i + CONCURRENCY).map((op) => op()));
  }
}

/** Carga el dataset sintético y activa demoMode. Idempotente: ids deterministas. Nunca registra el texto de comentarios. */
export const handler = async () => {
  const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
  Amplify.configure(resourceConfig, libraryOptions);
  const client = generateClient<Schema>();
  const ds = generateDemoDataset();

  const upsert = async (
    model: {
      create: (v: never) => Promise<{ errors?: unknown[] | null }>;
      update: (v: never) => Promise<{ errors?: unknown[] | null }>;
    },
    value: { id: string; [key: string]: unknown },
  ) => {
    const created = await model.create(value as never);
    if (created.errors?.length) {
      const updated = await model.update(value as never);
      if (updated.errors?.length) throw new Error(`No se pudo guardar el registro ${value.id}`);
    }
  };

  await runAll(ds.repos.map((r) => () => upsert(client.models.Repo as never, { ...r, id: r.fullName })));
  await runAll(
    ds.pullRequests.map((p) => () =>
      upsert(client.models.PullRequest as never, { ...p, id: `${p.repo}#${p.number}` }),
    ),
  );
  await runAll(
    ds.threads.map((t) => () =>
      upsert(client.models.Thread as never, {
        ...t,
        resolvedState: t.resolved ? 'resuelto' : 'abierto',
      }),
    ),
  );
  await runAll(
    ds.comments.map((c) => () =>
      upsert(client.models.Comment as never, { ...c, id: String(c.githubId), githubId: String(c.githubId) }),
    ),
  );
  const { appConfig } = ds;
  await upsert(client.models.AppConfig as never, {
    id: 'singleton',
    ...appConfig,
    repos: JSON.stringify(appConfig.repos),
  });

  const summary = {
    repos: ds.repos.length,
    pullRequests: ds.pullRequests.length,
    threads: ds.threads.length,
    comments: ds.comments.length,
    demoMode: true,
  };
  console.log(JSON.stringify({ event: 'seed-demo', ...summary }));
  return summary;
};
