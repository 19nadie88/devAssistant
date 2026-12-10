# Auditoría de DevAssistant

## Resumen ejecutivo

La auditoría corrigió la doble generación de Claude, el acceso a archivos fuera del espacio de trabajo, la pérdida de contenido en el chunking y la actualización parcial del índice RAG. La CLI conserva sus comandos. La creación de issues requiere confirmación en modo interactivo, y el índice muestra distancias L2 en lugar de porcentajes de relevancia. Se mantuvo la arquitectura de TypeScript, Node.js, Anthropic, OpenAI para embeddings y SQLite con sqlite-vec.

El resultado final fue de **24 tests aprobados**, incluidos los 8 que ya existían, con compilación y chequeo de tipos correctos. La consulta final al registro público de npm devolvió cero vulnerabilidades conocidas para el árbol auditado. Las pruebas usaron mocks o recursos temporales. No se hicieron llamadas a proveedores de IA.

## Estado inicial y método

El repositorio tenía cambios locales en `src/agent/agent.ts` y una suite del agente aún sin seguimiento en Git. La ejecución inicial de `npm test` aprobó 8 tests en 2 archivos. Se conservaron los casos, sus expectativas y los cambios de control del agente. La revisión cubrió las entradas CLI, demo e ingestión, los clientes, los dos bucles de herramientas, el acceso al sistema de archivos, RAG, configuración, guardrails, costes, scripts y dependencias.

Las gravedades describen el impacto en esta CLI local. **Alta** corresponde a exposición de archivos o pérdida de datos persistidos, **media** a respuestas, costes o comportamiento incorrectos, y **baja** a problemas de salida, diagnóstico o mantenimiento.

## Hallazgos iniciales y estado final

| Hallazgo | Gravedad | Estado y solución |
| --- | --- | --- |
| BUG-001 · Contadores y bucle del agente | Media | Se confirmó la corrección inicial. Se mantienen los presupuestos locales de 8 intentos de herramienta y 10 llamadas a Claude, los resultados con IDs correspondientes y el cierre controlado. Las herramientas señalan fallos mediante excepciones controladas para preservar como éxito el texto válido que empieza por `Error:`. Se cubren el fallo de una herramienta durante streaming y la continuidad tras un error. Se desactivaron los reintentos automáticos de Anthropic para que el SDK respete el presupuesto de peticiones. |
| BUG-002 · Doble generación al usar streaming | Media | Corregido. Cada iteración usa `messages.create` para respuestas completas o `messages.stream` cuando se solicita streaming. Los eventos emiten el texto inicial de cada bloque y sus deltas. El mensaje final del SDK aporta los bloques completos de herramientas, el motivo de parada y el uso de tokens. Se acumula el uso reportado una vez por llamada, incluido el último dato disponible en un stream interrumpido. |
| BUG-003 · Acceso al espacio de trabajo | Alta | Corregido para traversal, rutas externas y enlaces estáticos. Una política compartida aplica contención por ruta relativa, revisión de cada componente, rechazo de enlaces simbólicos, exclusiones y una lectura regular, acotada y con verificación de identidad del archivo. Se bloquean archivos con enlaces duros adicionales, formatos sensibles y patrones de secretos reconocibles. La ingesta y el revisor reutilizan la política. La autorización de escritura queda fuera del modelo en la CLI. |
| BUG-004 · Contexto de búsqueda | Media | Corregido. La búsqueda devuelve las líneas reales, incluidas las vacías, con numeración de base 1 y marca de coincidencia. El recorrido, el tamaño de archivos, el número de coincidencias y el ancho del contexto tienen límites. |
| BUG-005 · Configuración de proveedores | Media | Corregido. `MODEL_PROVIDER` admite `anthropic`, valor predeterminado. Se retiró `OPENAI_MODEL` de la configuración conversacional. Se valida `RAG_TOP_K` entre 1 y 10. Los modelos de embeddings admitidos son `text-embedding-3-small` y `text-embedding-3-large`, ambos solicitados a 1536 dimensiones. |
| BUG-006 · Chunking | Alta | Corregido. Las ventanas preservan el texto y sus separadores, buscan cortes de párrafo y dividen segmentos largos con un máximo de 2000 unidades UTF-16 y hasta 200 de solapamiento dentro de una sección. Se omiten regiones exclusivamente en blanco. La progresión por posición evita volver a emitir un bloque que contiene solo solapamiento. Cada chunk lleva origen, encabezado, posición y tamaño. |
| BUG-007 · Sobrescritura de issues | Alta | Corregido. Los issues llevan extensión `.md`, UUID independiente del título y escritura exclusiva en el directorio autorizado. Se validan los campos y se prueba creación concurrente, nueva creación tras borrar un archivo y rechazo de un directorio enlazado. |
| BUG-008 · Distancia vectorial | Media | Corregido. El índice nuevo declara L2 y la compatibilidad con L2 por defecto se comprobó con un índice del esquema anterior. Los resultados se ordenan de menor a mayor distancia y se presenta ese valor directo. Se validan dimensión, finitud y magnitudes compatibles con el cálculo float32. |
| BUG-009 · Ingestión no transaccional | Alta | Corregido. CLI y script usan la misma ingestión. Se obtienen lotes y se validan índices, correspondencia y dimensiones de embeddings antes de reemplazar filas en una transacción. Los drivers cierran conexiones en `finally`. Se probó un error de proveedor y un fallo de SQLite después del borrado y de empezar la escritura. Un directorio vacío conserva la versión anterior. |
| BUG-010 · Sanitización del código | Media | Corregido. Se preservan tabulaciones, LF, CRLF y espacios legítimos. Tras retirar caracteres de control problemáticos se aplica la heurística de prompt injection al texto sanitizado. La terminal filtra caracteres de control de los fragmentos externos. |

## Hallazgos adicionales

| Gravedad | Hallazgo y corrección |
| --- | --- |
| Alta | El contenido de un archivo o fragmento podía inducir al modelo a crear un issue. En la CLI, la escritura requiere una decisión de la persona en una pregunta de readline separada del modelo. El agente de biblioteca requiere autorización explícita por callback. La demo autoriza una sola creación en su escenario de escritura. |
| Media | Dos turnos concurrentes podían entremezclar el historial. Se rechazan turnos concurrentes sobre la misma instancia y la copia del historial entregada a cada petición evita que las siguientes mutaciones alteren esa petición. Un fallo de proveedor retira el turno incompleto y conserva el uso ya comunicado. |
| Media | El revisor abría rutas sin la política del agente. Ahora usa el lector común. La recuperación RAG filtra nombres y contenido sensible reconocible en índices previos. Se retiraron los logs de argumentos de herramientas y de consultas de recuperación. |
| Media | El bucle autónomo anterior limitaba iteraciones y permitía cantidades de herramientas sin un presupuesto por turno. Ahora aplica un máximo de ocho intentos, valida la forma de entrada y devuelve resultados de error para las solicitudes rechazadas. |
| Media | La actualización individual de chunks podía duplicar la fila vectorial o separar el texto de su embedding. La sustitución individual se realiza en una transacción. Las lecturas de embeddings se alinean por el índice que devuelve OpenAI en lugar de depender del orden del lote. |
| Media | Nombres de modelo que coincidían con propiedades heredadas podían producir costes inválidos. La calculadora valida tokens enteros no negativos, consulta solo propiedades propias y representa importes inferiores a 0,0001 USD sin redondearlos a un mínimo ficticio. |
| Media | npm señaló dos avisos del componente de memoria del SDK de Anthropic, ajeno a las herramientas que registra DevAssistant. Se actualizó el SDK de 0.80.0 a 0.91.1. [GHSA-5474-4w2j-mq4c](https://github.com/advisories/GHSA-5474-4w2j-mq4c) y [GHSA-p7fg-763f-g4gf](https://github.com/advisories/GHSA-p7fg-763f-g4gf) |
| Baja | La CLI escribía una `n` en lugar de un salto de línea. También podía volver a preguntar tras el cierre de readline, y el script de ingestión informaba errores sin un código de salida distinto de cero. Se corrigieron esas rutas. |
| Baja | Vitest volvía a ejecutar los tests desde `dist` tras un build. Los scripts de Vitest se limitaron a `src` y el build de aplicación excluye los tests. El chequeo de tipos sigue incluyéndolos. |

## Archivos modificados y cobertura

- Agente y CLI en `src/agent/{agent,demo,system-prompt,tool-registry}.ts`, `src/chat/cli.ts`, `src/index.ts`, `src/llm/{anthropic-client,streaming}.ts`.
- Archivos y entradas en `src/security/{workspace-files,guardrails}.ts`, `src/tools/{agent-loop,definitions,executor}.ts` y `src/exercises/code-reviewer.ts`.
- RAG y configuración en `src/rag/{chunker,embeddings,ingest,rag-chains,retriever,vector-store}.ts`, `src/config.ts`, `src/types.ts` y `src/utils/cost-calculator.ts`.
- Dependencias, build y documentación en `package.json`, `package-lock.json`, `tsconfig.build.json`, `README.md`, `.env.template` y este informe.
- `src/__tests__/agent/agent.spec.ts` añade tres regresiones para streaming de texto y herramientas, tokens, errores y concurrencia de turnos, y denegación de escritura sin autorización. Conserva los siete casos del agente.
- `src/__tests__/security/workspace.spec.ts` añade siete regresiones para lectura de contenido que empieza por `Error:`, traversal, symlinks y hard links, archivos sensibles, contexto, escritura concurrente y enlaces en la ruta de escritura, sanitización y configuración.
- `src/__tests__/rag/rag.spec.ts` añade cinco regresiones de chunking, distancias L2, compatibilidad del esquema previo, ingestión, validación de embeddings y rollback.
- `src/__tests__/utils/cost-calculator.spec.ts` añade una regresión para tokens inválidos, modelos con nombres heredados e importes muy pequeños.

## Resultados de validación

| Comprobación | Resultado |
| --- | --- |
| Baseline de `npm test` | 8 tests aprobados en 2 archivos. |
| `npm test` después del build | 24 tests aprobados en 4 archivos. |
| `npm run typecheck` | Aprobado. |
| `npm run build` | Aprobado. |
| `git diff --check` | Aprobado. |
| Arranque de la CLI compilada | En un directorio temporal con entorno aislado, `/exit` cerró una sesión de cero turnos. Una configuración con `MODEL_PROVIDER=openai` terminó con error de validación. |
| Seguridad en archivos y datos | Las regresiones bloquearon traversal, escapes por enlaces, archivos excluidos y escrituras sin autorización. Se usaron fixtures y SQLite temporal. |
| `npm audit --json` | La consulta inicial dentro del sandbox falló por DNS. La consulta al registro público con permiso de red registró dos avisos moderados en una dependencia. La consulta final al registro devolvió cero avisos para dependencias de producción y desarrollo. |

Se modificó una dependencia directa, `@anthropic-ai/sdk`, fijada en el lockfile a 0.91.1. El resto del árbol permaneció en sus versiones anteriores. El build y las pruebas se ejecutaron con Node.js 26.10.0. No se usaron ni mostraron claves reales, no se consultó la base de datos real y no se ejecutaron la demo o una ingestión con proveedores reales. No se hicieron commits ni push.

## Decisiones, riesgos residuales y deuda técnica

- **Autorización y confinamiento.** La raíz operativa de las herramientas es el directorio de trabajo. `DB_PATH` sigue siendo una ubicación de persistencia elegida por el operador. Los chequeos con Node.js reducen el riesgo de enlaces y cambios de archivo, pero no constituyen aislamiento del sistema operativo frente a otro proceso local capaz de reemplazar directorios durante las operaciones. Un despliegue multiusuario requiere ejecutar el proceso con un volumen acotado y permisos mínimos.
- **Datos e instrucciones en el contexto.** La detección de secretos cubre patrones conocidos y puede omitir formatos no reconocidos o bloquear ejemplos legítimos. El código y la documentación aptos para compartir siguen siendo responsabilidad del operador. El filtro heurístico de prompt injection no puede garantizar la integridad de una respuesta. La escritura autorizada por una persona aporta un control independiente en la CLI.
- **Persistencia.** Se conserva el índice anterior ante un error de ingestión. Si se cambia de modelo de embeddings, hay que reconstruirlo porque dos modelos con la misma dimensión pueden usar espacios distintos. Queda pendiente guardar la identidad del modelo en el índice. La ingestión ya no escribe el archivo de previsualización, aunque el artefacto histórico versionado sigue en el repositorio. Al fallar un turno, sus efectos de disco ya autorizados permanecen.
- **Uso y coste.** Las estadísticas contabilizan los tokens de Claude que el proveedor comunica. Una conexión interrumpida puede impedir recibir el uso final. El coste mostrado usa tarifas base, no desglosa las tarifas de caché y no incluye embeddings. El historial sigue en memoria y su tamaño acumulado puede alcanzar la ventana del modelo en sesiones largas.
- **Siguientes fases.** Priorizar metadatos de compatibilidad del índice, un presupuesto de contexto y costes de caché y embeddings desglosados. Mantener el loop de ejemplo como código educativo mientras siga teniendo valor. La auditoría no verificó proveedores en vivo ni la interoperabilidad en otros sistemas operativos.
