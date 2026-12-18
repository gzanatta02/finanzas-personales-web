# Finanzas personales

Una base de código para GitHub Pages y Android. Incluye cuentas en pesos, sueldos, ingresos extra, tarjetas, cuotas, proyección mensual y metas. El portal usa Supabase para iniciar sesión y guardar los datos.

Cada cuenta tiene un espacio personal. Se pueden crear espacios compartidos aparte. El dueño registra invitaciones, que aparecen en el portal cuando la otra persona entra con el correo invitado. Los integrantes aceptados pueden editar el presupuesto y las metas de ese espacio. La administración de la app permite ver usuarios, suspender su acceso y enviar enlaces para recuperar contraseñas.

## Configurar Supabase

1. En un proyecto nuevo, ejecutar `supabase/migrations/202612180001_finanzas.sql` en **SQL Editor**.
2. En **Authentication**, habilitar registro por correo y contraseña y mantener activa la confirmación de correo. En **URL Configuration**, registrar la URL HTTPS real de GitHub Pages como **Site URL** y agregar la misma URL, con la barra final, a **Redirect URLs**. Los enlaces que se piden desde Android también vuelven a la web.
3. Configurar un servidor SMTP para confirmaciones y recuperación de usuarios externos al equipo de Supabase. Las invitaciones a espacios se muestran dentro del portal.
4. Una vez confirmado el correo de la cuenta administradora, asignarle el rol desde el SQL Editor. Reemplazar `tu-correo@ejemplo.com` por el correo de esa cuenta.

```sql
insert into finance_private.administrators (user_id)
select id from auth.users
where lower(email) = lower('tu-correo@ejemplo.com')
  and email_confirmed_at is not null
on conflict do nothing;
```

## Publicar la web y generar el APK

1. Subir el contenido de este directorio al repositorio. Incluir `.github/workflows/web-apk.yml`.
2. En **Settings → Secrets and variables → Actions → Variables**, configurar estas variables del repositorio.

   | Variable | Valor |
   | --- | --- |
   | `SUPABASE_URL` | URL HTTPS del proyecto Supabase |
   | `SUPABASE_PUBLISHABLE_KEY` | Clave pública `sb_publishable_…` |
   | `PUBLIC_APP_URL` | URL HTTPS final de Pages, con barra final |

   Las variables se incorporan al frontend. La clave `service_role`, las claves secretas y las contraseñas de base de datos se mantienen fuera del repositorio y el APK.

3. En **Settings → Pages**, elegir **GitHub Actions** como origen. Ejecutar **Actions → Web y APK → Run workflow**. Se puede elegir web, APK o ambos. El APK de prueba se descarga desde el artefacto **finanzas-personales-apk** de la ejecución. No se publica en Google Play.

El APK de prueba usa la firma de depuración del entorno que lo compila. Para distribuir actualizaciones instalables sobre la misma app conviene mantener una clave de firma propia y pasar a una compilación de distribución.

## Pruebas

- `node scripts/build.mjs --demo` genera una copia local que funciona sin Supabase en `dist/index.html`. Usa el almacenamiento del navegador. Los datos de la versión local son independientes de los del portal.
- `node --test scripts/*.test.mjs` verifica los datos aceptados al abrir un espacio compartido y el registro al contado.
- El flujo de GitHub ejecuta además `scripts/test-database.sql` sobre una base PostgreSQL descartable. Verifica el acceso personal, las invitaciones, los permisos administrativos, la suspensión y la detección de guardados simultáneos.
- Antes de cargar datos reales, probar con dos correos de prueba y los dos clientes. Confirmar los correos, iniciar sesión en la web y el APK, guardar un gasto, actualizar la otra sesión y revisar el saldo. Probar que una segunda cuenta solo vea el espacio compartido tras aceptar su invitación, y que la recuperación de contraseña llegue por correo.

El portal vuelve a consultar los datos al recuperar el foco y mientras está abierto. Si dos dispositivos guardan sobre una misma versión del espacio, se muestra el aviso y se recarga la versión del servidor. La edición requiere conexión.
