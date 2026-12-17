-- 2.2.0 · Identificadores de WhatsApp, estado de entrega y anonimización (RGPD).
--
-- Solo se añaden columnas e índices: los datos existentes no cambian.

-- Id del mensaje de WhatsApp (wamid) de cada mensaje recibido. Si n8n reenvía
-- el mismo mensaje, el índice único impide guardarlo dos veces.
ALTER TABLE conversation_messages ADD COLUMN wa_id TEXT;
CREATE UNIQUE INDEX conversation_messages_wa_id
  ON conversation_messages (wa_id) WHERE wa_id IS NOT NULL;

-- Id que devuelve WhatsApp al enviar y confirmaciones de entrega y lectura.
ALTER TABLE outbox ADD COLUMN wa_id TEXT;
ALTER TABLE outbox ADD COLUMN delivered_at TEXT;
ALTER TABLE outbox ADD COLUMN read_at TEXT;
CREATE UNIQUE INDEX outbox_wa_id ON outbox (wa_id) WHERE wa_id IS NOT NULL;

-- Fecha en que se anonimizaron los datos personales del cliente.
ALTER TABLE clients ADD COLUMN anonymized_at TEXT;
