# metrima χωρίς Claude: οδηγός

Η εφαρμογή τρέχει **δωρεάν** και **δεν χρειάζεται συνδρομή Claude** για να δουλεύει.
Εδώ είναι ό,τι χρειάζεσαι για να τη συντηρείς μόνος σου.

**Η εφαρμογή:** https://metrima-nickmicha.vercel.app (ή https://metrima.vercel.app)

## Τι κοστίζει: τίποτα

| Κομμάτι | Τι κάνει | Πλάνο | Κόστος |
| --- | --- | --- | --- |
| Vercel (project `metrima`) | Φιλοξενεί την εφαρμογή | Hobby | 0 € |
| Supabase (project `metrima`) | Λογαριασμοί και συγχρονισμός δεδομένων | Free | 0 € |
| Google Gemini (προαιρετικό) | Ανάγνωση φωτογραφίας τιμών και «Πες μου τι άλλαξε» | Δωρεάν πλάνο | 0 € |

Χωρίς κλειδί Gemini **όλα τα υπόλοιπα δουλεύουν κανονικά**: προϊόντα, συνταγές, υλικά, τιμολόγια, food cost, Glovo,
«τι θα γίνει αν ακριβύνει», πολλά business, offline. Μόνο τα δύο κουμπιά AI λένε ότι δεν είναι ενεργά.

Καλό είναι να ξέρεις:
- **Supabase Free:** αν δεν γίνει καμία κίνηση για 7 μέρες, το project μπαίνει σε παύση. Γι' αυτό το Vercel το «ξυπνάει»
  μόνο του κάθε πρωί (`api/keepalive.js`, ρύθμιση `crons` στο `vercel.json`). Αν παρ' όλα αυτά δεις ότι η σύνδεση δεν δουλεύει,
  μπες στο https://supabase.com/dashboard/project/huvukgybzqvgvliizftx και πάτα **Restore project** (δωρεάν· τα δεδομένα μένουν).
- **Gemini δωρεάν πλάνο:** η Google μπορεί να χρησιμοποιεί ό,τι στέλνεις (φωτογραφίες τιμολογίων, ονόματα υλικών) για να βελτιώνει
  τα προϊόντα της. Αν δεν το θέλεις, μην βάλεις κλειδί: η εφαρμογή δουλεύει και χωρίς.
- **Vercel Hobby:** οι όροι του το προορίζουν για προσωπική, μη εμπορική χρήση. Αν η εφαρμογή γίνει εργαλείο για πολλά μαγαζιά ή
  την πουλήσεις, μετέφερέ τη σε Netlify ή Cloudflare Pages (και τα δύο έχουν δωρεάν πλάνο). Είναι στατική σελίδα: αρκεί να ανεβάσεις τον φάκελο `app/`.

## Πριν λήξει το Claude Pro

1. **Μετέφερε τα δεδομένα από την έκδοση μέσα στο Claude** (αν έγραψες εκεί κάτι):
   άνοιξε https://claude.ai/artifact/5nvaVCCMSqoi6PmYzgQRjA → Ρυθμίσεις → **Λήψη αντιγράφου**.
   Μετά άνοιξε https://metrima-nickmicha.vercel.app → Ρυθμίσεις → **Εισαγωγή αρχείου**.
   Από εδώ και πέρα χρησιμοποίησε **μόνο** την έκδοση του Vercel.
2. **Εγκατάστησέ την στο κινητό:** άνοιξε τη διεύθυνση και πάτα «Εγκατάσταση» (iPhone: Κοινή χρήση → Προσθήκη στην οθόνη Αφετηρίας).
3. **Φτιάξε λογαριασμό** μέσα στην εφαρμογή (Ρυθμίσεις → Σύνδεση), για να έχεις τα δεδομένα σε κάθε συσκευή.

## Ρυθμίσεις που κάνεις μία φορά

### Site URL (για τα email επιβεβαίωσης και επαναφοράς κωδικού)
https://supabase.com/dashboard/project/huvukgybzqvgvliizftx/auth/url-configuration
- **Site URL:** `https://metrima-nickmicha.vercel.app`
- **Redirect URLs:** πρόσθεσε `https://metrima-nickmicha.vercel.app/**` και `https://metrima.vercel.app/**`

### Δωρεάν κλειδί Gemini (για φωτογραφία τιμών και «Πες μου τι άλλαξε»)
1. Μπες στο https://aistudio.google.com με λογαριασμό Google → **Get API key** → **Create API key**.
2. Αντέγραψέ το (μην το στείλεις σε κανέναν, ούτε σε chat).
3. https://supabase.com/dashboard/project/huvukgybzqvgvliizftx/functions/secrets → **Add new secret**
   - Name: `GEMINI_API_KEY`
   - Value: το κλειδί
4. Τέλος. Δεν χρειάζεται redeploy. Δοκίμασε «Πες μου τι άλλαξε» στην Αρχική.

Προαιρετικά: secret `GEMINI_MODEL` για άλλο μοντέλο (προεπιλογή `gemini-2.5-flash`· π.χ. `gemini-2.5-flash-lite` για πιο γρήγορο).
Αν κάποτε θέλεις το Claude αντί για το Gemini, βάλε `ANTHROPIC_API_KEY` (χρεώνεται ανά χρήση) και σβήσε το `GEMINI_API_KEY`.

Όρια μέσα στην εφαρμογή: 40 φωτογραφίες και 200 μηνύματα βοηθού την ημέρα ανά χρήστη.
Αν το Gemini απαντήσει «το δωρεάν όριο εξαντλήθηκε», περίμενε λίγο και ξαναδοκίμασε.

## Πώς αλλάζεις κάτι στην εφαρμογή

Ο κώδικας είναι στο GitHub: `nikosmicha/Second_brain-nickmicha`, branch **`ccr-7ac6f8b6-indhhq`**.
Το Vercel, σε κάθε deploy, κατεβάζει τον φάκελο `app/` από αυτό το branch. **Μην το σβήσεις.**

1. Άλλαξε το αρχείο στο GitHub (π.χ. `app/index.html`, κουμπί ✏️ στη σελίδα του αρχείου), στο branch `ccr-7ac6f8b6-indhhq`.
2. Άλλαξε και τον αριθμό στο `app/sw.js` (`const VERSION = 'metrima-v8'` → `v9`), ώστε τα κινητά να πάρουν τη νέα έκδοση.
3. Vercel → project `metrima` → **Deployments** → στο πάνω πάνω deployment `⋯` → **Redeploy**.

Αν θέλεις να γίνεται αυτόματα σε κάθε αλλαγή: Vercel → `metrima` → Settings → **Git** → Connect → το repo,
Production Branch `ccr-7ac6f8b6-indhhq` (ή `main` αν κάνεις merge), και στο Settings → **Build** βάλε
Build Command `mkdir -p out && cp -r app/. out/` (Output Directory `out`, Install Command `echo skip`).

Για δοκιμή στον υπολογιστή: `cd app && python3 -m http.server` και άνοιξε http://localhost:8000.

## Τι σταματά χωρίς Claude

- Η έκδοση μέσα στο Claude (artifact) και οι εντολές `/kataxorisi`, `/mina`, `/kostos` του Claude Code. Γι' αυτό μεταφέρεις τα δεδομένα (βλ. πάνω).
- Η γραμμή εντολών `python3 -m metrima ...` δουλεύει χωρίς Claude (Python 3.11+, βλ. README).
- Οι λειτουργίες AI της εφαρμογής δεν εξαρτώνται από το Claude Pro: δουλεύουν με το δωρεάν Gemini.

## Πού είναι τι

| Θέλω να… | Πήγαινε |
| --- | --- |
| Δω αν τρέχει το site | https://vercel.com/nickmicha/metrima |
| Δω χρήστες / δεδομένα | https://supabase.com/dashboard/project/huvukgybzqvgvliizftx (Authentication, Table Editor) |
| Βάλω / αλλάξω κλειδί AI | …/functions/secrets (βλ. πάνω) |
| Ελέγξω το καθημερινό ping | https://metrima-nickmicha.vercel.app/api/keepalive (πρέπει να γράφει `"ok":true`) |
| Κρατήσω αντίγραφο | Εφαρμογή → Ρυθμίσεις → Λήψη αντιγράφου (καλό κάθε μήνα) |
