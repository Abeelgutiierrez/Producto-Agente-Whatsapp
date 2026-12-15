# Limitaciones conocidas y hoja de ruta

## Lo que el producto no hace todavía

| Área                | Situación actual                                                                                                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WhatsApp**        | El asistente funciona en la página web. No hay número de WhatsApp conectado. Los mensajes del panel (atención, recordatorios, ofertas, avisos de lista de espera) quedan **registrados como simulados**: no se envían. |
| **Recordatorios**   | No hay envío automático 24 h antes (ni por WhatsApp, SMS ni correo).                                                                                                                                                   |
| **Usuarios**        | Una sola contraseña por negocio; sin usuarios individuales ni roles (recepción / profesional / dueño).                                                                                                                 |
| **Multi-sede**      | Una instalación = un negocio = una sede.                                                                                                                                                                               |
| **Escalado**        | Un único proceso por base de datos (SQLite + límites en memoria).                                                                                                                                                      |
| **Calendarios**     | El cliente descarga un `.ics`; no hay sincronización con Google Calendar u Outlook.                                                                                                                                    |
| **Pagos**           | Sin cobros, señales ni facturación.                                                                                                                                                                                    |
| **Datos sensibles** | No es una historia clínica: no guardar diagnósticos ni datos de salud en las notas.                                                                                                                                    |
| **Zona horaria**    | Fija en Europe/Madrid.                                                                                                                                                                                                 |
| **Legal**           | No incluye textos legales (aviso legal, privacidad, cookies) del negocio: deben añadirse por cliente.                                                                                                                  |

## Hoja de ruta propuesta

### Fase 1 — Comunicaciones reales (prioridad)

- Integración con **WhatsApp Business Platform (Cloud API)**: webhook de entrada para que el asistente conteste en el WhatsApp del negocio, y envío de confirmaciones, recordatorios y avisos con plantillas aprobadas.
- Tarea programada de **recordatorios 24 h antes**.
- Alternativa por **correo** (Resend/SMTP) para negocios sin WhatsApp Business.
- Sustituir los avisos «simulado» del panel por el estado real de envío.

### Fase 2 — Operación

- Usuarios con roles y registro de quién hizo cada cambio.
- Página de política de privacidad y aviso legal configurables.
- Copias automáticas fuera del servidor (S3 compatible).
- Monitorización de errores (p. ej. Sentry) y alertas de salud.

### Fase 3 — Crecimiento

- Esquema normalizado en SQLite o PostgreSQL para negocios grandes.
- Multi-sede y multi-negocio en una sola instalación.
- Sincronización con Google Calendar.
- Pagos y señales (Stripe / Redsys).
- Asistente con IA opcional para preguntas abiertas, manteniendo la disponibilidad y los precios calculados por el sistema.
