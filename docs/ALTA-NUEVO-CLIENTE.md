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
- [ ] Dominio o subdominio donde irá (p. ej. `reservas.minegocio.es`).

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

## 4. Comprobar

- [ ] Desde el móvil, abrir la página pública y reservar por el chat.
- [ ] Reservar también con el formulario y descargar el `.ics`.
- [ ] Ver que ambas reservas aparecen en el panel (aviso «Nueva reserva online»).
- [ ] Consultar y cancelar una de ellas con localizador + teléfono.
- [ ] Probar «Hablar con una persona» y verla en **Conversaciones**.
- [ ] Borrar las citas de prueba (cancelar) o **Vaciar agenda** si eran todas de prueba.
- [ ] `https://<dominio>/api/health` responde `{"status":"ok"}`.
- [ ] Copia de seguridad programada y probada (ver [DESPLIEGUE.md](DESPLIEGUE.md#copias-de-seguridad)).

## 5. Entregar

- [ ] Enlace público para clientes: web, ficha de Google, bio de Instagram, firma de correo, QR en el mostrador.
- [ ] Acceso al panel (`/panel`) y contraseña, por un canal seguro (no por el mismo chat que el enlace).
- [ ] Explicar: Hoy, Agenda (crear en un hueco, arrastrar para mover), Conversaciones escaladas, Clientes e Informes.
- [ ] Dejar claro qué **no** hace todavía (ver [LIMITACIONES-Y-HOJA-DE-RUTA.md](LIMITACIONES-Y-HOJA-DE-RUTA.md)), en especial que los mensajes de WhatsApp desde el panel aún no se envían.
- [ ] Registrar la instalación (cliente, dominio, versión desplegada, fecha) en vuestro inventario interno.
