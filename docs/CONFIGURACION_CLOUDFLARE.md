# Preparación de Cloudflare para ADK Media Studio

Esta guía crea los recursos reales que necesita la API. No conecta ni publica en redes sociales.

## 1. Crear la base D1
1. Entra al panel de Cloudflare.
2. Abre **Workers & Pages → D1 SQL Database**.
3. Selecciona **Create database**.
4. Nombre: `adk-media-studio`.
5. Crea la base y copia su **Database ID** (no es una contraseña).

## 2. Crear el almacenamiento R2
1. Abre **R2 Object Storage**.
2. Selecciona **Create bucket**.
3. Nombre: `adk-media-studio-assets`.
4. Mantén el bucket privado; no habilites acceso público.

## 3. Datos que necesitamos para continuar
- El **Database ID** de D1.
- Confirmación de que el bucket R2 se creó.

No compartas contraseñas, API keys, tokens, secretos ni códigos de recuperación en el chat. El Database ID no es una credencial secreta, pero lo usaremos únicamente para completar la configuración del Worker.

## 4. Lo que haremos después
1. Completar `worker/wrangler.toml` con el Database ID.
2. Aplicar `database/schema.sql` a D1.
3. Configurar los bindings D1 y R2.
4. Crear el secreto `BOOTSTRAP_SECRET` directamente en Cloudflare.
5. Desplegar `adk-media-studio-api`.
6. Crear tu usuario administrador mediante el endpoint de configuración de un solo uso.
7. Conectar la nueva interfaz `studio/` al Worker API.

## Seguridad
- Nunca introducir claves de Gemini ni secretos de OAuth en GitHub.
- No hacer público el bucket R2.
- La clave `BOOTSTRAP_SECRET` se introduce únicamente como secreto del Worker y se utiliza para crear la primera cuenta.
- Tras crear la cuenta inicial, rotaremos o retiraremos el secreto de bootstrap.
