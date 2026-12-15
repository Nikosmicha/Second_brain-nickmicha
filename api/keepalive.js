// Καθημερινό "ping" στη βάση Supabase, για να μη μπαίνει σε παύση το δωρεάν project
// (τα δωρεάν projects σταματούν μετά από 7 μέρες χωρίς καμία κίνηση).
// Το τρέχει το Vercel Cron μία φορά τη μέρα (δες vercel.json). Δεν διαβάζει δεδομένα κανενός:
// χωρίς σύνδεση, οι κανόνες RLS επιστρέφουν κενή λίστα, αλλά η βάση δέχεται ένα ερώτημα.
const SUPABASE_URL = 'https://huvukgybzqvgvliizftx.supabase.co';
const PUBLISHABLE_KEY = 'sb_publishable_Yr937tg62j37PVqrgbP_wg_-44gxG4E'; // δημόσιο κλειδί, το ίδιο με της εφαρμογής

module.exports = async (req, res) => {
  const started = Date.now();
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/businesses?select=id&limit=1`, {
      headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${PUBLISHABLE_KEY}` },
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(r.ok ? 200 : 502).json({ ok: r.ok, status: r.status, ms: Date.now() - started });
  } catch (e) {
    res.status(502).json({ ok: false, error: String(e && e.message || e) });
  }
};
