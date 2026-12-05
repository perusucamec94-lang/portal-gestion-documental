# Portal de Gestión Documental

Aplicación independiente para registrar y consultar archivos PDF originales. No es un portal gubernamental ni valida por sí misma la autenticidad de documentos ante una entidad emisora.

## Incluye
- Consulta pública por DNI o número de documento.
- Panel administrativo con JWT.
- Carga de PDF original y fotografía opcional.
- Extracción inicial de texto y campos frecuentes desde PDF con texto seleccionable.
- Búsqueda por DNI, número principal y otros identificadores asociados.
- Edición de metadatos y reemplazo del PDF/fotografía desde el panel.
- Almacenamiento de archivos en MongoDB GridFS.
- QR que abre el PDF original almacenado.
- Interfaz responsive en español.
- Preparación para Vercel.

## Requisitos
- Node.js 20 o superior.
- Cuenta MongoDB Atlas.
- Proyecto Vercel.

## Instalación local
1. Descomprime el ZIP.
2. Abre una terminal dentro de la carpeta.
3. Ejecuta `npm install`.
4. Copia `.env.example` como `.env`.
5. Completa `MONGODB_URI`, `JWT_SECRET`, `ADMIN_EMAIL` y `ADMIN_PASSWORD_HASH`.
6. Genera el hash de la contraseña administrativa:

   ```bash
   node -e "const b=require('bcryptjs'); console.log(b.hashSync('TU_CONTRASEÑA_LARGA', 12))"
   ```

7. Ejecuta `npm run dev` para la interfaz. Para la API local, ejecuta `npm start` en otra terminal.
8. Abre `http://localhost:5173`.

## Despliegue en Vercel
1. Sube el proyecto a un repositorio privado de GitHub.
2. Importa ese repositorio en Vercel.
3. Configura las variables de entorno:
   - `MONGODB_URI`
   - `JWT_SECRET`
   - `ADMIN_EMAIL`
   - `ADMIN_PASSWORD_HASH`
   - `VITE_PORTAL_TITLE` (opcional)
4. Despliega.

## MongoDB Atlas
Crea una base de datos y permite conexiones desde Vercel. Vercel no utiliza la IP de tu computadora. Para una prueba inicial puede agregarse `0.0.0.0/0` en Network Access (después de rotar credenciales expuestas y usar una contraseña fuerte); esto permite conexiones desde cualquier IP. Para producción, restringe el acceso mediante IPs de salida estáticas cuando estén disponibles.

## Seguridad y operación
- Cambia cualquier secreto de ejemplo antes de publicar.
- No compartas el usuario de MongoDB ni el JWT secret.
- Utiliza HTTPS.
- Limita el acceso administrativo y revisa periódicamente los registros.
- Configura copias de seguridad de MongoDB.
- El endpoint público de búsqueda solo devuelve metadatos básicos; evalúa si esos datos pueden publicarse legalmente antes de cargar información personal.
- Los PDF se conservan como archivos cargados; el sistema no modifica ni certifica su contenido.
- Los PDF escaneados como imagen requieren OCR; esta versión avisa cuando no encuentra texto seleccionable. Los datos extraídos siempre deben revisarse antes de registrar.
- El QR abre el archivo almacenado en este portal. No equivale a una validación oficial de la entidad emisora.

## Límites actuales
- Archivos: 12 MB por PDF o imagen.
- Se guardan los últimos 200 registros en la vista administrativa.
- La eliminación de un registro elimina también sus archivos asociados.
- La aplicación es una base funcional inicial; antes de producción conviene añadir auditoría, límites de intentos, política de privacidad, retención de datos, controles de acceso más granulares y revisión de seguridad.

## Dominio
En Vercel, asigna un dominio de proyecto disponible que no induzca a pensar que pertenece a una entidad pública si no está administrado por ella. El nombre `*.vercel.app` se configura desde el panel de Vercel.
