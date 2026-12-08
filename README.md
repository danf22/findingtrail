# Aikido PR Insights

Aplicación web (hackathon "Amplify Your Ideas", categoría `#workplace-efficiency`) que reúne los comentarios de Aikido en pull requests de GitHub, los clasifica por tipo y severidad, y muestra métricas de resolución y respuesta de los desarrolladores. La interfaz está en español.

## Arquitectura

- Frontend: React + Vite + TypeScript, alojado en Amplify Hosting.
- Backend: AWS Amplify Gen 2 (`amplify/`): Auth (Cognito, MFA obligatorio), Data (AppSync + DynamoDB), funciones.
- Dominio puro: `packages/domain` (sin dependencias de AWS), con pruebas Vitest.
- Especificación: `.kiro/specs/aikido-pr-insights/` (requisitos, diseño, tareas).

## Scripts

| Comando | Qué hace |
| --- | --- |
| `npm install` | Instala dependencias |
| `npm run dev` | Servidor de desarrollo de Vite |
| `npm run typecheck` | Verifica tipos de `src`, `packages` y `amplify` |
| `npm test` | Pruebas con Vitest |
| `npm run build` | Verifica tipos y genera `dist/` |
| `npm run perf` | Mide el listado con más de 50.000 comentarios sintéticos (ver `docs/rendimiento.md`) |

## Acciones manuales pendientes

Estas acciones requieren al usuario (cuenta AWS, GitHub y Builder Center) y no están marcadas en `tasks.md`:

- [ ] 1.1 Instalar el skill de Amplify en el AWS Agent Toolkit y guardar evidencia (captura o log).
- [ ] Subir el repositorio a GitHub (`git remote add origin ...` y `git push -u origin main`).
- [ ] 1.3 Desplegar en Amplify Hosting: conectar el repo en la consola de Amplify; `amplify.yml` ya está incluido. Anotar la URL pública.
- [ ] 1.4 Etiquetar el proyecto en Builder Center con `#workplace-efficiency`.

## Modo demo local
`npm run dev` sin credenciales ni `amplify_outputs.json` abre la app en modo demo: datos sintéticos en memoria, sin login, con un banner "Modo demo local (datos sintéticos)". Permite recorrer lista, detalle, dashboard y exportación CSV (descarga local). Para forzarlo con un backend presente: `VITE_DATA_MODE=demo`. `npm run build && npx vite preview` sirve el bundle de producción en local.
Esto no valida el login con MFA ni el export con URL prefirmada, que requieren un backend desplegado. El acceso de los judges con MFA obligatorio sigue pendiente de decisión y `amplify/auth/mfa-config.ts` no se ha modificado.
## Modo demo y usuario viewer para judges
- `seed-demo` (función de Amplify) carga un dataset sintético (4 repos, ~40 PRs, ~200 hilos) y activa `AppConfig.demoMode = true`. Invócala una vez tras el despliegue (consola de Lambda, función `seed-demo`). Es idempotente.
- El pool de Cognito no permite auto-registro. El usuario demo se crea a mano (acción manual, requiere credenciales AWS):
  1. Crear el usuario: `aws cognito-idp admin-create-user --user-pool-id <POOL_ID> --username judges@example.com --user-attributes Name=email,Value=judges@example.com Name=email_verified,Value=true --message-action SUPPRESS` (o desde la consola de Cognito).
  2. Fijar contraseña: `aws cognito-idp admin-set-user-password --user-pool-id <POOL_ID> --username judges@example.com --password '<CONTRASEÑA>' --permanent`.
  3. Añadir al grupo: `aws cognito-idp admin-add-user-to-group --user-pool-id <POOL_ID> --username judges@example.com --group-name viewer`.
- MFA (TOTP): en el primer inicio de sesión la app pide registrar un autenticador (app TOTP). Para que los judges puedan entrar, hay que compartir el secreto TOTP o registrarlo antes y documentar el procedimiento aquí.
- El modo de MFA vive solo en `amplify/auth/mfa-config.ts` (`MFA_MODE = 'REQUIRED'`).

## Decisión pendiente

Acceso de los judges con MFA obligatorio: documentar TOTP o relajar MFA solo en modo demo. Hasta decidir, MFA queda obligatorio.
