// Cliente mínimo de almacenamiento compatible con S3 (Backblaze B2, Cloudflare
// R2, Wasabi, MinIO, AWS…), con firma AWS Signature Version 4. Sin dependencias:
// solo lo que necesitan las copias de seguridad (subir, bajar, listar, borrar).
//
// Este archivo se ejecuta también fuera de Next.js (scripts/*.mjs con Node 24,
// que quita los tipos al vuelo): solo imports relativos con extensión .ts.
import { createHash, createHmac } from "node:crypto";

export type S3Config = {
  /** Ej.: https://s3.eu-central-003.backblazeb2.com */
  endpoint: string;
  /** Región de la firma (B2: eu-central-003; R2: auto; MinIO: us-east-1). */
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};
export type S3Object = { key: string; size: number; lastModified: string };

const sha256 = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) =>
  createHmac("sha256", key).update(data).digest();
/** Codificación RFC 3986 que exige la firma (más estricta que encodeURIComponent). */
const encode = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * Cabeceras firmadas (Signature Version 4) para una petición. Exportada para
 * probarla con los ejemplos de la documentación de AWS.
 */
export function signRequest(input: {
  method: string;
  url: URL;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  date: Date;
  payloadHash: string;
  headers?: Record<string, string>;
}) {
  const amzDate = input.date.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    host: input.url.host,
    "x-amz-content-sha256": input.payloadHash,
    "x-amz-date": amzDate,
  };
  for (const [name, value] of Object.entries(input.headers || {}))
    headers[name.toLowerCase()] = value.trim();
  const names = Object.keys(headers).sort();
  const query = [...input.url.searchParams.entries()]
    .map(([k, v]) => [encode(k), encode(v)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const path = input.url.pathname
    .split("/")
    .map((segment) => encode(decodeURIComponent(segment)))
    .join("/");
  const canonical = [
    input.method,
    path,
    query,
    names.map((n) => `${n}:${headers[n]}\n`).join(""),
    names.join(";"),
    input.payloadHash,
  ].join("\n");
  const scope = `${day}/${input.region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join(
    "\n",
  );
  const key = hmac(
    hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, day), input.region), "s3"),
    "aws4_request",
  );
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
  };
}

export class S3Error extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const tag = (xml: string, name: string) =>
  xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1];
const unescapeXml = (text: string) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** Mensajes claros para los errores habituales de configuración. */
function explain(
  status: number,
  code: string,
  message: string,
  bucket: string,
) {
  if (code === "NoSuchBucket")
    return `El bucket «${bucket}» no existe. Revisa BACKUP_S3_BUCKET.`;
  if (
    code === "InvalidAccessKeyId" ||
    code === "SignatureDoesNotMatch" ||
    status === 401
  )
    return "La clave de acceso del almacenamiento no es válida. Revisa BACKUP_S3_ACCESS_KEY_ID y BACKUP_S3_SECRET_ACCESS_KEY.";
  if (code === "AuthorizationHeaderMalformed")
    return `La región no coincide con la del bucket. Revisa BACKUP_S3_REGION (${message}).`;
  if (code === "AccessDenied" || status === 403)
    return "La clave del almacenamiento no tiene permiso para esta operación (necesita leer, escribir, listar y borrar en el bucket).";
  return `${code || `Error ${status}`}: ${message}`;
}

export class S3Client {
  private config: S3Config;
  constructor(config: S3Config) {
    this.config = { ...config, endpoint: config.endpoint.replace(/\/+$/, "") };
  }
  private url(key = "", query: Record<string, string> = {}) {
    const url = new URL(
      `${this.config.endpoint}/${encode(this.config.bucket)}${
        key ? `/${key.split("/").map(encode).join("/")}` : ""
      }`,
    );
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    return url;
  }
  private async request(
    method: string,
    url: URL,
    body?: Buffer,
    headers: Record<string, string> = {},
  ) {
    const signed = signRequest({
      method,
      url,
      region: this.config.region,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      date: new Date(),
      payloadHash: sha256(body || ""),
      headers,
    });
    // fetch pone la cabecera Host a partir de la URL (la misma que se firma).
    const sent: Record<string, string> = { ...signed };
    delete sent.host;
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: sent,
        body: body ? new Uint8Array(body) : undefined,
        signal: AbortSignal.timeout(5 * 60_000),
      });
    } catch (error) {
      const cause = (error as { cause?: { code?: string } }).cause?.code;
      throw new S3Error(
        0,
        "NetworkError",
        `No se puede conectar con el almacenamiento (${this.config.endpoint})${cause ? `: ${cause}` : ""}. Revisa BACKUP_S3_ENDPOINT y la conexión del servidor.`,
      );
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const code = tag(text, "Code") || "";
      const message = tag(text, "Message") || response.statusText;
      throw new S3Error(
        response.status,
        code,
        explain(response.status, code, message, this.config.bucket),
      );
    }
    return response;
  }
  async put(key: string, body: Buffer, metadata: Record<string, string> = {}) {
    const headers: Record<string, string> = {
      "content-type": "application/octet-stream",
    };
    for (const [k, v] of Object.entries(metadata))
      headers[`x-amz-meta-${k.toLowerCase()}`] = v;
    await this.request("PUT", this.url(key), body, headers);
  }
  async get(key: string): Promise<Buffer> {
    const response = await this.request("GET", this.url(key));
    return Buffer.from(await response.arrayBuffer());
  }
  async delete(key: string) {
    await this.request("DELETE", this.url(key));
  }
  async list(prefix: string): Promise<S3Object[]> {
    const objects: S3Object[] = [];
    let token: string | undefined;
    do {
      const query: Record<string, string> = { "list-type": "2", prefix };
      if (token) query["continuation-token"] = token;
      const xml = await (await this.request("GET", this.url("", query))).text();
      for (const block of xml.match(/<Contents>[\s\S]*?<\/Contents>/g) || [])
        objects.push({
          key: unescapeXml(tag(block, "Key") || ""),
          size: Number(tag(block, "Size") || 0),
          lastModified: tag(block, "LastModified") || "",
        });
      token =
        tag(xml, "IsTruncated") === "true"
          ? unescapeXml(tag(xml, "NextContinuationToken") || "")
          : undefined;
    } while (token);
    return objects;
  }
}
