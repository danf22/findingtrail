import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { seedDemo } from './functions/seed-demo/resource';
import { exportFn } from './functions/export/resource';
import { storage } from './storage/resource';

const backend = defineBackend({ auth, data, storage, seedDemo, exportFn });

// Sin auto-registro: solo un administrador crea usuarios.
const { cfnUserPool } = backend.auth.resources.cfnResources;
cfnUserPool.adminCreateUserConfig = { allowAdminCreateUserOnly: true };
