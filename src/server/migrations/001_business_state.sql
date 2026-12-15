-- Estado del negocio: una única fila con el JSON completo (servicios, equipo,
-- horarios, clientes, citas, conversaciones…). Ver src/domain/types.ts.
CREATE TABLE IF NOT EXISTS business_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  state TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
