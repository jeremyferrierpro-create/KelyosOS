# Plan — 049 Messagerie et navigation

Admission : P075 dans REGISTRE.md, antérieure à ce plan. Constitution v1.0.0 appliquée ; guides Next locaux consultés.

1. Conserver les onglets déjà posés ; corriger les liens de navigation vers Messagerie et l’accessibilité des panneaux.
2. Ajouter Mail au registre central et une table de groupes dérivée du registre ; conserver toutes les métadonnées historiques et Espaces.
3. Créer un client strict, un écran liste/lecture/réponse, sélection multi-comptes et brouillons Gmail. Pas de HTML de message injecté et pas de persistance locale des corps.
4. Corriger les défauts préexistants : champ provider du parseur, compte ciblé sur les écritures, erreurs partielles, références RFC de réponse, reconnexion sans fermeture périmée. Lecture seule sans marquage automatique ; pas de nouvel élargissement des scopes.
5. Ajouter la génération locale par Ollama en bouclage, bornée, sans route cloud. Ajouter une validation de contenu côté serveur avant envoi ; une tentative incertaine est bloquée et jamais relancée automatiquement. Les limites de persistance de cette décision seront nommées si aucune migration n’est autorisée.
6. Ajouter deux intentions vocales sûres, la sélection restant dans l’application ; « réponds » n’envoie rien.
7. Tests unitaires et navigateur, compilation, lint ; portes complètes si durée compatible. Ne pas confondre tests interceptés et preuve Gmail réelle.

Aucune nouvelle dépendance, aucun DDL ni commit/push. La migration 0033 déjà appliquée est hors réexécution. Pas de démarrage OAuth sans utilisateur présent pour le consentement.
