# Importar pacientes y citas

Para empezar a usar ANAX Reservas con los pacientes y las citas futuras que el negocio ya tiene en su programa anterior o en un Excel (tarea KAN-8). Es una **importación inicial, una sola vez y en un solo sentido**: después, la agenda buena es la del panel. No hay sincronización continua con otros programas.

Panel → **Configuración** → **Importar pacientes y citas** → **Elegir archivo CSV**.

## 1. Preparar el archivo

- Formato **CSV** (en Excel: Archivo → Guardar como → «CSV UTF-8» o «CSV delimitado por punto y coma»). Se aceptan `;`, `,` y tabulador, y la codificación de Windows. Máximo 2 MB y 5.000 filas.
- La primera fila son los nombres de las columnas. El orden da igual y no importan mayúsculas ni tildes.
- Una fila **con fecha y hora** es una cita (y su paciente). Una fila **sin fecha** es solo un paciente.
- El CSV que descarga el propio panel (Clientes / Agenda → **Descargar CSV**) se puede importar tal cual.

| Dato                      | Nombres de columna aceptados                                   | ¿Obligatorio?                |
| ------------------------- | -------------------------------------------------------------- | ---------------------------- |
| Nombre                    | Nombre, Nombre completo, Paciente, Cliente                     | Sí                           |
| Teléfono                  | Teléfono, Móvil, Tel, WhatsApp                                 | Sí (9 a 15 cifras)           |
| Correo                    | Correo, Email, E-mail                                          | No                           |
| Permiso de comunicaciones | Comunicaciones, Acepta comunicaciones (Sí/No)                  | No (por defecto, No)         |
| Fecha de la cita          | Fecha, Día, Fecha cita (`dd/mm/aaaa`, `d/m/aa` o `aaaa-mm-dd`) | Para citas                   |
| Hora de la cita           | Hora, Hora de inicio (`hh:mm`)                                 | Para citas                   |
| Servicio                  | Servicio, Tratamiento, Tipo de cita                            | Para citas (si hay más de 1) |
| Profesional               | Profesional, Fisioterapeuta, Terapeuta                         | No (se elige uno libre)      |
| Estado                    | Estado (las «canceladas» no se importan)                       | No                           |
| Procedencia               | Procedencia, Origen (WhatsApp, teléfono, presencial, web)      | No (por defecto, teléfono)   |
| Notas                     | Notas, Observaciones (van a la nota interna de la cita)        | No                           |

Ejemplo:

```csv
Nombre;Teléfono;Correo;Fecha;Hora;Servicio;Profesional
Ana Pérez;600111222;ana@ejemplo.es;15/01/2027;10:00;Fisioterapia;Laura
Luis Gómez;600333444;;;;;
```

**Antes de importar**, deja configurados los servicios, el equipo y los horarios: el servicio y el profesional se buscan por su nombre, y una cita solo entra si cabe en el horario.

## 2. Qué hace la importación

1. **Vista previa:** al elegir el archivo se ve cuántos pacientes y citas entrarían y qué filas no, con el motivo. Todavía no se guarda nada.
2. Al pulsar **Importar**, primero se hace una **copia de seguridad** (si no se puede hacer, no se importa nada) y después se guarda todo de una vez.
3. **Sin duplicados:** el paciente se reconoce por su **teléfono y su nombre**, como al reservar. Si ya existe, solo se completa lo que le falte (correo y permiso de comunicaciones); nunca se pisa lo que ya tiene. Dos personas con el mismo móvil (una familia) se quedan como pacientes distintos.
4. **Citas:** solo entran las **futuras**. Una cita que ya está en la agenda (mismo paciente, día, hora y servicio) no se repite. Las que caen fuera del horario, en un bloqueo o se solapan con otra se quedan fuera y se explican en el informe.
5. Una fila con algún error no se importa ni a medias.
6. **No se envía ningún mensaje** a los pacientes importados. Las citas importadas sí reciben el **recordatorio** habitual por WhatsApp (`REMINDER_HOURS`).
7. En el historial de cada cita queda «Reserva importada», y en la ficha del paciente, de qué archivo viene.

Se puede corregir el archivo y volver a importarlo: lo que ya entró no se duplica. Las filas con error se pueden descargar en un CSV con su motivo.

## 3. Protección de datos

El archivo contiene datos personales (y, en una clínica, de salud). **No lo envíes por WhatsApp ni lo subas a Jira, Confluence ni al repositorio.** Pásalo por el gestor de contraseñas del equipo o en mano, y bórralo cuando esté importado.

## 4. Técnico

- Lógica: `src/domain/import.ts` (`importData`). Pruebas: `tests/import.test.ts` y `e2e/import.spec.ts`.
- API interna del panel (con sesión): `POST /api/import` con `{ "mode": "preview" | "apply", "fileName": "…", "text": "…" }`. `preview` trabaja sobre una copia del estado; `apply` hace la copia de seguridad y guarda en una sola transacción. Devuelve el informe (`clients`, `bookings`, `errors`) y, al aplicar, el nombre de la copia previa (`backup`).
