# Limitaciones conocidas y hoja de ruta

## Lo que el producto no hace todavía

| Área                | Situación actual                                                                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WhatsApp**        | El agente vive en n8n y se conecta por la API `/api/v1`. Falta exportar la plantilla de flujos de n8n lista para importar por cliente.                                                         |
| **Recordatorios**   | Por WhatsApp a través de n8n (`REMINDER_HOURS`). Sin alternativa por SMS ni correo.                                                                                                            |
| **Usuarios**        | Una sola contraseña por negocio; sin usuarios individuales ni roles (recepción / profesional / dueño).                                                                                         |
| **Multi-sede**      | Una instalación = un negocio = una sede.                                                                                                                                                       |
| **Escalado**        | Un único proceso por base de datos (SQLite + límites en memoria). Cada operación carga el negocio completo: válido para un negocio, no para muchos en una misma base de datos.                 |
| **Calendarios**     | El cliente descarga un `.ics`; no hay sincronización con Google Calendar u Outlook.                                                                                                            |
| **Pagos**           | Sin cobros, señales ni facturación.                                                                                                                                                            |
| **Datos sensibles** | No es una historia clínica: no guardar diagnósticos ni datos de salud en las notas. El archivo de la base de datos no va cifrado: la protección depende del servidor (disco cifrado, accesos). |
| **Zona horaria**    | Fija en Europe/Madrid.                                                                                                                                                                         |
| **Legal**           | Incluye acceso, anonimización y plazo de conservación de conversaciones (RGPD). No incluye los textos legales del negocio (aviso legal, privacidad): deben añadirse por cliente.               |

## Hoja de ruta propuesta

### Fase 1 — Comunicaciones reales (prioridad)

- ✅ API de integración `/api/v1` para n8n, bandeja de salida con estado de envío y recordatorios (v1.1.0).
- ✅ Mensajes de WhatsApp sin duplicados y estado de entrega y lectura (v2.2.0).
- Plantilla de flujos de n8n exportada (agente + bandeja) lista para importar por cliente.
- Alternativa por **correo** (Resend/SMTP) para negocios sin WhatsApp Business.
- Panel: indicador de salud de la integración (último contacto de n8n, mensajes con error).

### Fase 2 — Operación

- Usuarios con roles y registro de quién hizo cada cambio.
- ✅ Acceso, anonimización y conservación limitada de datos (RGPD, v2.2.0).
- Página de política de privacidad y aviso legal configurables.
- Copias automáticas fuera del servidor (S3 compatible).
- Monitorización de errores (p. ej. Sentry) y alertas de salud.

### Fase 3 — Crecimiento

- Esquema normalizado en SQLite o PostgreSQL para negocios grandes.
- Multi-sede y multi-negocio en una sola instalación.
- Sincronización con Google Calendar.
- Pagos y señales (Stripe / Redsys).
- Plantilla del agente de n8n con IA para preguntas abiertas, manteniendo la disponibilidad y los precios calculados por el sistema.
