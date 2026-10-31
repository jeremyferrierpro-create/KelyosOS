/**
 * TaskFlow domain operations. Pure functions; no I/O here.
 * Sort contract (FR-2): pending first, priority haute > moyenne > basse,
 * most recent first (createdAt desc), done items all at the end.
 */

const PRIORITY_RANK = { haute: 0, moyenne: 1, basse: 2 };
export const PRIORITIES = ['haute', 'moyenne', 'basse'];

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
    this.exitCode = 1;
  }
}

export class NotFoundError extends Error {
  constructor(id) {
    super(`Tâche #${id} introuvable.`);
    this.name = 'NotFoundError';
    this.exitCode = 1;
  }
}

export function normalizeText(raw) {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (text === '') throw new UsageError("Le texte de la tâche ne peut pas être vide (usage: taskflow add \"texte\").");
  return text;
}

export function normalizePriority(raw) {
  const p = String(raw ?? 'moyenne').toLowerCase();
  if (!PRIORITIES.includes(p)) {
    throw new UsageError(`Priorité invalide: "${raw}". Choix: ${PRIORITIES.join(', ')}.`);
  }
  return p;
}

export function addTask(store, rawText, rawPriority) {
  const text = normalizeText(rawText);
  const priority = normalizePriority(rawPriority);
  const item = { id: store.nextId, text, priority, createdAt: new Date().toISOString(), doneAt: null };
  store.items.push(item);
  store.nextId += 1;
  return item;
}

export function findTask(store, id) {
  const item = store.items.find((t) => t.id === Number(id));
  if (!item) throw new NotFoundError(id);
  return item;
}

export function completeTask(store, id) {
  const item = findTask(store, id);
  if (item.doneAt === null) item.doneAt = new Date().toISOString();
  return item;
}

export function removeTask(store, id) {
  const item = findTask(store, id);
  store.items = store.items.filter((t) => t.id !== item.id);
  return item;
}

export function sortTasks(items) {
  return [...items].sort((a, b) => {
    const aDone = a.doneAt !== null;
    const bDone = b.doneAt !== null;
    if (aDone !== bDone) return aDone ? 1 : -1;
    if (!aDone) {
      const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (pr !== 0) return pr;
    }
    return a.createdAt === b.createdAt ? a.id - b.id : (a.createdAt < b.createdAt ? 1 : -1);
  });
}

export function formatRow(item) {
  const status = item.doneAt === null ? '[ ]' : '[x]';
  return `#${item.id}  ${item.priority.padEnd(7)}  ${status}  ${item.text}`;
}

export function formatList(store) {
  const lines = sortTasks(store.items).map((t) => formatRow(t));
  const done = store.items.filter((t) => t.doneAt !== null).length;
  lines.push(`${store.items.length} tâche(s) dont ${done} faite(s) et ${store.items.length - done} à faire.`);
  return lines.join('\n');
}
