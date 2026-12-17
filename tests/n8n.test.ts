import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildWorkflows, serialize } from "../n8n/build.mjs";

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
