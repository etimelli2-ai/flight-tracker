# Flight Tracker Backend

## Déploiement sur Railway (gratuit)

### Étape 1 — Préparer le dossier

Assure-toi que ton dossier backend contient :
```
flight-tracker-backend/
├── server.js          ← le serveur modifié
├── package.json
├── railway.toml
├── .gitignore
└── airports.json      ← ⚠️ à copier depuis ton projet original !
```

> **Important** : copie ton fichier `airports.json` dans ce dossier avant de continuer.

---

### Étape 2 — Créer un dépôt GitHub

```bash
cd flight-tracker-backend
git init
git add .
git commit -m "Initial commit"
```

Puis sur GitHub.com :
1. Clique **New repository**
2. Nomme-le `flight-tracker-backend`
3. **Ne coche pas** "Add README" (le dépôt doit être vide)
4. Copie les commandes affichées et exécute-les :

```bash
git remote add origin https://github.com/TON_PSEUDO/flight-tracker-backend.git
git branch -M main
git push -u origin main
```

---

### Étape 3 — Déployer sur Railway

1. Va sur **[railway.app](https://railway.app)** → connecte-toi avec GitHub
2. Clique **New Project → Deploy from GitHub repo**
3. Sélectionne `flight-tracker-backend`
4. Railway détecte automatiquement Node.js et lance `node server.js`

**Variables d'environnement à ajouter dans Railway :**
(Settings → Variables)

| Variable | Valeur | Obligatoire |
|---|---|---|
| `NODE_ENV` | `production` | ✅ |
| `FRONTEND_URL` | `https://ton-site.vercel.app` | ✅ |
| `AVWX_TOKEN` | ton token avwx.rest | ❌ (METAR optionnel) |

5. Après le déploiement, Railway te donne une URL du type :
   ```
   https://flight-tracker-backend-production.up.railway.app
   ```

---

### Étape 4 — Déployer le frontend sur Vercel

1. Dans ton projet React, mets à jour l'URL du backend dans `MapView.jsx` :

Remplace :
```js
fetch("http://localhost:3001/flights")
```
Par :
```js
fetch(`${import.meta.env.VITE_API_URL}/flights`)
```

Et crée un fichier `.env.production` à la racine du frontend :
```env
VITE_API_URL=https://flight-tracker-backend-production.up.railway.app
```

2. Déploie sur Vercel :
```bash
npm install -g vercel
vercel --prod
```

3. Dans Vercel → Settings → Environment Variables, ajoute :
   - `VITE_API_URL` = ton URL Railway

---

### Vérification

Une fois en ligne, teste ces URLs dans ton navigateur :
- `https://TON_URL_RAILWAY.up.railway.app/health` → `{"status":"ok"}`
- `https://TON_URL_RAILWAY.up.railway.app/flights` → tableau JSON d'avions
