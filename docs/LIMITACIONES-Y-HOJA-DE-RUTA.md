# Limitaciones conocidas y hoja de ruta

## Lo que el producto no hace todavía

| Área                | Situación actual                                                                                                                                                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **WhatsApp**        | El agente vive en n8n y se conecta por la API `/api/v1`. Los flujos están en `n8n/`, listos para importar por cliente; falta probarlos en real con las credenciales de cada negocio.                                                                                           |
| **Recordatorios**   | Por WhatsApp a través de n8n (`REMINDER_HOURS`). Sin alternativa por SMS ni correo.                                                                                                                                                                                            |
| **Usuarios**        | Una sola contraseña por negocio; sin usuarios individuales ni roles (recepción / profesional / dueño).                                                                                                                                                                         |
| **Multi-sede**      | Una instalación = un negocio = una sede.                                                                                                                                                                                                                                       |
| **Escalado**        | Un único proceso por base de datos (SQLite + límites en memoria). Cada operación carga el negocio completo: válido para un negocio, no para muchos en una misma base de datos.                                                                                                 |
| **Calendarios**     | El cliente descarga un `.ics`; no hay sincronización con Google Calendar u Outlook.                                                                                                                                                                                            |
| **Pagos**           | Sin cobros, señales ni facturación.                                                                                                                                                                                                                                            |
| **Datos sensibles** | No es una historia clínica: no guardar diagnósticos ni datos de salud en las notas. El archivo de la base de datos no va cifrado en el servidor: la protección depende del servidor (disco cifrado, accesos). Las copias que salen del servidor sí van cifradas (AES-256-GCM). |
| **Zona horaria**    | Fija en Europe/Madrid.                                                                                                                                                                                                                                                         |
| **Legal**           | Incluye acceso, anonimización y plazo de conservación de conversaciones (RGPD). No incluye los textos legales del negocio (aviso legal, privacidad): deben añadirse por cliente.                                                                                               |

## Hoja de ruta propuesta

### Fase 1 — Comunicaciones reales (prioridad)

- ✅ API de integración `/api/v1` para n8n, bandeja de salida con estado de envío y recordatorios (v1.1.0).
- ✅ Mensajes de WhatsApp sin duplicados y estado de entrega y lectura (v2.2.0).
- ✅ Flujos de n8n (agente + bandeja de salida) listos para importar por cliente (v2.3.0), con IA en Groq y gestión de errores (v2.4.0).
- Alternativa por **correo** (Resend/SMTP) para negocios sin WhatsApp Business.
- ✅ Panel: «¿Funciona bien WhatsApp?», con avisos en Hoy y `whatsapp` en `/api/health` (v2.4.0).

### Fase 2 — Operación

- Usuarios con roles y registro de quién hizo cada cambio.
- ✅ Acceso, anonimización y conservación limitada de datos (RGPD, v2.2.0).
- Página de política de privacidad y aviso legal configurables.
- ✅ Copias automáticas, cifradas y fuera del servidor (S3 compatible), con aviso por email (v2.4.0).
- ✅ Importación inicial de pacientes y citas desde CSV, con vista previa y sin duplicados (KAN-8, sin publicar).
- Monitorización de errores (p. ej. Sentry). Las alertas de salud ya se pueden montar con `/api/health` (`backups` y `whatsapp`) y un monitor externo.

### Fase 3 — Crecimiento

- ✅ Esquema normalizado en SQLite (v2.1.0). PostgreSQL solo si se pasa a muchos negocios en una base de datos.
- Multi-sede y multi-negocio en una sola instalación.
- Sincronización continua con Google Calendar u otro programa de agenda (descartada para el piloto: la agenda buena es la del panel; ver KAN-8).
- Pagos y señales (Stripe / Redsys).
- ✅ Agente de n8n con IA para preguntas abiertas, con la disponibilidad y los precios calculados por el sistema (v2.3.0). Falta afinarlo con conversaciones reales (KAN-13).
