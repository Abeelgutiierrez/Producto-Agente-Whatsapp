# Seguridad

## Informar de un problema

No abras una incidencia pública. Escribe al equipo de ANAX por el canal privado habitual indicando la versión, la instalación afectada (sin datos personales) y cómo reproducirlo. Responderemos en un plazo de 72 horas laborables.

## Buenas prácticas en cada instalación

- `PANEL_PASSWORD` larga y **distinta para cada cliente**; entrégala por un canal seguro.
- `SESSION_SECRET` aleatorio de al menos 32 bytes.
- Siempre con **HTTPS**.
- Copias de seguridad diarias y copia fuera del servidor.
- Mantén la instalación actualizada (Dependabot abre PR mensuales de dependencias).
- No guardes datos de salud ni información sensible en las notas de clientes o citas.
- Nunca subas archivos `.env` ni bases de datos (`*.db`) al repositorio: están en `.gitignore`.

Detalles técnicos de autenticación, límites y validación en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md#seguridad).
