/**
 * specs/069 T038 — écriture ZIP « store » (sans compression), sans
 * dépendance : un fichier = des octets UTF-8 posés tels quels.
 *
 * Format : en-têtes locaux + répertoire central + EOCD, CRC32 calculé.
 * Volontairement simple et borné : les livrables Atelier restent sous
 * MAX_PROJECT_FILES × MAX_FILE_CHARS (~4 Mo max) — la compression n'y
 * changerait rien et ajouterait une dépendance à auditer.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  /** Chemin dans l'archive, ex. `docs/cdc.md` — jamais de `..` ni de `/` initial. */
  path: string;
  /** spec 082 : `string` → UTF-8 ; `Uint8Array` → octets bruts (PDF binaires). */
  content: string | Uint8Array;
}

function dosDateTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: (((d.getFullYear() - 1980) & 0x7f) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * Construit un ZIP store-only. `entries` est validé : chemins sûrs,
 * taille bornée par l'appelant. Déterministe à date près (horodatage DOS
 * partagé) — deux builds du même contenu donnent le même contenu hors
 * champ de date.
 */
export function buildZipStore(entries: ZipEntry[], now: Date = new Date()): Buffer {
  const { time, date } = dosDateTime(now);
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    // Garde anti-traversal : un chemin d'archive ne doit jamais sortir
    // de la racine ni utiliser de séparateur Windows.
    if (
      !entry.path ||
      entry.path.length > 400 ||
      entry.path.startsWith("/") ||
      entry.path.includes("..") ||
      entry.path.includes("\\") ||
      /^[A-Za-z]:/.test(entry.path)
    ) {
      throw new Error(`Chemin d'archive invalide : « ${entry.path.slice(0, 60)} »`);
    }
    const name = Buffer.from(entry.path, "utf8");
    const data = typeof entry.content === "string"
      ? Buffer.from(entry.content, "utf8")
      : Buffer.from(entry.content);
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28); // extra len

    chunks.push(local, name, data);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(0, 10);
    cen.writeUInt16LE(time, 12);
    cen.writeUInt16LE(date, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    // offset 30-41 : disque, attrs, ext attrs — zéros
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);

    offset += 30 + name.length + data.length;
  }

  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...chunks, ...central, eocd]);
}
