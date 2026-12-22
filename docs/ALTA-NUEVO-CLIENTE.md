# Alta de un negocio nuevo

Checklist para implantar ANAX Reservas en un cliente. Cada negocio tiene **su propia instalación** (su contenedor, su volumen de datos y su dominio).

## 1. Antes de instalar: datos que hay que pedir

- [ ] Nombre comercial, lema corto, dirección y teléfono de contacto.
- [ ] Color de marca (opcional).
- [ ] **Servicios:** nombre, descripción breve, duración (min) y precio.
- [ ] **Equipo:** nombre y rol de cada profesional, y qué servicios hace cada uno.
- [ ] **Horario semanal** de cada profesional (incluidas pausas de mediodía).
- [ ] **Vacaciones y festivos** ya conocidos.
- [ ] **Reglas:** antelación mínima para reservar, hasta cuántos días se puede reservar, margen entre citas y plazo para cambiar o cancelar.
- [ ] Textos de confirmación y recordatorio (si quieren cambiar los de serie).
- [ ] Dominio o subdominio donde irá (p. ej. `reservas.minegocio.es`). Si no tiene, vale el de Easypanel (ver [DESPLIEGUE.md](DESPLIEGUE.md)).
- [ ] **Pacientes y citas futuras** de su programa actual, exportados a CSV o Excel (ver [IMPORTAR-PACIENTES.md](IMPORTAR-PACIENTES.md)). Son datos personales: por el gestor de contraseñas o en mano, nunca por WhatsApp ni correo sin cifrar.

## 2. Instalar

Sigue [DESPLIEGUE.md](DESPLIEGUE.md). Variables mínimas:

```env
PANEL_PASSWORD=<contraseña larga y única para este cliente>
SESSION_SECRET=<64 caracteres aleatorios>
BUSINESS_NAME=<nombre del negocio>
BUSINESS_SECTOR=clinica | taller | peluqueria | otro
```

Genera el secreto con:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

> Para enseñar el panel al cliente antes de configurarlo puedes arrancar con `SAMPLE_DATA=true`. Después, en **Configuración → Datos**, usa **Vaciar agenda** antes de empezar a trabajar de verdad.

## 3. Configurar (en `/panel` → Configuración)

- [ ] **Tu negocio:** nombre, lema, dirección, teléfono y color.
- [ ] **Servicios:** crear/editar/desactivar; duración y precio reales.
- [ ] **Equipo:** profesionales y servicios que hace cada uno.
- [ ] **Equipo y horarios:** horario semanal de cada profesional.
- [ ] **Bloqueos:** vacaciones, festivos y formaciones.
- [ ] **Reservas:** antelación, ventana de reserva, margen y plazo de cancelación.
- [ ] **Mensajes:** textos de confirmación y recordatorio.
- [ ] Guardar configuración.
- [ ] **Importar pacientes y citas** (Configuración → Importar pacientes y citas), después de tener servicios, equipo y horarios. Revisa la vista previa y las filas que no entran. Borra el archivo cuando termine.

## 4. Comprobar

- [ ] Con n8n conectado ([API-N8N.md](API-N8N.md)), escribir al WhatsApp del negocio y reservar una cita.
- [ ] Ver que aparece en el panel (aviso «Nueva reserva online») y su conversación en **Conversaciones**.
- [ ] Pedir por WhatsApp hablar con una persona: la conversación queda escalada; responder desde el panel y comprobar que llega al WhatsApp.
- [ ] Cambiar y cancelar la cita por WhatsApp.
- [ ] Crear una cita desde **Nueva cita** (recepción) y comprobar que llega la confirmación por WhatsApp.
- [ ] Borrar las citas de prueba (cancelar) o **Vaciar agenda** si eran todas de prueba.
- [ ] `https://<dominio>/api/health` responde `{"status":"ok"}` y, tras las pruebas de WhatsApp, `"whatsapp":"ok"`.
- [ ] Informes → «¿Funciona bien WhatsApp?» muestra las conversaciones de prueba, y los mensajes enviados aparecen como entregados.
- [ ] Copias de seguridad: bucket y clave de acceso propios del negocio, `BACKUP_ENCRYPTION_KEY` generada y **guardada en el gestor de contraseñas**, y el panel muestra «Copias al día, cifradas y en la nube» (ver [COPIAS-DE-SEGURIDAD.md](COPIAS-DE-SEGURIDAD.md)).
- [ ] Comprobación en Healthchecks.io y `BACKUP_PING_URL` configurada: el panel muestra «Aviso si fallan: por email».
- [ ] Huella de la clave (panel → Cifrado) anotada en el gestor de contraseñas junto a la clave.
- [ ] `node scripts/restore.mjs --comprobar ultima` en la consola del servicio abre la copia de la nube.

## 5. Entregar

- [ ] Número de WhatsApp del negocio para sus clientes (web, ficha de Google, bio de Instagram, QR en el mostrador).
- [ ] Acceso al panel (`/panel`) y contraseña, por un canal seguro.
- [ ] Explicar: Hoy, Agenda (crear en un hueco, arrastrar para mover), Conversaciones escaladas, Clientes e Informes.
- [ ] Dejar claro qué **no** hace todavía (ver [LIMITACIONES-Y-HOJA-DE-RUTA.md](LIMITACIONES-Y-HOJA-DE-RUTA.md)), en especial que los mensajes del panel solo salen por WhatsApp si n8n está conectado.
- [ ] Registrar la instalación (cliente, dominio, versión desplegada, fecha) en vuestro inventario interno.
