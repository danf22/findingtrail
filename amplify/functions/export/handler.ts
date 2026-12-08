import { randomUUID } from 'node:crypto';
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '$amplify/env/export';
import type { Schema } from '../../data/resource';
import { createAmplifySource } from '../../../src/data/amplifySource';
import { runExport, type ExportEvent } from './handler-core';

/** Genera el CSV, lo guarda en S3 y devuelve una URL prefirmada de 5 minutos. No registra texto de comentarios. */
export const handler = async (event: ExportEvent) => {
  const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
  Amplify.configure(resourceConfig, libraryOptions);
  const client = generateClient<Schema>();
  const source = createAmplifySource(client as never);
  const s3 = new S3Client({ region: env.AWS_REGION });
  const Bucket = env.exportsBucket_BUCKET_NAME;
  const result = await runExport(event, {
    listRows: (filters) => source.listAllThreadRows(filters),
    putObject: async (Key, body) => {
      await s3.send(new PutObjectCommand({ Bucket, Key, Body: body, ContentType: 'text/csv; charset=utf-8' }));
    },
    presign: (Key, expiresIn) => getSignedUrl(s3, new GetObjectCommand({ Bucket, Key }), { expiresIn }),
    writeAudit: async (entry) => {
      const res = await client.models.AuditLog.create(entry);
      if (res.errors?.length) throw new Error('No se pudo registrar la auditoría.');
    },
    now: () => new Date(),
    randomId: randomUUID,
  });
  console.log(JSON.stringify({ event: 'export', rows: result.rows }));
  return JSON.stringify(result);
};
