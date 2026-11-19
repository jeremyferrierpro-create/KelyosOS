import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { stageAudio, consumeStagedAudio, sanitizeAudioType, STAGE_MAX_BYTES } from "./voicestudio-stage";

function wavBytes(n = 200): ArrayBuffer {
  const b = new Uint8Array(n);
  b.set([0x52, 0x49, 0x46, 0x46], 0);
  return b.buffer;
}

describe("voicestudio-stage — dépôt/consommation usage unique", () => {
  it("dépôt → sha256 + consommation renvoie les mêmes bytes", async () => {
    const data = wavBytes();
    const staged = await stageAudio(data, "audio/wav");
    expect(staged).not.toBeNull();
    const expected = createHash("sha256").update(Buffer.from(data)).digest("hex");
    expect(staged!.sha256).toBe(expected);
    const got = await consumeStagedAudio(staged!.stagingId, staged!.sha256);
    expect(got).not.toBeNull();
    expect(got!.contentType).toBe("audio/wav");
    expect(got!.data.byteLength).toBe(data.byteLength);
  });
  it("consommation unique : second appel → null", async () => {
    const staged = await stageAudio(wavBytes(), "audio/wav");
    await consumeStagedAudio(staged!.stagingId, staged!.sha256);
    expect(await consumeStagedAudio(staged!.stagingId, staged!.sha256)).toBeNull();
  });
  it("hash différent → null (audio altéré)", async () => {
    const staged = await stageAudio(wavBytes(), "audio/wav");
    expect(await consumeStagedAudio(staged!.stagingId, "0".repeat(64))).toBeNull();
  });
  it("type non audio refusé", async () => {
    expect(await stageAudio(wavBytes(), "text/html")).toBeNull();
    expect(sanitizeAudioType("audio/mpeg")).toBe("audio/mpeg");
    expect(sanitizeAudioType("text/plain")).toBeNull();
  });
  it("taille > 4 Mio refusée", async () => {
    const big = new Uint8Array(STAGE_MAX_BYTES + 1);
    big.set([0x52, 0x49, 0x46, 0x46], 0);
    expect(await stageAudio(big.buffer, "audio/wav")).toBeNull();
  });
  it("stagingId malformé → null sans toucher au disque", async () => {
    expect(await consumeStagedAudio("../../etc/passwd", "a".repeat(64))).toBeNull();
    expect(await consumeStagedAudio("pas-un-uuid", "a".repeat(64))).toBeNull();
  });
});
