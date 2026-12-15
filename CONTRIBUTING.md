# Cómo trabajar en este repositorio

## Ramas y versiones

- `main` es siempre desplegable: todo lo que entra pasa la CI.
- Trabaja en ramas cortas: `feat/…`, `fix/…`, `docs/…`, `chore/…`, y abre un pull request.
- Versionado [SemVer](https://semver.org/lang/es/): `MAJOR.MINOR.PATCH`.
  - **PATCH:** correcciones sin cambios de configuración.
  - **MINOR:** funciones nuevas compatibles (puede añadir variables opcionales).
  - **MAJOR:** cambios que requieren pasos manuales al actualizar una instalación.
- Al publicar: actualiza `CHANGELOG.md` y `package.json`, y crea la etiqueta `vX.Y.Z`. Las instalaciones de clientes pueden fijarse a una etiqueta.

## Antes de abrir un pull request

```powershell
npm run check        # lint + tipos + pruebas unitarias
npm run test:e2e     # si tocas la página de reservas o el panel
npm run build
```

## Convenciones

- Interfaz, mensajes y documentación en **español**.
- Las reglas de negocio van en `src/domain` (funciones puras, validación con Zod) y se prueban en `tests/`.
- Lo que hace E/S (SQLite, cookies, variables de entorno) va en `src/server`.
- Cambios de esquema: nueva migración en `src/server/migrations` (nunca editar una publicada).
- Nada de datos reales de clientes en el repositorio, pruebas, capturas ni incidencias.
- Formato con Prettier (`npm run format`).

## Relación con la demo

La demo comercial vive en el repositorio `Agente-Whatsapp`. Las mejoras de producto se hacen aquí; si una mejora debe verse también en la demo, se lleva allí después de forma explícita.
