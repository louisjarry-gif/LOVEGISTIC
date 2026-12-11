# LOVEGISTIC · Stock événementiel Super Bock / Keemia

Application web (ordinateur et mobile) qui remplace le Google Sheet de stock :
- **SuperBock** : consultation du stock (FR / EN / PT), recherche, sélection, demandes de livraison et de récupération, pré-réservations.
- **Sites** : fiches des lieux de livraison avec favoris.
- **Stock** (Keemia / admin) : quantités par état (Bon, Moyen, Mauvais, HS), photos, articles individualisés (REF-001…), seuils d'alerte, historique des mouvements.
- **Planning** : calendrier des livraisons, récupérations et périodes réservées.
- **Keemia** : tableau de bord logistique (prise en compte, préparation, livraison, récupération, contrôle du retour ligne par ligne).
- **Admin** : invitations et profils (administrateur, client, logistique).

## Technique
- React + Vite, hébergé sur Vercel (`api/invite.js` = fonction serveur d'invitation).
- Supabase : authentification, base Postgres (règles de sécurité RLS), stockage des photos.
- `supabase/schema.sql` : schéma et fonctions métier. `supabase/seed.sql` : import initial du stock.

## Variables d'environnement (Vercel)
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (serveur uniquement, pour les invitations)
- `RESEND_API_KEY` (serveur uniquement, envoi des devis par email depuis noreply@keemia.fr)
- `CRON_SECRET` (facultatif, protège la relance automatique des devis)
