# Ταμείο: AI CFO για ελληνικές επιχειρήσεις

Εγκαταστάσιμη εφαρμογή (PWA) για κινητό. Δείχνει για κάθε επιχείρηση **τζίρο**, **πραγματικό καθαρό κέρδος** και **διαθέσιμο ταμείο**: όσα μένουν αφού αφαιρεθούν ο ΦΠΑ, οι εισφορές και ο φόρος που έρχεται. Κάθε χρήστης έχει δικό του λογαριασμό και όσες επιχειρήσεις θέλει, με εναλλαγή τύπου Linear και συγκεντρωτική εικόνα.

- **Δεδομένα:** myDATA (ΑΑΔΕ, μόνο ανάγνωση), αρχεία τράπεζας CSV/Excel, φωτογραφία ή PDF παραστατικού (AI), χειροκίνητη καταχώριση
- **Ουρά ελέγχου:** κατηγοριοποίηση με κανόνες ανά ΑΦΜ, αντιστοίχιση πληρωμών με τιμολόγια, καταγραφή πληρωμών ΦΠΑ/ΕΦΚΑ
- **Κουμπαράς φόρων:** ΦΠΑ ανά περίοδο με πιστωτικό, φόρος εισοδήματος ανά κλίμακα, προθεσμίες, πρόβλεψη ταμείου 30/60/90 ημερών
- **AI Βοηθός** στα ελληνικά, μόνο για την επιλεγμένη επιχείρηση. Τα ποσά τα υπολογίζει η εφαρμογή, όχι το μοντέλο, και οι απαντήσεις παραπέμπουν στα παραστατικά.
- **Demo επιχείρηση** με ένα κουμπί: 12 μήνες ρεαλιστικά δεδομένα, που σβήνονται με ένα κουμπί

Η αρχιτεκτονική και το μοντέλο ασφάλειας είναι στο [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

> Οι φορολογικές εκτιμήσεις βασίζονται στο φορολογικό προφίλ που ορίζει ο χρήστης και **δεν αντικαθιστούν τον λογιστή**.

## Τοπική ανάπτυξη

Χρειάζονται Node 22 και Docker.

```bash
npm install
npm run db:start              # τοπικό Supabase (Postgres, Auth, Mailpit για τα email)
cp .env.example .env.local    # συμπλήρωσε με τις τιμές του `npx supabase status`
npm run dev                   # http://127.0.0.1:3000
```

Τα email σύνδεσης (magic link) εμφανίζονται στο Mailpit: http://127.0.0.1:54324

### Έλεγχοι

```bash
npm run lint && npm run typecheck
npm test                      # υπολογισμοί, parsers, κρυπτογράφηση, εναλλαγή επιχείρησης χωρίς διαρροή
npm run test:integration      # απομόνωση μεταξύ χρηστών πάνω σε πραγματική βάση με RLS
npm run build
npm run test:e2e              # Playwright σε 390×844 (θέλει `npm run build` και τρέχον Supabase)
```

## Ανάπτυξη σε Vercel + Supabase (δωρεάν)

### 1. Supabase
1. Νέο project στο [supabase.com](https://supabase.com), περιοχή **Central EU (Frankfurt)**.
2. Εφάρμοσε το σχήμα της βάσης:
   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>
   npx supabase db push
   ```
3. **Authentication, URL Configuration**:
   - Site URL: `https://<το-domain-σου>`
   - Redirect URLs: `https://<το-domain-σου>/auth/callback` και, για τα preview της Vercel, `https://*-<ομάδα>.vercel.app/auth/callback`
4. **Authentication, Providers**:
   - Το Email είναι ήδη ενεργό.
   - Για Google, βάλε Client ID και Secret από το Google Cloud Console. Το redirect URI στο Google είναι `https://<project-ref>.supabase.co/auth/v1/callback`.
5. Το δωρεάν SMTP του Supabase στέλνει λίγα email την ώρα. Για περισσότερους χρήστες σύνδεσε δωρεάν SMTP (π.χ. Resend ή Brevo) στο **Authentication, SMTP**.

### 2. Vercel
1. Στο [vercel.com](https://vercel.com) κάνε Import αυτό το repository (Framework: Next.js).
2. Environment Variables, με τις τιμές από Supabase **Project Settings, API**:

| Μεταβλητή | Τιμή |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon ή publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role ή secret key (**μόνο** εδώ, ποτέ με `NEXT_PUBLIC_`) |
| `APP_ENCRYPTION_KEY` | `openssl rand -base64 32`. **Κράτα αντίγραφο**: αν χαθεί, τα αποθηκευμένα κλειδιά myDATA δεν διαβάζονται. |
| `ADMIN_EMAILS` | το email σου (μπαίνεις χωρίς κωδικό και βλέπεις τη σελίδα προσκλήσεων) |
| `GEMINI_API_KEY` | δωρεάν κλειδί από το [Google AI Studio](https://aistudio.google.com/apikey) (προαιρετικό) |
| `CRON_SECRET` | `openssl rand -hex 16` |
| `MYDATA_ENV` | `production` |

3. Deploy. Αν ο λογαριασμός Vercel δεν είναι συνδεδεμένος με το GitHub, γίνεται και χωρίς σύνδεση, αφού το repository είναι δημόσιο: ορίζεις στο project ως Install Command
   `curl -fsSL https://codeload.github.com/<owner>/<repo>/tar.gz/<commit> | tar xz --strip-components=1 && npm ci`
   και ανεβάζεις μόνο `package.json` και `vercel.json`. Η Vercel κατεβάζει τον κώδικα του συγκεκριμένου commit την ώρα του build.
   Πάρε το `https://<project>.vercel.app` και πρόσθεσέ το στα Site και Redirect URLs του Supabase (βήμα 1.3).
4. Το `vercel.json` τρέχει κάθε μέρα το `/api/cron/daily`. Συγχρονίζει το myDATA όλων των επιχειρήσεων και κρατά ενεργό το δωρεάν project του Supabase, που αλλιώς παγώνει μετά από 7 ημέρες αδράνειας.

Χωρίς τις μεταβλητές του Supabase το app δεν σπάει. Οι δημόσιες σελίδες ανοίγουν και η σύνδεση γράφει ότι οι λογαριασμοί ενεργοποιούνται σύντομα.

### 3. Backups (προαιρετικό, συνιστάται)
Το δωρεάν πακέτο του Supabase δεν κρατά backups. Πρόσθεσε στο GitHub repository τα secrets `SUPABASE_DB_URL` (Session pooler connection string) και `BACKUP_PASSPHRASE`. Το workflow `Nightly database backup` κρατά κρυπτογραφημένο αντίγραφο κάθε βράδυ, για 14 ημέρες.

### 4. Πρόσβαση για άλλους
- Από προεπιλογή χρειάζεται **κωδικός πρόσκλησης**. Στη σελίδα `/admin` φτιάχνεις κωδικούς και τους στέλνεις μαζί με το link.
- Από την ίδια σελίδα μπορείς να ανοίξεις την εγγραφή σε όλους.
- Στο κινητό, ο χρήστης ανοίγει το link και πατά **Προσθήκη στην αρχική οθόνη**: Safari, Κοινοποίηση στο iPhone, ή το μενού ⋮ στο Chrome Android.

### Κόστος
- **0 €** με Vercel Hobby, Supabase Free και Gemini free tier.
- Το Vercel Hobby είναι για μη εμπορική χρήση. Αν η εφαρμογή γίνει προϊόν, χρειάζεται Vercel Pro.
- Στο δωρεάν πακέτο του Gemini η Google μπορεί να χρησιμοποιεί τα δεδομένα για βελτίωση των μοντέλων της. Γι' αυτό η πολιτική απορρήτου το λέει, και κάθε χρήστης μπορεί να βάλει δικό του κλειδί από πληρωμένο λογαριασμό.
