-- 1.10.41 — Cédric, 2026-11-20 : « l'affichage de la partie d'analyse devient très long ».
-- /admin/content-iab-tags relisait TOUTES les lignes de la chaîne (38 000 pour CANAL32, 77 000 lectures de ligne,
-- ~2 s) avant de garder les 5 000 plus récentes. Cet index couvrant (chaîne, date de vérification décroissante, titre,
-- catégorie, sous-titre) sert la requête sans tri ni accès à la table : 5 000 lectures, ~1 ms.
-- Déjà appliqué en production le 2026-11-20 ; IF NOT EXISTS le rend sans danger à rejouer.
CREATE INDEX IF NOT EXISTS idx_programs_channel_checked_titles
  ON programs(channel_id, checked_at DESC, title, category, subtitle);
