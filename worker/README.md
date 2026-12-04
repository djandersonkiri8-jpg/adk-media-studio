# ADK Media Studio API

Este directorio contiene el Worker API independiente de la interfaz y del Worker de IA existente. La primera versión implementa autenticación de administrador, sesiones y CRUD protegido para clientes, prospectos, servicios, contenido, ideas, resultados y tareas.

## Recursos Cloudflare previstos
- D1: `ADK_DB`, aplicar `../database/schema.sql`.
- R2: `ADK_MEDIA` para recursos multimedia.
- Secrets: `SESSION_SIGNING_KEY`, `GEMINI_API_KEY`, y credenciales OAuth cuando se habiliten.
- Variables: `APP_ORIGIN` con el origen de Pages.

No desplegar hasta configurar los bindings y secretos. No colocar secretos en `wrangler.toml`, archivos del frontend ni commits.
