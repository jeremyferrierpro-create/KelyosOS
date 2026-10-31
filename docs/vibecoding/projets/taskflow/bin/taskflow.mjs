#!/usr/bin/env node
import { loadStore, saveStore, DataError } from '../src/store.mjs';
import { addTask, completeTask, removeTask, findTask, formatList, UsageError, NotFoundError } from '../src/tasks.mjs';

function findTaskSafe(store, id) {
  try {
    return findTask(store, id);
  } catch {
    return null;
  }
}

const HELP = `taskflow — gestionnaire de tâches local

Usage:
  taskflow add "texte" [--priority haute|moyenne|basse]   créer une tâche
  taskflow list                                           lister les tâches
  taskflow done <id>                                      marquer comme faite
  taskflow rm <id>                                        supprimer une tâche

Options:
  --file <chemin>   fichier de données (défaut: .taskflow.json)
  --help            cette aide

Codes de sortie: 0 succès, 1 usage/erreur, 2 fichier de données corrompu.`;

function parseArgs(argv) {
  const rest = [];
  let file = '.taskflow.json';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--file') {
      file = argv[i + 1];
      i += 1;
      if (!file) throw new UsageError('--file requiert un chemin.');
    } else {
      rest.push(argv[i]);
    }
  }
  return { rest, file };
}

function findFlag(args, flag) {
  const i = args.indexOf(flag);
  if (i === -1) return undefined;
  return args[i + 1];
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') {
    console.log(HELP);
    return 0;
  }
  const { rest, file } = parseArgs(argv);
  const command = rest.shift();

  try {
    const store = loadStore(file);
    switch (command) {
      case 'add': {
        const priority = findFlag(rest, '--priority');
        const textPositional = rest.filter((a) => a !== '--priority' && a !== priority);
        const text = textPositional.join(' ');
        if (text === '') throw new UsageError('Usage: taskflow add "texte" [--priority haute|moyenne|basse].');
        const item = addTask(store, text, priority);
        saveStore(file, store);
        console.log(`Tâche créée: ${item.text} (${item.id})`);
        return 0;
      }
      case 'list': {
        console.log(store.items.length === 0 ? 'Aucune tâche.' : formatList(store));
        return 0;
      }
      case 'done': {
        const id = rest[0];
        if (!id) throw new UsageError('Usage: taskflow done <id>.');
        const existing = findTaskSafe(store, id);
        const wasDone = existing !== null && existing.doneAt !== null;
        completeTask(store, id); // lève NotFoundError si l'id est inconnu
        saveStore(file, store);
        console.log(wasDone ? `Tâche #${id} déjà faite.` : `Tâche #${id} marquée faite.`);
        return 0;
      }
      case 'rm': {
        const id = rest[0];
        if (!id) throw new UsageError('Usage: taskflow rm <id>.');
        const removed = removeTask(store, id);
        saveStore(file, store);
        console.log(`Tâche supprimée: ${removed.text} (${removed.id})`);
        return 0;
      }
      default:
        throw new UsageError(`Commande inconnue: "${command || ''}".\n${HELP}`);
    }
  } catch (err) {
    if (err instanceof DataError) {
      console.error(`[corrompu] ${err.message}`);
      return 2;
    }
    if (err instanceof UsageError || err instanceof NotFoundError) {
      console.error(`[erreur] ${err.message}`);
      return 1;
    }
    throw err;
  }
}

try {
  process.exitCode = main();
} catch (err) {
  console.error(`[crash] ${err && err.stack ? err.stack : err}`);
  process.exit(1);
}
