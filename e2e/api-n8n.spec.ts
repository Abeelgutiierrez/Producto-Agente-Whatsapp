import { test, expect, loadSample, login, N8N as KEY } from "./fixtures";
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
    data: { estado: "enviado", whatsappId: "wamid.e2e-salida" },
  });
  expect(await ack.json()).toMatchObject({
    estado: "enviado",
    whatsappId: "wamid.e2e-salida",
  });
  // WhatsApp avisa después de que se ha entregado y leído.
  const leido = await request.post("/api/v1/salida/estado", {
    headers: KEY,
    data: { whatsappId: "wamid.e2e-salida", estado: "leido" },
  });
  expect(leido.status()).toBe(200);
  expect((await leido.json()).leido).toBeTruthy();
  const despues = await (
    await request.get("/api/v1/salida", { headers: KEY })
  ).json();
  expect(
    despues.mensajes.some((m: { id: string }) => m.id === mensaje.id),
  ).toBe(false);

  // Ahora una persona lleva la conversación: el agente debe callar.
  const gracias = {
    telefono: PHONE,
    mensajes: [{ de: "cliente", texto: "Gracias", id: "wamid.e2e-gracias" }],
  };
  const seguimiento = await (
    await request.post("/api/v1/mensajes", { headers: KEY, data: gracias })
  ).json();
  expect(seguimiento.atendidaPorPersona).toBe(true);
  expect(seguimiento.nuevos).toBe(1);
  // n8n reintenta el mismo mensaje: no se duplica.
  const reintento = await (
    await request.post("/api/v1/mensajes", { headers: KEY, data: gracias })
  ).json();
  expect(reintento).toMatchObject({ nuevos: 0, duplicados: 1 });

  const cancelada = await request.post(
    `/api/v1/citas/${cita.codigo}/cancelar`,
    { headers: KEY, data: { telefono: PHONE } },
  );
  expect((await cancelada.json()).estado).toBe("cancelada");
});

test("una reserva del agente de WhatsApp aparece al momento en el panel", async ({
  page,
  request,
}) => {
  await loadSample(request);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/panel");
  await expect(
    page.getByRole("heading", { name: "Hoy", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  const dias = await (
    await request.get("/api/v1/disponibilidad?servicio=fisio&dias=7", {
      headers: KEY,
    })
  ).json();
  const dia = dias.find(
    (d: { horas: string[] }, i: number) => i >= 1 && d.horas.length,
  );
  const r = await request.post("/api/v1/citas", {
    headers: KEY,
    data: {
      servicio: "fisio",
      fecha: dia.fecha,
      hora: dia.horas[0],
      nombre: "Iker WhatsApp",
      telefono: "34622333444",
      conversacion: [
        { de: "cliente", texto: "¿Tenéis fisio mañana?" },
        { de: "agente", texto: `Sí, a las ${dia.horas[0]}. ¿Te la reservo?` },
        { de: "cliente", texto: "Sí, a nombre de Iker" },
      ],
    },
  });
  expect(r.status()).toBe(201);
  // El panel consulta cambios cada pocos segundos y avisa de la reserva.
  await expect(page.getByText("Nueva reserva online")).toBeVisible({
    timeout: 15000,
  });
  await page
    .getByRole("button", { name: "Conversaciones", exact: true })
    .click();
  await expect(page.getByText("Iker WhatsApp").first()).toBeVisible();
});
