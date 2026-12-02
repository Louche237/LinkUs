# Connecté le Campus — API

Backend du MVP décrit dans l’étude stratégique : monolithe modulaire Node.js (NestJS) et PostgreSQL (Prisma 7).

## Outils

| Outil | Rôle | Version / Emplacement |
| --- | --- | --- |
| Node.js | Runtime | 26 LTS, dans `~/.local/node` |
| npm | Paquets | livré avec Node.js |
| NestJS | Cadre de l’API | 12 (`@nestjs/*`) |
| Prisma | Accès PostgreSQL et migrations | 7 (`prisma`, `@prisma/adapter-pg`) |
| PostgreSQL | Base de données | 19, préfixe `~/.local/pgsql` |
| Docker Compose | Autre façon de lancer PostgreSQL | `docker-compose.yml`, si Docker est installé |

## Base locale

Le cluster de développement est dans `~/.local/share/connecte-le-campus/pgdata`. Il n’écoute que sur `127.0.0.1:5432`.

```bash
cd backend
bash scripts/postgres-local.sh status
bash scripts/postgres-local.sh start
bash scripts/postgres-local.sh stop
```

Avec Docker, à la place du cluster local :

```bash
docker compose up -d
```

## Lancer l’API

```bash
cd backend
npm install
npm run prisma:deploy
npm run prisma:seed
npm run start:dev
```

- Santé de l’API et de la base : `http://127.0.0.1:3000/api/health`
- Documentation interactive Swagger (hors production) : `http://127.0.0.1:3000/api/docs`

## Modèle de données (PostgreSQL)

- **Identités & sécurité** : `users`, `user_roles`, `profiles`, `user_sessions`, `verification_tokens`
- **Bibliothèque académique** : `academic_programs`, `academic_levels`, `academic_years`, `subjects`, `academic_documents`, `document_revisions`, `document_favorites`
- **Actualités & événements** : `posts`, `campus_events`, `post_comments`, `post_reactions`
- **Notifications** : `notifications`, `notification_preferences`
- **Modération & audit** : `reports`, `audit_logs`

## Modules API implémentés

1. **Authentification (`/api/auth`)** : inscription avec consentement (loi n° 2024/017), vérification e-mail, connexion JWT + rotation de refresh tokens (`user_sessions`), déconnexion, mot de passe oublié / réinitialisation.
2. **Profils & tableau de bord (`/api/users`)** : lecture/mise à jour du profil, changement de mot de passe, tableau de bord personnalisé selon la filière et le niveau.
3. **Bibliothèque académique (`/api/academic`)** : référentiels (filières, niveaux, années, matières), recherche multicritères, dépôt de fichiers sécurisé (`StorageService`, validation MIME/taille/SHA-256), workflow de validation (`OFFICIAL`, `TEACHER_VALIDATED`, `COMMUNITY`) avec historique (`document_revisions`), téléchargement, favoris.
4. **Actualités & événements (`/api/news`, `/api/events`)** : fil d’actualité officiel et communautaire, commentaires, réactions, calendrier campus, diffusion de notifications sur les annonces officielles importantes.
5. **Notifications (`/api/notifications`)** : boîte de réception, marquage lu/tout lu, préférences de réception.
6. **Modération & administration (`/api/reports`, `/api/admin`)** : signalements utilisateurs, traitement modérateur, gestion des statuts et rôles utilisateurs, statistiques MVP et journaux d’audit.

## Comptes de démonstration (seed dev)

Mot de passe commun : `CampusDev2026!`
- `admin@iaicameroun.cm` (`SUPER_ADMIN`, `ADMINISTRATION`)
- `moderateur@iaicameroun.cm` (`MODERATOR`)
- `enseignant@iaicameroun.cm` (`TEACHER`)
- `etudiant@iaicameroun.cm` (`STUDENT`)

## Vérification

```bash
npm run build
npm run lint
npm test
```
