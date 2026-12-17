-- Esquema normalizado: una tabla por entidad del negocio.
--
-- Sustituye a `business_state` (todo el negocio en un JSON). Los datos de una
-- instalación anterior se importan al arrancar (src/server/repository.ts) y la
-- tabla antigua se conserva como `business_state_legacy`.
--
-- Convenciones:
--   · Fechas y horas: texto ISO 8601 en UTC (2026-09-08T15:00:00.000Z).
--   · Importes: céntimos de euro (INTEGER).
--   · Booleanos: INTEGER 0/1.
--   · `position`: orden en el que el panel muestra la lista.
--   · Claves foráneas diferidas: se comprueban al confirmar la transacción.

-- ── Negocio ─────────────────────────────────────────────────────────────────

CREATE TABLE business (
  singleton            INTEGER PRIMARY KEY CHECK (singleton = 1),
  id                   TEXT    NOT NULL,
  name                 TEXT    NOT NULL,
  tagline              TEXT    NOT NULL DEFAULT '',
  address              TEXT    NOT NULL DEFAULT '',
  phone                TEXT    NOT NULL DEFAULT '',
  primary_color        TEXT    NOT NULL,
  timezone             TEXT    NOT NULL DEFAULT 'Europe/Madrid',
  min_notice_hours     INTEGER NOT NULL CHECK (min_notice_hours >= 0),
  max_advance_days     INTEGER NOT NULL CHECK (max_advance_days >= 1),
  buffer_minutes       INTEGER NOT NULL CHECK (buffer_minutes >= 0),
  slot_step_minutes    INTEGER NOT NULL CHECK (slot_step_minutes >= 1),
  cancellation_hours   INTEGER NOT NULL CHECK (cancellation_hours >= 0),
  confirmation_text    TEXT    NOT NULL,
  reminder_text        TEXT    NOT NULL,
  version              INTEGER NOT NULL DEFAULT 1
);

-- Datos de la instalación: revisión (para el sondeo del panel), sector, etc.
CREATE TABLE meta (
  singleton     INTEGER PRIMARY KEY CHECK (singleton = 1),
  id            TEXT    NOT NULL,
  revision      INTEGER NOT NULL DEFAULT 1,
  sector        TEXT CHECK (sector IN ('clinica', 'taller', 'peluqueria', 'otro')),
  onboarded     INTEGER CHECK (onboarded IN (0, 1)),
  empty         INTEGER CHECK (empty IN (0, 1)),
  seed_version  INTEGER,
  updated_at    TEXT    NOT NULL
);

-- ── Catálogo, equipo y horarios ─────────────────────────────────────────────

CREATE TABLE services (
  id            TEXT    PRIMARY KEY,
  position      INTEGER NOT NULL,
  name          TEXT    NOT NULL,
  description   TEXT    NOT NULL DEFAULT '',
  duration_min  INTEGER NOT NULL CHECK (duration_min > 0),
  price_cents   INTEGER NOT NULL CHECK (price_cents >= 0),
  active        INTEGER NOT NULL CHECK (active IN (0, 1)),
  color         TEXT    NOT NULL
);

CREATE TABLE professionals (
  id        TEXT    PRIMARY KEY,
  position  INTEGER NOT NULL,
  name      TEXT    NOT NULL,
  role      TEXT    NOT NULL DEFAULT '',
  active    INTEGER NOT NULL CHECK (active IN (0, 1)),
  color     TEXT    NOT NULL
);

-- Qué profesional hace cada servicio.
CREATE TABLE service_professionals (
  id               TEXT    PRIMARY KEY,
  position         INTEGER NOT NULL,
  service_id       TEXT    NOT NULL REFERENCES services (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  professional_id  TEXT    NOT NULL REFERENCES professionals (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  UNIQUE (service_id, professional_id)
);

-- Horario semanal de cada profesional (weekday: 0 = domingo … 6 = sábado).
CREATE TABLE schedules (
  id               TEXT    PRIMARY KEY,
  position         INTEGER NOT NULL,
  professional_id  TEXT    NOT NULL REFERENCES professionals (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  weekday          INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time       TEXT    NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time         TEXT    NOT NULL CHECK (end_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  CHECK (start_time < end_time)
);
CREATE INDEX schedules_professional ON schedules (professional_id, weekday);

-- Vacaciones, festivos y cierres (professional_id NULL = todo el negocio).
CREATE TABLE blocks (
  id               TEXT    PRIMARY KEY,
  position         INTEGER NOT NULL,
  professional_id  TEXT    REFERENCES professionals (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  start_at         TEXT    NOT NULL,
  end_at           TEXT    NOT NULL,
  reason           TEXT    NOT NULL DEFAULT '',
  CHECK (start_at < end_at)
);
CREATE INDEX blocks_range ON blocks (start_at, end_at);

-- ── Clientes y citas ────────────────────────────────────────────────────────

CREATE TABLE clients (
  id                     TEXT    PRIMARY KEY,
  position               INTEGER NOT NULL,
  name                   TEXT    NOT NULL,
  phone                  TEXT    NOT NULL,
  email                  TEXT    NOT NULL DEFAULT '',
  privacy_consent        INTEGER NOT NULL CHECK (privacy_consent IN (0, 1)),
  communication_consent  INTEGER NOT NULL CHECK (communication_consent IN (0, 1)),
  notes                  TEXT    NOT NULL DEFAULT '',
  created_at             TEXT    NOT NULL
);
CREATE INDEX clients_phone ON clients (phone);

CREATE TABLE bookings (
  id                  TEXT    PRIMARY KEY,
  position            INTEGER NOT NULL,
  code                TEXT    NOT NULL UNIQUE,
  client_id           TEXT    NOT NULL REFERENCES clients (id) DEFERRABLE INITIALLY DEFERRED,
  service_id          TEXT    NOT NULL REFERENCES services (id) DEFERRABLE INITIALLY DEFERRED,
  professional_id     TEXT    NOT NULL REFERENCES professionals (id) DEFERRABLE INITIALLY DEFERRED,
  -- Nombre, duración y precio acordados al reservar (no cambian si luego se edita el servicio).
  service_name        TEXT    NOT NULL,
  start_at            TEXT    NOT NULL,
  end_at              TEXT    NOT NULL,
  duration_min        INTEGER NOT NULL CHECK (duration_min > 0),
  price_cents         INTEGER NOT NULL CHECK (price_cents >= 0),
  buffer_minutes      INTEGER NOT NULL CHECK (buffer_minutes >= 0),
  status              TEXT    NOT NULL CHECK (status IN ('pendiente', 'confirmada', 'atendida', 'cancelada', 'no presentada')),
  source              TEXT    NOT NULL CHECK (source IN ('WhatsApp', 'teléfono', 'presencial', 'web')),
  customer_note       TEXT    NOT NULL DEFAULT '',
  internal_note       TEXT    NOT NULL DEFAULT '',
  created_at          TEXT    NOT NULL,
  version             INTEGER NOT NULL DEFAULT 1,
  reminder_queued_at  TEXT,
  CHECK (start_at < end_at)
);
CREATE INDEX bookings_start ON bookings (start_at);
CREATE INDEX bookings_professional_start ON bookings (professional_id, start_at);
CREATE INDEX bookings_client ON bookings (client_id);
CREATE INDEX bookings_status ON bookings (status, start_at);

-- Historial de cambios de cada cita.
CREATE TABLE booking_events (
  id          TEXT    PRIMARY KEY,
  position    INTEGER NOT NULL,
  booking_id  TEXT    NOT NULL REFERENCES bookings (id) DEFERRABLE INITIALLY DEFERRED,
  at          TEXT    NOT NULL,
  action      TEXT    NOT NULL,
  actor       TEXT    NOT NULL,
  before      TEXT    NOT NULL DEFAULT '',
  after       TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX booking_events_booking ON booking_events (booking_id, at);

-- Claves de idempotencia: repetir una petición devuelve la misma cita.
CREATE TABLE operations (
  id           TEXT    PRIMARY KEY,
  position     INTEGER NOT NULL,
  booking_id   TEXT    NOT NULL REFERENCES bookings (id) DEFERRABLE INITIALLY DEFERRED,
  fingerprint  TEXT    NOT NULL
);

-- Mensajes enviados (o simulados) a clientes desde el panel.
CREATE TABLE messages (
  id          TEXT    PRIMARY KEY,
  position    INTEGER NOT NULL,
  booking_id  TEXT    REFERENCES bookings (id) DEFERRABLE INITIALLY DEFERRED,
  client_id   TEXT    REFERENCES clients (id) DEFERRABLE INITIALLY DEFERRED,
  at          TEXT    NOT NULL,
  kind        TEXT    NOT NULL,
  text        TEXT    NOT NULL,
  status      TEXT    NOT NULL
);
CREATE INDEX messages_client ON messages (client_id, at);

CREATE TABLE waitlist (
  id           TEXT    PRIMARY KEY,
  position     INTEGER NOT NULL,
  client_id    TEXT    NOT NULL REFERENCES clients (id) DEFERRABLE INITIALLY DEFERRED,
  service_id   TEXT    NOT NULL REFERENCES services (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  created_at   TEXT    NOT NULL,
  notified_at  TEXT
);
CREATE INDEX waitlist_service ON waitlist (service_id);

-- ── Conversaciones de WhatsApp ──────────────────────────────────────────────

CREATE TABLE conversations (
  id             TEXT    PRIMARY KEY,
  position       INTEGER NOT NULL,
  client_id      TEXT    NOT NULL REFERENCES clients (id) DEFERRABLE INITIALLY DEFERRED,
  booking_id     TEXT    REFERENCES bookings (id) DEFERRABLE INITIALLY DEFERRED,
  status         TEXT    NOT NULL CHECK (status IN ('reservada', 'cambio', 'cancelacion', 'consulta', 'escalada', 'resuelta')),
  started_at     TEXT    NOT NULL,
  updated_at     TEXT    NOT NULL,
  outside_hours  INTEGER NOT NULL CHECK (outside_hours IN (0, 1)),
  taken_over     INTEGER NOT NULL CHECK (taken_over IN (0, 1)),
  escalated      INTEGER CHECK (escalated IN (0, 1))
);
CREATE INDEX conversations_client ON conversations (client_id, updated_at);
CREATE INDEX conversations_status ON conversations (status, updated_at);

CREATE TABLE conversation_messages (
  conversation_id  TEXT    NOT NULL REFERENCES conversations (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  position         INTEGER NOT NULL,
  sender           TEXT    NOT NULL CHECK (sender IN ('cliente', 'agente', 'negocio')),
  text             TEXT    NOT NULL,
  at               TEXT    NOT NULL,
  PRIMARY KEY (conversation_id, position)
) WITHOUT ROWID;

-- Bandeja de salida: mensajes que n8n debe enviar por WhatsApp.
CREATE TABLE outbox (
  id               TEXT    PRIMARY KEY,
  position         INTEGER NOT NULL,
  client_id        TEXT    NOT NULL REFERENCES clients (id) DEFERRABLE INITIALLY DEFERRED,
  phone            TEXT    NOT NULL,
  name             TEXT    NOT NULL,
  text             TEXT    NOT NULL,
  kind             TEXT    NOT NULL,
  booking_id       TEXT    REFERENCES bookings (id) DEFERRABLE INITIALLY DEFERRED,
  conversation_id  TEXT    REFERENCES conversations (id) DEFERRABLE INITIALLY DEFERRED,
  message_id       TEXT    REFERENCES messages (id) DEFERRABLE INITIALLY DEFERRED,
  created_at       TEXT    NOT NULL,
  status           TEXT    NOT NULL CHECK (status IN ('pendiente', 'enviado', 'error')),
  attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  sent_at          TEXT,
  error            TEXT
);
CREATE INDEX outbox_pending ON outbox (status, created_at);
