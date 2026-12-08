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

## Acciones manuales pendientes

Estas acciones requieren al usuario (cuenta AWS, GitHub y Builder Center) y no están marcadas en `tasks.md`:

- [ ] 1.1 Instalar el skill de Amplify en el AWS Agent Toolkit y guardar evidencia (captura o log).
- [ ] Subir el repositorio a GitHub (`git remote add origin ...` y `git push -u origin main`).
- [ ] 1.3 Desplegar en Amplify Hosting: conectar el repo en la consola de Amplify; `amplify.yml` ya está incluido. Anotar la URL pública.
- [ ] 1.4 Etiquetar el proyecto en Builder Center con `#workplace-efficiency`.

## Decisión pendiente

Acceso de los judges con MFA obligatorio: documentar TOTP o relajar MFA solo en modo demo. Hasta decidir, MFA queda obligatorio.
