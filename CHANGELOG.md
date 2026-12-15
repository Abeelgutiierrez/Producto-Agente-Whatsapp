# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [SemVer](https://semver.org/lang/es/).

## [1.0.0] - 2026-12-15

Primera versión del producto, separada de la demo comercial (`Agente-Whatsapp`).

### Añadido

- Página pública de reservas en `/` con asistente de chat, formulario y gestión de cita.
- Panel del negocio en `/panel` protegido con contraseña (`PANEL_PASSWORD`) y sesión firmada de 30 días.
- Cierre de sesión y protección `401` de toda la API de gestión.
- Límite de peticiones por IP en el acceso, las reservas públicas y la consulta por localizador.
- Almacén de un solo negocio con migraciones SQL versionadas.
- Configuración inicial por variables (`BUSINESS_NAME`, `BUSINESS_SECTOR`, `SAMPLE_DATA`).
- Copias de seguridad: `npm run backup` (SQLite en caliente con rotación) y descarga JSON desde el panel.
- `/api/health`, `HEALTHCHECK` en Docker, `docker-compose.yml` y cabeceras de seguridad.
- «Hablar con una persona» pide nombre y teléfono reales.
- CI en GitHub Actions (lint, tipos, pruebas, build, e2e y Docker), Dependabot y plantillas.
- Documentación: README, alta de cliente, despliegue, arquitectura, limitaciones y hoja de ruta.

### Cambiado respecto a la demo

- Hora real del servidor en lugar del reloj fijo de demostración.
- Agenda vacía de partida; los datos de ejemplo solo con `SAMPLE_DATA=true` o desde Configuración.
- Localizador `RS-XXXXXX`; base de datos `data/reservas.db` (`DATABASE_PATH`).
- «Restablecer demo» sustituido por copia de seguridad y vaciado con confirmación escrita.

### Eliminado

- Landing comercial y landings por sector, `/diagnostico`, `/metricas`, formulario de contacto, analítica de embudo, QR, vídeo, sesiones de demo por visitante, pantalla de elección de sector, vista simultánea y llamadas a la acción comerciales.
