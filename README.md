# Second Brain

Τοπική εφαρμογή σημειώσεων για **Windows και Android**, με AI μοντέλο (Qwen) που τρέχει **μέσα στην εφαρμογή, χωρίς internet**. Οι σημειώσεις είναι απλά αρχεία `.md` στη συσκευή σου.

> Κατάσταση: **Phase 0**, δοκιμή των βασικών στις πραγματικές συσκευές. Το πλάνο είναι στο [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Εγκατάσταση
Κατέβασε το installer των Windows ή το APK για Android από τα [Releases](../../releases).

## Για προγραμματιστές

| Εντολή | Τι κάνει |
|---|---|
| `pnpm install` | Εγκαθιστά τα πακέτα (Node 22+, pnpm 10) |
| `pnpm dev:web` | Ανοίγει το UI στον browser με ψεύτικο μοντέλο, για γρήγορη ανάπτυξη |
| `pnpm tauri dev` | Τρέχει την πραγματική εφαρμογή σε υπολογιστή (χρειάζεται Rust) |
| `pnpm test` | Tests του data layer (αρχεία, αναζήτηση, ανάκτηση context) |
| `pnpm test:rust` | Tests του native κομματιού (Rust) |
| `pnpm lint` · `pnpm typecheck` · `pnpm build` | Έλεγχοι και build |

Δομή: `packages/core` (λογική, χωρίς UI) · `packages/platform-node` (υλοποίηση για tests) · `apps/app` (UI σε React + Tauri app σε Rust).

**Ποτέ στο repo:** σημειώσεις, μοντέλα (`.gguf`), κλειδιά. Το ελέγχει το `pnpm check:secrets` και το CI.
