# Connecté le Campus — API

Backend du MVP décrit dans l’étude stratégique : monolithe modulaire Node.js (NestJS) et PostgreSQL.

Le périmètre de cette première base est celui du mois 2 de la feuille de route : environnement, base de données, et le modèle des comptes, rôles et profils. L’authentification, la bibliothèque académique et les actualités viennent ensuite.

## Outils

| Outil | Rôle | Version installée localement |
| --- | --- | --- |
| Node.js | Runtime | 26 LTS, dans `~/.local/node` |
| npm | Paquets | livré avec Node.js |
| NestJS | Cadre de l’API | dépendances du projet |
| Prisma | Accès PostgreSQL et migrations | dépendances du projet |
| PostgreSQL | Base de données | 19, préfixe `~/.local/pgsql` |
| Docker Compose | Autre façon de lancer PostgreSQL | `docker-compose.yml`, si Docker est installé |

Les binaires sont dans l’espace utilisateur parce que l’installation système demande un mot de passe sudo. Pour les retrouver dans un nouveau terminal, le fichier `~/.bashrc` ajoute Node.js et PostgreSQL au `PATH`.

## Base locale

Le cluster de développement est dans `~/.local/share/connecte-le-campus/pgdata`. Il n’écoute que sur `127.0.0.1:5432`.

```bash
cd backend
bash scripts/postgres-local.sh status
bash scripts/postgres-local.sh start
bash scripts/postgres-local.sh stop
```

Le mot de passe du rôle applicatif `campus` est dans `backend/.env` (non versionné). Le mot de passe du superutilisateur `postgres` est dans `~/.local/share/connecte-le-campus/superuser.password`.

Avec Docker, à la place du cluster local :

```bash
docker compose up -d
```

Le mot de passe du fichier Compose est `campus_dev_change_me`. Alignez alors `DATABASE_URL` dans `.env`. N’utilisez pas les deux serveurs en même temps : ils prennent le même port.

## Lancer l’API

```bash
cd backend
npm install
npx prisma migrate dev
npm run start:dev
```

Santé de l’API et de la base : [http://127.0.0.1:3000/api/health](http://127.0.0.1:3000/api/health)

## Modèle déjà créé

- `users` : compte, mot de passe haché (colonne prête), statut
- `user_roles` : rôles cumulables (étudiant, enseignant, administration, responsable de communauté, vendeur, recruteur, modérateur, superadministrateur)
- `profiles` : identité, filière et niveau, pour le futur tableau de bord

## Suite prévue, dans l’ordre du MVP

1. Inscription, connexion, récupération d’accès, hachage des mots de passe
2. Bibliothèque académique : documents, métadonnées, validation, téléchargement
3. Actualités et événements
4. Administration : utilisateurs, contenus, signalements

Marketplace, troc, communautés avancées, messagerie et opportunités restent après le MVP, comme le recommande l’étude.
