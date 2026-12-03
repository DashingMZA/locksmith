import { Inject, Injectable, Logger } from "@nestjs/common";
import type { CoreClient } from "@locksmith/core-client";
import { serviceById } from "@locksmith/service-catalog";
import { AUDIT_SINK, type AuditSink, DEV_AUTH_ACTOR } from "../audit/audit-sink.js";
import { CORE_CLIENT } from "../core/core.tokens.js";
import { GatewayBindingsService } from "../gateway-bindings/gateway-bindings.service.js";
import { ProblemException } from "../platform/problem.js";
import { ProjectAccess } from "../tenant/project-access.js";
import { TenantService, type Tx } from "../tenant/tenant.service.js";
import type { SecretVersionList } from "./secrets.schemas.js";
import type { NewSealedVersion, SealKey } from "./sealed.schemas.js";

/** A0-7 header: magic "LS" | format 1 | alg_id | key_id(16). */
const HEADER_LEN = 20;
/** Header, nonce and tag around an empty payload. */
const MIN_PAYLOAD = 48;
const ALG_AES_256_GCM = 1;
const ALG_HPKE = 3;
/** header(20) || enc(32) || ct(32) || tag(16). */
const HPKE_WRAP_LEN = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Strict base64 (standard alphabet, padded): anything else is `undefined`. */
function b64(s: string): Buffer | undefined {
  if (s.length % 4 !== 0 || !B64.test(s)) return undefined;
  return Buffer.from(s, "base64");
}

const uuidBytes = (id: string) => Buffer.from(id.replace(/-/g, ""), "hex");

function header(blob: Buffer, alg: number): Buffer | undefined {
  if (blob[0] !== 0x4c || blob[1] !== 0x53 || blob[2] !== 1 || blob[3] !== alg) return undefined;
  return blob.subarray(4, HEADER_LEN);
}

type KeyRow = {
  id: string;
  org_id: string;
  environment_id: string;
  public_key: Buffer;
  signature: Buffer;
  signing_key_id: string;
};
const toSealKey = (r: KeyRow): SealKey => ({
  key_id: r.id,
  org_id: r.org_id,
  environment_id: r.environment_id,
  public_key: Buffer.from(r.public_key).toString("base64"),
  signature: Buffer.from(r.signature).toString("base64"),
  signing_key_id: r.signing_key_id,
});
const KEY_COLS = ["id", "org_id", "environment_id", "public_key", "signature", "signing_key_id"] as const;

/**
 * Browser-sealed secret writes (t7). The API stores what the browser sealed and the core signed; it never holds a
 * value, a data key or a seal private key. The core generates each environment's key pair, wraps the private half
 * with the KMS and signs the public half, so a key this service made up would fail the client's signature check.
 */
@Injectable()
export class SealedService {
  private readonly log = new Logger(SealedService.name);

  constructor(
    @Inject(TenantService) private readonly tenant: TenantService,
    @Inject(CORE_CLIENT) private readonly core: Pick<CoreClient, "provisionSealKey">,
    @Inject(AUDIT_SINK) private readonly audit: AuditSink,
    @Inject(ProjectAccess) private readonly access: ProjectAccess,
    @Inject(GatewayBindingsService) private readonly bindings: GatewayBindingsService,
  ) {}

  private get tx(): Tx {
    return this.tenant.tx();
  }

  private async active(environmentId: string): Promise<KeyRow | undefined> {
    return this.tx
      .selectFrom("environment_seal_keys")
      .select(KEY_COLS)
      .where("environment_id", "=", environmentId)
      .where("status", "=", "active")
      .executeTakeFirst();
  }

  /** The environment's active seal key, made by the core on first use. */
  async sealKey(projectId: string, environmentId: string): Promise<SealKey> {
    // Only someone who may write a value needs the key to seal one (project role `developer`).
    await this.access.require(projectId, "developer");
    const env = await this.tx
      .selectFrom("environments")
      .select("id")
      .where("id", "=", environmentId)
      .where("project_id", "=", projectId)
      .executeTakeFirst();
    if (!env) throw new ProblemException("not-found");
    const existing = await this.active(environmentId);
    if (existing) return toSealKey(existing);

    const orgId = this.tenant.orgId()!;
    const made = await this.core.provisionSealKey({ org_id: orgId, environment_id: environmentId }).catch((e) => {
      // Never forward the cause: it could echo core response text.
      this.log.warn({ status: (e as { status?: number }).status }, "seal key provisioning failed");
      throw new ProblemException("unavailable", "the key service is unavailable");
    });
    const bytes = {
      public_key: b64(made.public_key),
      wrapped_private_key: b64(made.wrapped_private_key),
      signature: b64(made.signature),
    };
    if (
      !UUID.test(made.key_id) ||
      bytes.public_key?.length !== 32 ||
      bytes.signature?.length !== 64 ||
      !bytes.wrapped_private_key
    )
      throw new ProblemException("internal");
    // Two first uses at once: the partial unique index keeps one active key, and the loser reads the winner's.
    await this.tx
      .insertInto("environment_seal_keys")
      .values({
        id: made.key_id.toLowerCase(),
        org_id: orgId,
        project_id: projectId,
        environment_id: environmentId,
        public_key: bytes.public_key,
        wrapped_private_key: bytes.wrapped_private_key,
        wrap_key_id: made.wrap_key_id,
        signature: bytes.signature,
        signing_key_id: made.signing_key_id,
      })
      .onConflict((oc) => oc.columns(["org_id", "environment_id"]).where("status", "=", "active").doNothing())
      .execute();
    const row = await this.active(environmentId);
    if (!row) throw new ProblemException("internal");
    return toSealKey(row);
  }

  /**
   * Store a version the browser sealed. Checks what can be checked without a key: both A0-7 headers, that the data
   * key was sealed to this environment's active seal key, and that `version` is the next one (409 otherwise, so the
   * client re-seals: the version is inside the AEAD binding). A blob that passes but was sealed wrongly fails to open
   * at the gateway, which then refuses the call.
   */
  async create(
    projectId: string,
    environmentId: string,
    secretId: string,
    input: NewSealedVersion,
  ): Promise<SecretVersionList["items"][number]> {
    const ciphertext = b64(input.ciphertext);
    const wrapped = b64(input.wrapped_dek);
    if (!ciphertext || ciphertext.length < MIN_PAYLOAD || !header(ciphertext, ALG_AES_256_GCM))
      throw new ProblemException("validation", "`ciphertext` is not a sealed payload");
    const wrapKey = wrapped && wrapped.length === HPKE_WRAP_LEN ? header(wrapped, ALG_HPKE) : undefined;
    if (!wrapKey) throw new ProblemException("validation", "`wrapped_dek` is not an HPKE-sealed data key");
    if (!UUID.test(input.key_id) || !wrapKey.equals(uuidBytes(input.key_id)))
      throw new ProblemException("validation", "`wrapped_dek` was not sealed to `key_id`");
    await this.access.require(projectId, "developer");
    const service = input.service === undefined ? undefined : serviceById(input.service);
    if (input.service !== undefined && !service)
      throw new ProblemException("validation", "`service` is not a known service");

    const secret = await this.tx
      .selectFrom("secrets")
      .select("id")
      .where("id", "=", secretId)
      .where("project_id", "=", projectId)
      .where("environment_id", "=", environmentId)
      .forUpdate()
      .executeTakeFirst();
    if (!secret) throw new ProblemException("not-found");
    const key = await this.active(environmentId);
    if (!key || key.id !== input.key_id.toLowerCase())
      throw new ProblemException("conflict", "the environment's seal key changed; fetch it again and re-seal");
    const { next } = await this.tx
      .selectFrom("secret_versions")
      .select((eb) => eb.fn.coalesce(eb.fn.max("version"), eb.lit(0)).as("next"))
      .where("secret_id", "=", secretId)
      .executeTakeFirstOrThrow();
    if (input.version !== Number(next) + 1)
      throw new ProblemException("conflict", "`version` is not the next version; re-seal for the next one");

    const row = await this.tx
      .insertInto("secret_versions")
      .values({
        org_id: this.tenant.orgId()!,
        secret_id: secretId,
        version: input.version,
        ciphertext,
        wrapped_dek: wrapped!,
        key_id: `seal:${key.id}`,
      })
      .returning(["version", "key_id", "created_at"])
      .executeTakeFirstOrThrow();
    // The ledger records who saved which version, inside the request's transaction: a failed append rolls the
    // version back, so a value is never saved unrecorded. Ids and the version number only, never the material.
    const me = this.tenant.userId();
    await this.audit.appendAdmin({
      kind: "secret.version_created",
      orgId: this.tenant.orgId()!,
      actor: me ? { type: "user", id: me } : DEV_AUTH_ACTOR,
      target: { type: "secret", id: secretId },
      attrs: { version: row.version },
    });
    // A known service's relay binding, in the same transaction as the version (GW-2).
    if (service) await this.bindings.bindCatalog(secretId, service);
    this.log.log({ secret_id: secretId, version: row.version }, "sealed secret version stored");
    return {
      secret_id: secretId,
      version: row.version,
      key_id: row.key_id,
      created_at: new Date(row.created_at).toISOString(),
    };
  }
}
