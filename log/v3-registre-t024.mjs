/**
 * T024 — applique les éditions de `specs/REGISTRE.md` décrites dans `log/v3-t024-paires.txt`.
 *
 * Pourquoi un fichier de paires : le contenu est du markdown français saturé de backticks ;
 * l'écrire dans une chaîne JS impose des échappements qui ont déjà produit du texte corrompu.
 * Ici le contenu est littéral, seul le balisage `@@…` / `@…` est du protocole.
 *
 * Sûreté : chaque `@FROM` (ou ligne-cible `@@ROWS_BEFORE`) doit apparaître **exactement une fois**
 * dans le fichier, sinon RIEN n'est écrit — leçon consignée au journal CHANTIERS du 02/11 : une
 * ancre qui n'est que le PRÉFIXE d'une ligne longue laisse la queue orpheline dans le fichier.
 * Les fins de ligne réelles du fichier sont respectées (ici CRLF).
 */
import { readFileSync, writeFileSync } from "node:fs";

const CIBLE = "specs/REGISTRE.md";
const PAIRES = "log/v3-t024-paires.txt";

const original = readFileSync(CIBLE, "utf8");
const EOL = original.includes("\r\n") ? "\r\n" : "\n";
let texte = original.replace(/\r\n/g, "\n");

/** Découpe le fichier de paires : une ligne `@@X` ouvre une opération, `@champ` change de tampon. */
function parse(lignesBrutes) {
  const ops = [];
  let op = null;
  let champ = null;
  let tampon = [];
  const cloturer = () => {
    if (op && champ) op[champ] = tampon.join("\n").replace(/\n+$/, "");
    if (op) ops.push(op);
    op = null;
    champ = null;
    tampon = [];
  };
  for (const l of lignesBrutes) {
    if (l.startsWith("@@END")) {
      cloturer();
      continue;
    }
    if (l.startsWith("@@REPLACE")) {
      cloturer();
      op = { type: "replace" };
      continue;
    }
    if (l.startsWith("@@ROWS_BEFORE")) {
      cloturer();
      op = { type: "rows" };
      champ = "from";
      continue;
    }
    if (l.startsWith("@@APPEND")) {
      cloturer();
      op = { type: "append" };
      champ = "content";
      continue;
    }
    if (l.startsWith("@END")) {
      cloturer();
      continue;
    }
    if (op && (l === "@FROM" || l === "@TO" || l === "@ROWS")) {
      if (champ) op[champ] = tampon.join("\n").replace(/\n+$/, "");
      champ = l === "@FROM" ? "from" : l === "@TO" ? "to" : "rows";
      tampon = [];
      continue;
    }
    if (op && champ) tampon.push(l);
  }
  cloturer();
  return ops.filter((o) => o.from !== undefined || o.content !== undefined || o.rows !== undefined);
}

const ops = parse(readFileSync(PAIRES, "utf8").replace(/\r\n/g, "\n").split("\n"));

const erreurs = [];
const compte = { replace: 0, rows: 0, append: 0 };
for (const op of ops) {
  if (op.type === "replace") {
    if (op.from === undefined || op.to === undefined) {
      erreurs.push("`replace` sans @FROM ou @TO");
      continue;
    }
    const n = texte.split(op.from).length - 1;
    if (n !== 1) erreurs.push(`ancre vue ${n} fois (attendu 1) : ${op.from.slice(0, 60)}…`);
    else compte.replace++;
  } else if (op.type === "rows") {
    if (op.from === undefined || op.rows === undefined) {
      erreurs.push("`rows` sans ligne-cible ou sans @ROWS");
      continue;
    }
    const n = texte.split("\n").filter((l) => l === op.from).length;
    if (n !== 1) erreurs.push(`ligne-cible vue ${n} fois (attendu 1) : ${op.from.slice(0, 60)}…`);
    else compte.rows++;
  } else if (op.type === "append") {
    if (op.content === undefined) erreurs.push("`append` sans contenu");
    else compte.append++;
  }
}
if (erreurs.length > 0) {
  console.error("ÉCRITURE ANNULÉE :\n  " + erreurs.join("\n  "));
  process.exit(1);
}

for (const op of ops) {
  if (op.type === "replace") texte = texte.replace(op.from, op.to);
  else if (op.type === "rows") {
    const ls = texte.split("\n");
    const idx = ls.indexOf(op.from);
    let pos = idx - 1;
    while (pos > 0 && ls[pos].trim() === "") pos--;
    ls.splice(pos + 1, 0, ...op.rows.split("\n"));
    texte = ls.join("\n");
  } else if (op.type === "append") {
    texte = texte.replace(/\n+$/, "\n") + "\n" + op.content + "\n";
  }
}

writeFileSync(CIBLE, EOL === "\r\n" ? texte.replace(/\n/g, "\r\n") : texte, "utf8");
const apres = readFileSync(CIBLE, "utf8");
console.log(
  `REGISTRE.md : ${original.length} → ${apres.length} octets · lignes ${original.split(/\r?\n/).length} → ${apres.split(/\r?\n/).length} · EOL=${EOL === "\r\n" ? "CRLF" : "LF"} · ops=${JSON.stringify(compte)} sur ${ops.length} lues`,
);
