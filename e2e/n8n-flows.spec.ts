/**
 * Ejecuta los nodos de los flujos de n8n (n8n/*.json) contra la API real:
 * evalúa sus expresiones y su código como lo haría n8n, simulando solo
 * WhatsApp, Redis y la IA. Si la API cambia y los flujos no, esto falla.
 */
import { readFileSync } from "node:fs";
import type { APIRequestContext } from "@playwright/test";
import { test, expect, loadSample, login, N8N as KEY } from "./fixtures";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Node = { name: string; type: string; parameters: Json };

const load = (file: string) =>
  JSON.parse(readFileSync(`n8n/${file}`, "utf8")) as { nodes: Node[] };

/** Contexto de una ejecución: salida de cada nodo y valores de la IA. */
class Run {
  out: Record<string, Json[]> = {};
  ai: Record<string, unknown> = {};
  constructor(
    private nodes: Node[],
    private request: APIRequestContext,
  ) {}

  node(name: string) {
    const n = this.nodes.find((x) => x.name === name);
    if (!n) throw new Error(`No existe el nodo ${name}`);
    return n;
  }

  private scope(json: Json) {
    const $ = (name: string) => {
      const items = this.out[name];
      if (!items) throw new Error(`${name} no se ha ejecutado`);
      return {
        first: () => ({ json: items[0] }),
        item: { json: items[0] },
        all: () => items.map((j) => ({ json: j })),
      };
    };
    const $fromAI = (key: string) => {
      if (!(key in this.ai)) throw new Error(`La IA no ha dado ${key}`);
      return this.ai[key];
    };
    return { $json: json, $, $fromAI };
  }

  /** Evalúa un parámetro de n8n (`=texto {{ expresión }}`). */
  eval(value: unknown, json: Json = {}): unknown {
    if (typeof value !== "string" || !value.startsWith("=")) return value;
    const s = this.scope(json);
    const run = (expr: string) =>
      new Function("$json", "$", "$fromAI", `return (${expr});`)(
        s.$json,
        s.$,
        s.$fromAI,
      );
    const tpl = value.slice(1);
    const whole = tpl.match(/^\{\{([\s\S]*)\}\}$/);
    if (whole && !whole[1].includes("}}")) return run(whole[1]);
    return tpl.replace(/\{\{([\s\S]*?)\}\}/g, (_, expr) => String(run(expr)));
  }

  set(name: string, json: Json) {
    const p = this.node(name).parameters;
    const fields = Object.fromEntries(
      p.assignments.assignments.map((a: Json) => {
        const v = this.eval(a.value, json);
        return [
          a.name,
          a.type === "number"
            ? Number(v)
            : a.type === "boolean"
              ? v === true || v === "true"
              : v,
        ];
      }),
    );
    return (this.out[name] = [
      p.includeOtherFields ? { ...json, ...fields } : fields,
    ]);
  }

  code(name: string, input: Json[]) {
    const s = this.scope({});
    const $input = {
      first: () => ({ json: input[0] }),
      all: () => input.map((json) => ({ json })),
      item: { json: input[0] },
    };
    const result = new Function(
      "$",
      "$input",
      this.node(name).parameters.jsCode,
    )(s.$, $input) as { json: Json }[];
    return (this.out[name] = result.map((r) => r.json));
  }

  /** Nodo HTTP (o herramienta) contra la API: devuelve estado y cuerpo. */
  async http(name: string, json: Json = {}) {
    const p = this.node(name).parameters;
    const url = String(this.eval(p.url, json)).replace(
      "https://reservas.tu-negocio.es",
      "",
    );
    const data = p.jsonBody
      ? JSON.parse(String(this.eval(p.jsonBody, json)))
      : undefined;
    const res = await this.request.fetch(url, {
      method: p.method ?? "GET",
      headers: KEY,
      data,
    });
    const body = await res.json();
    this.out[name] = [body];
    return { status: res.status(), body, data, url };
  }
}

test("flujo del agente: mensaje, contexto, herramientas y respuesta", async ({
  request,
}) => {
  await loadSample(request);
  const run = new Run(load("agente-whatsapp.json").nodes, request);
  const phone = "34699000111";

  // Mensaje de texto tal como lo entrega el WhatsApp Trigger.
  const trigger = {
    messaging_product: "whatsapp",
    contacts: [{ profile: { name: "Marta Ruiz" }, wa_id: phone }],
    messages: [
      {
        from: phone,
        id: "wamid.flujo-1",
        type: "text",
        text: { body: "Hola, quiero una cita" },
      },
    ],
  };
  const config = run.set("Config", trigger)[0];
  config.apiBase = "http://x/api/v1";
  run.out.Config = [{ ...config, apiBase: "/api/v1" }];
  const datos = run.set("Datos del mensaje", run.out.Config[0])[0];
  expect(datos).toMatchObject({
    telefono: phone,
    nombre: "Marta Ruiz",
    mensajeId: "wamid.flujo-1",
    texto: "Hola, quiero una cita",
  });
  const texto = run.set("Texto del cliente", datos)[0];

  // Se registra en el panel; un reenvío del mismo mensaje no cuenta como nuevo.
  const first = await run.http("Registrar mensaje del cliente", texto);
  expect(first.status).toBe(201);
  expect(
    run.eval(
      run.node("¿Mensaje nuevo y sin persona?").parameters.conditions
        .conditions[0].leftValue,
      first.body,
    ),
  ).toBe(true);
  const again = await run.http("Registrar mensaje del cliente", texto);
  expect(again.body.duplicados).toBe(1);
  expect(
    run.eval(
      run.node("¿Mensaje nuevo y sin persona?").parameters.conditions
        .conditions[0].leftValue,
      again.body,
    ),
  ).toBe(false);

  // Turno (Redis simulado: un único mensaje acumulado).
  run.out["Leer mensajes acumulados"] = [{ mensajes: [texto.texto] }];
  expect(run.set("Turno", {})[0].mensaje).toBe("Hola, quiero una cita");

  const cliente = await run.http("Cliente");
  expect(cliente.status).toBe(200);
  expect(cliente.body.telefono).toBe("+34699000111");
  const negocio = await run.http("Negocio");
  const contexto = run.code("Contexto", [negocio.body])[0];
  expect(contexto.negocio).toBe(negocio.body.nombre);
  expect(contexto.contexto).toContain(`id: ${negocio.body.servicios[0].id}`);
  expect(contexto.contexto).not.toContain("€"); // mostrarPrecios = false
  expect(contexto.contexto).toContain("Cliente nuevo");

  // El prompt del agente se resuelve entero con ese contexto.
  const system = String(
    run.eval(run.node("Agente").parameters.options.systemMessage),
  );
  expect(system).toContain(negocio.body.nombre);
  expect(system).not.toMatch(/\{\{|undefined/);

  // Herramientas: disponibilidad → reservar → cambiar → cancelar.
  const servicio = negocio.body.servicios[0].id;
  run.ai = { servicio, desde: "2026-09-09", dias: 5 };
  const dias = await run.http("consultar_disponibilidad");
  expect(dias.status).toBe(200);
  const [dia, otro] = dias.body.filter((d: Json) => d.horas.length > 1);
  run.ai = {
    servicio,
    fecha: dia.fecha,
    hora: dia.horas[0],
    profesional: "",
    nombre: "Marta Ruiz",
    nota: "",
  };
  const cita = await run.http("reservar_cita");
  expect(cita.status).toBe(201);
  expect(cita.body.codigo).toMatch(/^RS-/);
  expect(cita.data).not.toHaveProperty("profesional");

  // La misma hora otra vez: el agente recibe el conflicto, no un fallo.
  run.ai = { ...run.ai, nombre: "Otra persona" };
  const repetida = await run.http("reservar_cita");
  expect([200, 201, 409]).toContain(repetida.status);

  run.ai = { codigo: cita.body.codigo, fecha: otro.fecha, hora: otro.horas[0] };
  const cambio = await run.http("cambiar_cita");
  expect(cambio.status).toBe(200);
  expect(cambio.body.fecha).toBe(otro.fecha);

  // Ahora el cliente ya es conocido y tiene la cita en el contexto.
  await run.http("Cliente");
  const conocido = run.code("Contexto", [])[0];
  expect(conocido.contexto).toContain(cita.body.codigo);
  expect(conocido.contexto).toContain("Cliente conocido: Marta Ruiz");

  run.ai = { codigo: cita.body.codigo };
  const cancelada = await run.http("cancelar_cita");
  expect(cancelada.status).toBe(200);
  expect(cancelada.body.estado).toBe("cancelada");

  // Un localizador ajeno no se puede tocar desde este teléfono.
  run.ai = { codigo: "RS-000000" };
  expect((await run.http("cancelar_cita")).status).toBe(404);

  run.ai = { motivo: "Pregunta por su seguro" };
  const escalada = await run.http("pasar_a_persona");
  expect(escalada.status).toBe(201);
  expect(escalada.body.estado).toBe("escalada");

  // Respuesta del agente: JSON con ruido → texto limpio → registro con su wamid.
  const respuesta = run.code("Respuesta", [
    { output: '{"response":"Le paso con el equipo."}{"response":"x"}' },
  ])[0];
  expect(respuesta.response).toBe("Le paso con el equipo.");
  const registrada = await run.http("Registrar respuesta", {
    messages: [{ id: "wamid.flujo-respuesta" }],
  });
  expect(registrada.status).toBe(201);
  expect(registrada.body.nuevos).toBe(1);

  // KAN-7: si falla un paso de la respuesta, la conversación queda escalada
  // con el motivo y la disculpa que se envía al cliente.
  const fallo = {
    nodo: "Agente",
    detalle: "Rate limit reached",
    disculpar: true,
    disculpa: "Disculpe, ahora mismo no puedo responderle.",
  };
  run.out["Error en la respuesta"] = [fallo];
  const aviso = await run.http("Avisar al equipo", fallo);
  expect(aviso.status).toBe(201);
  expect(aviso.body.estado).toBe("escalada");
  expect(aviso.data.mensajes.map((m: Json) => m.texto)).toEqual([
    "[Error del agente en «Agente»] Rate limit reached",
    fallo.disculpa,
  ]);

  // Error Trigger: un fallo no previsto se avisa en el panel (telefonoAvisos).
  const errorTrigger = {
    execution: {
      id: "231",
      url: "https://n8n.example/execution/231",
      lastNodeExecuted: "Registrar respuesta",
      error: { message: "connect ECONNREFUSED" },
    },
    workflow: { id: "1", name: "ANAX · Agente de WhatsApp" },
  };
  const esFallo =
    run.node("¿Es un fallo?").parameters.conditions.conditions[0].leftValue;
  expect(run.eval(esFallo, errorTrigger)).toBe(false); // sin telefonoAvisos
  run.out.Config = [{ ...run.out.Config[0], telefonoAvisos: "34600000999" }];
  expect(run.eval(esFallo, errorTrigger)).toBe(true);
  expect(run.eval(esFallo, trigger)).toBe(false); // un mensaje no es un fallo
  const resumen = run.code("Resumen del fallo", [errorTrigger])[0];
  expect(resumen.texto).toBe(
    "[Fallo en n8n] ANAX · Agente de WhatsApp, paso «Registrar respuesta»: connect ECONNREFUSED · https://n8n.example/execution/231",
  );
  const avisoFallo = await run.http("Avisar del fallo", resumen);
  expect(avisoFallo.status).toBe(201);
  expect(avisoFallo.body.estado).toBe("escalada");
});

test("flujos de salida y estados: envío, confirmación y lectura", async ({
  request,
}) => {
  await loadSample(request);
  const phone = "34699000222";
  // El panel encola un mensaje: respuesta del negocio en una conversación.
  const conv = await (
    await request.post("/api/v1/mensajes", {
      headers: KEY,
      data: {
        telefono: phone,
        nombre: "Pablo",
        mensajes: [{ de: "cliente", texto: "¿Hay parking?" }],
      },
    })
  ).json();
  await login(request);
  await request.post("/api/admin", {
    data: {
      action: "conversation",
      data: { id: conv.id, op: "reply", text: "Sí, en la calle de atrás." },
    },
  });
  const salida = new Run(load("bandeja-salida.json").nodes, request);
  salida.out.Config = [{ ...salida.set("Config", {})[0], apiBase: "/api/v1" }];
  const pendientes = await salida.http("Mensajes pendientes");
  expect(pendientes.status).toBe(200);

  // Un mensaje de cada clase: texto libre y plantilla.
  const mensajes = [
    {
      id: "a",
      whatsapp: phone,
      tipo: "Respuesta del negocio",
      texto: "Sí,\nen la calle.",
    },
    {
      id: "b",
      whatsapp: phone,
      tipo: "Recordatorio",
      texto: "Mañana\n\na las 10",
    },
  ];
  const [libre, plantilla] = salida.code("Preparar envío", mensajes);
  expect(libre.cuerpo).toMatchObject({
    type: "text",
    text: { body: "Sí,\nen la calle." },
  });
  expect(plantilla.cuerpo.type).toBe("template");
  expect(plantilla.cuerpo.template.components[0].parameters[0].text).toBe(
    "Mañana · a las 10",
  );

  // Con un mensaje real de la bandeja: confirmar envío y después la lectura.
  const real = pendientes.body.mensajes.find((m: Json) => m.whatsapp === phone);
  expect(real?.tipo).toBe("Respuesta del negocio");
  {
    salida.code("Preparar envío", [real]);
    const ok = await salida.http("Confirmar enviado", {
      messages: [{ id: "wamid.flujo-salida" }],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.whatsappId).toBe("wamid.flujo-salida");

    const agente = new Run(load("agente-whatsapp.json").nodes, request);
    agente.out.Config = [{ apiBase: "/api/v1" }];
    const [estado] = agente.code("Estados de entrega", [
      { statuses: [{ id: "wamid.flujo-salida", status: "read" }] },
    ]);
    const leido = await agente.http("Registrar estado", estado);
    expect(leido.status).toBe(200);
    expect(leido.body.leido).toBeTruthy();
  }

  // Fallo de WhatsApp: detalle legible y vuelve a la cola.
  const [fallo] = new Run(load("agente-whatsapp.json").nodes, request).code(
    "Estados de entrega",
    [
      {
        statuses: [
          {
            id: "wamid.x",
            status: "failed",
            errors: [{ code: 131047, title: "Re-engagement message" }],
          },
        ],
      },
    ],
  );
  expect(fallo).toMatchObject({
    estado: "error",
    detalle: "131047: Re-engagement message",
  });
});
