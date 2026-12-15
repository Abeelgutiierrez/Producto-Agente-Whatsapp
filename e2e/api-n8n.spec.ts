import { test, expect, loadSample, login } from "./fixtures";

const KEY = { Authorization: "Bearer clave-n8n-pruebas" };
const PHONE = "34611222333";

test("API de n8n: reserva, conversación, respuesta del panel y bandeja", async ({
  request,
}) => {
  await loadSample(request);
  // Sin clave no se puede usar.
  expect((await request.get("/api/v1/negocio")).status()).toBe(401);
  expect(
    (
      await request.get("/api/v1/negocio", {
        headers: { Authorization: "Bearer mala" },
      })
    ).status(),
  ).toBe(401);

  const index = await (await request.get("/api/v1", { headers: KEY })).json();
  expect(index.endpoints.length).toBeGreaterThan(5);

  const negocio = await (
    await request.get("/api/v1/negocio", { headers: KEY })
  ).json();
  expect(negocio.nombre).toBeTruthy();
  const servicio = negocio.servicios[0].id;

  const dias = await (
    await request.get(`/api/v1/disponibilidad?servicio=${servicio}&dias=5`, {
      headers: KEY,
    })
  ).json();
  // A partir de pasado mañana: así se puede cancelar dentro del plazo.
  const dia = dias.find(
    (d: { horas: string[] }, i: number) => i >= 2 && d.horas.length > 1,
  );

  // El agente registra la conversación y después reserva.
  const conv = await request.post("/api/v1/mensajes", {
    headers: KEY,
    data: {
      telefono: PHONE,
      nombre: "Nerea n8n",
      mensajes: [
        { de: "cliente", texto: "Hola, quiero cita" },
        { de: "agente", texto: "¡Claro! Te digo los huecos." },
      ],
    },
  });
  expect(conv.status()).toBe(201);
  const conversacion = await conv.json();

  const reserva = await request.post("/api/v1/citas", {
    headers: KEY,
    data: {
      servicio,
      fecha: dia.fecha,
      hora: dia.horas[1],
      nombre: "Nerea n8n",
      telefono: PHONE,
    },
  });
  expect(reserva.status()).toBe(201);
  const cita = await reserva.json();
  expect(cita.codigo).toMatch(/^RS-/);
  expect(cita.hora).toBe(dia.horas[1]);

  const cliente = await (
    await request.get(`/api/v1/clientes/${PHONE}`, { headers: KEY })
  ).json();
  expect(cliente.citasProximas[0].codigo).toBe(cita.codigo);
  expect(cliente.conversacion.id).toBe(conversacion.id);

  // Error de validación con mensaje claro.
  const mala = await request.post("/api/v1/citas", {
    headers: KEY,
    data: { servicio, nombre: "X" },
  });
  expect(mala.status()).toBe(400);
  expect((await mala.json()).error.codigo).toBe("datos_no_validos");

  // El negocio responde desde el panel → sale por la bandeja.
  await login(request);
  const r = await request.post("/api/admin", {
    data: {
      action: "conversation",
      data: { id: conversacion.id, op: "reply", text: "Te esperamos 😊" },
    },
  });
  expect(r.ok()).toBe(true);
  const salida = await (
    await request.get("/api/v1/salida", { headers: KEY })
  ).json();
  const mensaje = salida.mensajes.find(
    (m: { texto: string }) => m.texto === "Te esperamos 😊",
  );
  expect(mensaje).toMatchObject({
    whatsapp: PHONE,
    tipo: "Respuesta del negocio",
    conversacionId: conversacion.id,
  });
  const ack = await request.post(`/api/v1/salida/${mensaje.id}`, {
    headers: KEY,
    data: { estado: "enviado" },
  });
  expect((await ack.json()).estado).toBe("enviado");
  const despues = await (
    await request.get("/api/v1/salida", { headers: KEY })
  ).json();
  expect(
    despues.mensajes.some((m: { id: string }) => m.id === mensaje.id),
  ).toBe(false);

  // Ahora una persona lleva la conversación: el agente debe callar.
  const seguimiento = await (
    await request.post("/api/v1/mensajes", {
      headers: KEY,
      data: {
        telefono: PHONE,
        mensajes: [{ de: "cliente", texto: "Gracias" }],
      },
    })
  ).json();
  expect(seguimiento.atendidaPorPersona).toBe(true);

  const cancelada = await request.post(
    `/api/v1/citas/${cita.codigo}/cancelar`,
    { headers: KEY, data: { telefono: PHONE } },
  );
  expect((await cancelada.json()).estado).toBe("cancelada");
});
