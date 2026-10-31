import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadStore, saveStore, defaultStore, DataError } from '../src/store.mjs';
import { addTask, completeTask, removeTask, sortTasks, formatList, normalizeText, normalizePriority, UsageError, NotFoundError } from '../src/tasks.mjs';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-test-'));

function freshStore() {
  return defaultStore();
}

function iso(offsetMs) {
  return new Date(Date.UTC(2026, 9, 31, 12, 0, 0) + offsetMs).toISOString();
}

function item(id, priority, createdAt, doneAt = null) {
  return { id, text: `t${id}`, priority, createdAt, doneAt };
}

test('addTask assigne des ids croissants et la priorite par defaut', () => {
  const store = freshStore();
  const a = addTask(store, 'relire le cours PHP');
  const b = addTask(store, 'finir la maquette', 'haute');
  assert.equal(a.id, 1);
  assert.equal(b.id, 2);
  assert.equal(a.priority, 'moyenne');
  assert.equal(b.priority, 'haute');
  assert.equal(store.nextId, 3);
});

test('addTask refuse un texte vide et une priorite inconnue', () => {
  assert.throws(() => normalizeText('   \t '), UsageError);
  let threw = null;
  try {
    normalizePriority('urgente');
  } catch (err) {
    threw = err;
  }
  assert.ok(threw instanceof UsageError);
  assert.match(threw.message, /Choix: haute, moyenne, basse/);
});

test('sortTasks: en cours d abord, priorite, puis recentes d abord, faites a la fin', () => {
  const items = [
    item(1, 'basse', iso(1000)),          // pending basse
    item(2, 'haute', iso(500)),           // pending haute, plus ancienne
    item(3, 'haute', iso(3000)),          // pending haute, plus recente
    item(4, 'moyenne', iso(0), iso(2000)), // faite
  ];
  const order = sortTasks(items).map((t) => t.id);
  assert.deepEqual(order, [3, 2, 1, 4]);
});

test('completeTask horodate, idempotent', () => {
  const store = freshStore();
  const t = addTask(store, 'ecrire les tests');
  const first = completeTask(store, t.id);
  assert.notEqual(first.doneAt, null);
  const again = completeTask(store, t.id);
  assert.equal(again.doneAt, first.doneAt);
});

test('completeTask et removeTask sur id inconnu -> NotFoundError', () => {
  const store = freshStore();
  assert.throws(() => completeTask(store, 42), NotFoundError);
  assert.throws(() => removeTask(store, 42), NotFoundError);
});

test('removeTask ne retire que la cible, ids jamais reutilises', () => {
  const store = freshStore();
  const a = addTask(store, 'a');
  const b = addTask(store, 'b');
  const removed = removeTask(store, a.id);
  assert.equal(removed.id, a.id);
  assert.deepEqual(store.items.map((t) => t.id), [b.id]);
  assert.equal(store.nextId, 3); // pas de decrement -> id jamais reutilise
});

test('formatList: comptage et colonnes', () => {
  const store = freshStore();
  addTask(store, 'premiere');
  addTask(store, 'deuxieme', 'haute');
  const out = formatList(store);
  assert.match(out, /#2\s+haute\s+\[ \]\s+deuxieme/);
  assert.match(out, /2 tâche\(s\)/);
});

test('store: sauvegarde puis rechargement identique', () => {
  const file = path.join(TMP, 'roundtrip.json');
  const store = freshStore();
  addTask(store, 'persistee', 'haute');
  saveStore(file, store);
  const reloaded = loadStore(file);
  assert.equal(reloaded.nextId, 2);
  assert.equal(reloaded.items[0].text, 'persistee');
  assert.equal(reloaded.items[0].priority, 'haute');
});

test('store: fichier corrompt pas -> DataError, rien ecrit', () => {
  const file = path.join(TMP, 'corrupt.json');
  fs.writeFileSync(file, '{ "nextId": 1, "items": ["trunc', 'utf8');
  assert.throws(() => loadStore(file), DataError);
});

test('CLI de bout en bout: add, list, done, persist (sous-processus reel)', () => {
  const file = path.join(TMP, 'cli.json');
  const cli = fileURLToPath(new URL('../bin/taskflow.mjs', import.meta.url));
  const run = (args) => spawnSync(process.execPath, [cli, ...args, '--file', file], { encoding: 'utf8' });

  const add = run(['add', 'préparer la démo', '--priority', 'haute']);
  assert.equal(add.status, 0);
  assert.match(add.stdout, /Tâche créée.*préparer la démo/);

  const list = run(['list']);
  assert.equal(list.status, 0);
  assert.match(list.stdout, /^#1\s+haute\s+\[ \]\s+préparer la démo/m);

  const done = run(['done', '1']);
  assert.equal(done.status, 0);
  assert.match(done.stdout, /marquée faite/);

  const again = run(['done', '1']);
  assert.equal(again.status, 0);
  assert.match(again.stdout, /déjà faite/);

  // Persistance réelle sur disque, pas juste l'affichage
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(onDisk.items[0].doneAt !== null, true);

  const bad = run(['done', '99']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /introuvable/);
});
