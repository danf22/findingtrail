# Rendimiento del listado con 50.000 comentarios (tarea 8.1)

Objetivo (requisito de rendimiento): filtros comunes del listado en menos de 2 s con al menos 50.000 comentarios.

## Cómo reproducirlo

```
npm run perf
```

El script `scripts/perf/listing.perf.ts` genera un dataset sintético con `generateDemoDataset({ prCount })`, calibrando `prCount` hasta superar 50.000 comentarios. Mide con `createDataSource(...).listThreadRows` (filtrado con `applyFilters`, enmascarado de credenciales y paginación de 25 filas) y con `buildSnapshots` / `aggregateSnapshots` del dashboard. Cada operación se mide 1 vez de calentamiento más 15 corridas; se reporta mediana y p95. El script termina con código 1 si algún p95 supera 2000 ms.

## Resultados de la corrida real

- Dataset: 51.981 comentarios, 22.650 hilos, 4.536 PR (`prCount` = 4536).
- Entorno: Node v23.6.1, Apple M1 (8 núcleos), 16 GiB RAM, darwin/arm64.

| Operación | Resultados | Mediana (ms) | p95 (ms) |
|---|---:|---:|---:|
| listado: sin filtros | 22650 | 26.6 | 32.3 |
| listado: repo | 5552 | 7.1 | 9.1 |
| listado: severidad crítica | 5718 | 8.7 | 9.3 |
| listado: no resueltos | 10004 | 12.9 | 13.9 |
| listado: texto libre | 4550 | 37.8 | 38.7 |
| listado: repo + severidad + no resueltos | 614 | 2.5 | 4.4 |
| listado: rango de fechas + tipo | 3187 | 7.8 | 8.5 |
| dashboard: buildSnapshots | 52 | 18.8 | 19.1 |
| dashboard: aggregateSnapshots (repo) | 52 | 1.1 | 1.3 |
| dashboard: aggregateSnapshots (todos) | 52 | 4.5 | 5.8 |

Conclusión: todos los filtros comunes quedan por debajo de 40 ms (p95), muy por debajo del límite de 2 s. No hizo falta optimizar con índices en memoria.

## Límites de esta medición

- Mide el filtrado y la paginación en memoria del cliente, con los datos ya cargados. No mide la latencia de AppSync/DynamoDB ni la descarga inicial de los datos, que no se pudieron probar sin credenciales de AWS.
- Los números dependen de la máquina; los de arriba son de una sola máquina.
- Los datos son sintéticos y las consultas de texto usan una palabra común del dataset.
