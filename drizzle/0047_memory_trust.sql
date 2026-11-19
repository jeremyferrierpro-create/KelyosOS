-- specs/068 FR-002 : niveau de confiance des faits de mémoire.
-- `trusted` = extrait de l'échange direct avec l'utilisateur ou saisi
-- manuellement ; `untrusted` = dérivé d'une source externe non fiable
-- (web.search, document ingéré) — exclu du rappel par défaut.
-- La provenance fine reste dans `source` (voice|auto-extract|observe|
-- action) ; `sensitive` reste gouverné par approval_id (#09), jamais
-- par ce champ.
alter table voice_memory_facts
  add column if not exists trust text not null default 'trusted';
alter table voice_memory_facts
  drop constraint if exists voice_memory_facts_trust_chk;
alter table voice_memory_facts
  add constraint voice_memory_facts_trust_chk
  check (trust in ('trusted','untrusted'));
