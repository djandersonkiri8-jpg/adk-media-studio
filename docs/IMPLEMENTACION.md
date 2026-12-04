# ADK Media Studio — implementación v1

## Decisiones de producto
- Usuario inicial: equipo interno de ADK Media (primera cuenta administradora).
- Aprobación humana obligatoria antes de publicar en redes.
- Arquitectura completa y modular, con activación progresiva de integraciones.
- Mantener el prototipo actual hasta verificar migración de datos y paridad funcional.

## Arquitectura objetivo
- Frontend: PWA en Cloudflare Pages.
- API: Cloudflare Worker independiente.
- Persistencia: Cloudflare D1 (SQLite).
- Multimedia: Cloudflare R2.
- IA: Gemini API desde backend; nunca exponer la clave en navegador.
- Integraciones sociales: APIs oficiales Meta y TikTok mediante OAuth y permisos revisados.
- Tareas programadas: Cron Triggers / Queues cuando la publicación programada esté habilitada.

## Módulos funcionales
1. Centro de control.
2. Clientes y perfiles estratégicos.
3. Prospección y servicios.
4. ADK Intelligence: investigación, estrategia, ideas, guiones, copies, CTA y publicación completa.
5. Producción y biblioteca multimedia.
6. Calendario editorial y aprobaciones.
7. Cuentas sociales y publicación.
8. Campañas, leads y analítica.
9. Administración: facturas, pagos, gastos e ingresos.
10. Tareas, notificaciones y automatizaciones.
11. Auditoría, seguridad y configuración.

## Reglas de seguridad
- Las claves de proveedor se guardan como Worker Secrets, nunca en GitHub ni en el navegador.
- Los tokens OAuth se guardan cifrados o como referencias a secretos protegidos; nunca se devuelven al frontend.
- Cada acción de publicación requiere una aprobación vigente y explícita.
- Registrar auditoría de acciones, aprobaciones, conexiones y publicaciones.
- Validar sesión y autorización en todas las rutas privadas.
- Aplicar límites de tamaño, validación de entradas, CORS por origen y rate limiting.
- No marcar una cuenta como conectada ni un post como publicado hasta recibir confirmación de la API oficial.

## Migración de datos
El prototipo actual usa localStorage con claves que comienzan por `adk_`. La migración debe:
1. Exportar los datos del navegador a JSON.
2. Validar y normalizar clientes, prospectos, publicaciones, ideas y resultados.
3. Importarlos a D1 preservando IDs cuando sea posible.
4. Comparar conteos y muestras antes de borrar cualquier dato local.
5. Mantener una copia exportada de seguridad.

## Orden de implementación
- A. Infraestructura: Worker API, D1, R2, autenticación, auditoría, configuración y migración.
- B. Operación: clientes, prospectos, servicios, contenido, ideas, tareas y calendario.
- C. IA: contexto por cliente, generación estructurada, historial y transferencia a producción.
- D. Aprobaciones y redes: Meta OAuth, cuentas, permisos, revisión de publicación, publicación y estado.
- E. Analítica y negocio: métricas, campañas, leads, reportes, facturas, pagos y gastos.
- F. Automatización y estabilización: tareas programadas, notificaciones, copias, pruebas y PWA.

## Registro de servicios que requerirán intervención del propietario
- Cloudflare: crear D1, R2 y desplegar el Worker API; configurar Secrets y bindings.
- Meta for Developers: crear aplicación, configurar OAuth, productos/permisos y completar revisión cuando aplique.
- Cada cliente: autorizar sus activos empresariales y cuentas profesionales.
- TikTok for Developers: crear aplicación, configurar scopes y completar revisión.
- Dominio: opcional para una URL propia y configuración de orígenes permitidos.

## Estado real al iniciar
- La aplicación actual es un prototipo de una sola página y persiste datos en localStorage.
- Existe un Worker de Gemini separado y el usuario ya probó una generación de guion.
- La publicación social, sincronización en nube, autenticación central y almacenamiento D1/R2 aún no están implementados.


## Estado de construcción (30 nov 2026)
### Implementado en la rama `architecture/adk-studio-v1`
- Esquema D1 inicial para usuarios, sesiones, clientes, prospectos, servicios, cuentas sociales, contenido, recursos, aprobaciones, ideas, campañas, analítica, leads, facturas, pagos, gastos, tareas, IA, notificaciones y auditoría.
- Worker API con bootstrap de administrador de un solo uso, contraseñas PBKDF2, sesiones con token hash, expiración, rate limit de login, CORS por origen y rutas CRUD autenticadas.
- Endpoint de generación Gemini desde backend, asociado al perfil del cliente y guardado en historial.
- Flujo de aprobación humana con historial. Aprobar contenido no publica automáticamente.
- Resumen operativo y endpoints de gestión para clientes, prospectos, servicios, contenido, ideas, resultados, tareas, campañas, oportunidades y finanzas.
- Nueva interfaz `studio/index.html` con acceso de administrador y pantallas de operación.
- Guía de creación de D1 y R2.
- CI de GitHub Actions para validar sintaxis del Worker y del JavaScript del frontend.

### Pendiente antes de tener una instancia operativa
- Crear D1 `adk-media-studio` y R2 `adk-media-studio-assets` en la cuenta Cloudflare del propietario.
- Configurar ID de D1, secretos y desplegar el Worker.
- Aplicar el esquema SQL y crear la primera cuenta administradora.
- Completar migración del prototipo localStorage y conectar la interfaz a la API.
- Completar almacenamiento R2 y gestión de archivos.
- Completar OAuth, cifrado de tokens y adaptadores oficiales Meta/TikTok.
- Completar publicación programada, sincronización de métricas, informes y automatizaciones.

La rama de arquitectura no reemplaza aún el sitio publicado. La versión actual se conserva hasta que la nueva instancia esté configurada y se valide la migración.
