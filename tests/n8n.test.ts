import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AUDIO_STEPS,
  REPLY_STEPS,
  buildWorkflows,
  serialize,
} from "../n8n/build.mjs";

type Node = {
  name: string;
  type: string;
  credentials?: Record<string, Record<string, unknown>>;
};
const workflows = buildWorkflows() as unknown as Record<
  string,
  { nodes: Node[]; connections: Record<string, unknown> }
>;

describe("flujos de n8n", () => {
  it.each(Object.keys(workflows))("%s está generado y al día", (file) => {
    expect(readFileSync(`n8n/${file}`, "utf8")).toBe(
      serialize(workflows[file]),
    );
  });

  it.each(Object.keys(workflows))(
    "%s no lleva claves ni ids de credenciales",
    (file) => {
      const text = readFileSync(`n8n/${file}`, "utf8");
      // Tokens de Meta, claves de OpenAI o cabeceras Bearer escritas a mano.
      expect(text).not.toMatch(/EAA[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}/);
      expect(text).not.toMatch(/Bearer [A-Za-z0-9]{10,}/);
      for (const node of workflows[file].nodes)
        for (const cred of Object.values(node.credentials ?? {}))
          expect(cred).not.toHaveProperty("id");
    },
  );

  it("la IA usa Groq (plan gratuito) con los modelos del nodo Config", () => {
    const agent = workflows["agente-whatsapp.json"].nodes as (Node & {
      parameters: Record<string, unknown>;
    })[];
    const byName = (name: string) => agent.find((n) => n.name === name)!;
    expect(byName("Modelo").type).toBe("@n8n/n8n-nodes-langchain.lmChatGroq");
    for (const name of ["Modelo", "Transcribir"])
      expect(byName(name).credentials).toEqual({
        groqApi: { name: "Groq account" },
      });
    const config = byName("Config").parameters as {
      assignments: { assignments: { name: string }[] };
    };
    const fields = config.assignments.assignments.map((a) => a.name);
    expect(fields).toEqual(expect.arrayContaining(["modeloIA", "modeloAudio"]));
    const text = JSON.stringify(agent);
    expect(text).not.toContain("openAiApi");
  });

  it("el audio de WhatsApp sale con extensión para Groq", () => {
    const node = workflows["agente-whatsapp.json"].nodes.find(
      (n) => n.name === "Nombre del audio",
    ) as Node & { parameters: { jsCode: string } };
    const item = (mimeType: string) => ({
      json: {},
      binary: { data: { mimeType, fileName: "file" } },
    });
    const items = [
      item("audio/ogg; codecs=opus"),
      item("audio/mpeg"),
      item("audio/mp4"),
      item(""),
    ];
    const $input = { all: () => items };
    const out = new Function("$input", node.parameters.jsCode)($input) as {
      binary: { data: { fileName: string } };
    }[];
    expect(out.map((i) => i.binary.data.fileName)).toEqual([
      "audio.ogg",
      "audio.mp3",
      "audio.m4a",
      "audio.ogg",
    ]);
  });

  describe("errores del agente (KAN-7)", () => {
    const agent = workflows["agente-whatsapp.json"] as unknown as {
      nodes: (Node & {
        onError?: string;
        parameters: Record<string, unknown>;
      })[];
      connections: Record<string, { main: { node: string }[][] }>;
    };
    const byName = (name: string) => agent.nodes.find((n) => n.name === name)!;
    const errorTarget = (name: string) =>
      agent.connections[name].main[1].map((c) => c.node);
    const run = (name: string, ctx: Record<string, unknown>) =>
      new Function(
        ...Object.keys(ctx),
        (byName(name).parameters as { jsCode: string }).jsCode,
      )(...Object.values(ctx)) as { json: Record<string, unknown> }[];

    it.each(AUDIO_STEPS)("si falla «%s», sigue como texto «[Audio]»", (n) => {
      expect(byName(n).onError).toBe("continueErrorOutput");
      expect(errorTarget(n)).toEqual(["Texto del cliente"]);
    });

    it.each(REPLY_STEPS)("si falla «%s», avisa al equipo", (n) => {
      expect(byName(n).onError).toBe("continueErrorOutput");
      expect(errorTarget(n)).toEqual(["Error en la respuesta"]);
    });

    it("se disculpa con el cliente salvo si falla el propio envío", () => {
      const input = (error: unknown) => ({
        first: () => ({ json: { error } }),
      });
      const [agente] = run("Error en la respuesta", {
        $prevNode: { name: "Agente" },
        $input: input({ message: "Rate limit reached" }),
      });
      expect(agente.json).toMatchObject({
        nodo: "Agente",
        detalle: "Rate limit reached",
        disculpar: true,
      });
      const [envio] = run("Error en la respuesta", {
        $prevNode: { name: "Enviar por WhatsApp" },
        $input: input("Invalid recipient"),
      });
      expect(envio.json).toMatchObject({
        detalle: "Invalid recipient",
        disculpar: false,
      });
    });

    it("el flujo es su propio flujo de errores (Error Trigger → Config)", () => {
      expect(byName("Error Trigger").type).toBe("n8n-nodes-base.errorTrigger");
      expect(agent.connections["Error Trigger"].main[0][0].node).toBe("Config");
      expect(errorTarget("¿Es un estado?")).toEqual(["¿Es un fallo?"]);
    });
  });

  it("todas las conexiones apuntan a nodos que existen", () => {
    for (const wf of Object.values(workflows)) {
      const names = new Set(wf.nodes.map((n) => n.name));
      for (const [from, byType] of Object.entries(wf.connections)) {
        expect(names).toContain(from);
        for (const outputs of Object.values(byType as object))
          for (const output of outputs as { node: string }[][])
            for (const c of output) expect(names).toContain(c.node);
      }
    }
  });
});
