# Veille sinistres

Carte et liste en direct des sinistres en France et dans les DROM : incendies, inondations et crues, tempêtes, grêle, CATNAT, bris de machine, explosions, effondrements et dégâts des eaux. Historique de 10 jours.

**Page :** https://fsk78.github.io/veille-sinistres/

## Fonctionnement
- `.github/workflows/collecte.yml` lance la collecte toutes les 15 minutes (GitHub peut décaler de quelques minutes), puis publie les données sur la page.
- `collecteur/` interroge les sources, classe les sinistres par type et gravité, les géolocalise et garde 10 jours d'historique.
- `site/index.html` affiche la carte, les filtres, la fiche de chaque sinistre et le suivi de prospection. Ce suivi (statuts et notes) reste dans le navigateur et n'est jamais publié.

## Sources
| Source | Sinistres | Réglage |
|---|---|---|
| NASA FIRMS (satellites VIIRS) | Incendies | secret `FIRMS_KEY` |
| Google Actualités (presse nationale, locale, ultramarine) | Tous types | aucun |
| Vigicrues | Vigilance crues | aucun |
| Open-Meteo (modèle) | Rafales, orages de grêle | variable `GUST_MIN` (90 par défaut) |
| X | Comptes pompiers, mots-clés | secret `X_BEARER` (payant à l'usage) + variable `X_QUERY` |
| Telegram | Chaînes publiques | variable `TELEGRAM_CHANNELS` (noms séparés par des virgules) |
| Instagram | Comptes professionnels | secret `INSTAGRAM_TOKEN` + variables `INSTAGRAM_USER_ID` et `INSTAGRAM_ACCOUNTS` |

Les secrets et variables se règlent dans Settings > Secrets and variables > Actions. Pour relancer une collecte immédiatement : Actions > « Collecte des sinistres » > Run workflow.

Facebook et Snapchat ne proposent pas d'accès en lecture aux publications d'autres comptes. Chaque fiche donne un lien Snap Map vers les vidéos publiques à proximité.
