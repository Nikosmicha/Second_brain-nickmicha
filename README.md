# metrima: τα οικονομικά της δουλειάς σου, καθαρά

Τοπική εφαρμογή για ελεύθερους επαγγελματίες και μικρές επιχειρήσεις. Καταγράφεις έσοδα και έξοδα,
συγκρίνεις με τους προηγούμενους μήνες και αποφασίζεις. Python 3.11+, χωρίς εξαρτήσεις, δεδομένα σε SQLite (`data/metrima.db`).

Είναι εμπνευσμένη από τις δημόσιες λειτουργίες του dataviewr.gr (βλ. [docs/RESEARCH.md](docs/RESEARCH.md)).

## Γρήγορη αρχή

```bash
python3 -m metrima init --plan solo --vat 0          # ή --plan business --vat 13
python3 -m metrima esoda 120 --pigi e-food --tips 6 --ores 5 --pelates 11
python3 -m metrima exoda 25 --katigoria Καύσιμα --fpa 24
python3 -m metrima pagia add ΕΦΚΑ 245 --katigoria ΕΦΚΑ --day 28
python3 -m metrima stoxos 2500
python3 -m metrima episkopisi          # πώς πάει ο μήνας
python3 -m metrima sygkrisi            # vs προηγούμενο μήνα και πέρσι
python3 -m metrima imeres              # καλύτερη μέρα της εβδομάδας
python3 -m metrima anafora             # reports/YYYY-MM.html
```

Θες να τη δεις γεμάτη; `METRIMA_DB=/tmp/demo.db python3 -m metrima demo business`

## Μέσα από το Claude Code

Άνοιξε το repo στο Claude Code και μίλα φυσικά: «σήμερα έβγαλα 120 από efood, 5 ώρες, έβαλα και 20 βενζίνη».
Το [CLAUDE.md](CLAUDE.md) εξηγεί στο Claude πώς να το μεταφράζει σε εντολές. Υπάρχουν και έτοιμες εντολές:

- `/kataxorisi <περιγραφή>`: καταχώρηση από φυσική γλώσσα
- `/mina [YYYY-MM]`: σύνοψη του μήνα με σχόλια
- `/kostos <συνταγή>`: κοστολόγηση πιάτου ή ροφήματος

## Όλες οι εντολές

| Εντολή | Τι κάνει |
| --- | --- |
| `esoda`, `exoda`, `lista`, `delete` | καταχωρήσεις |
| `pagia [add|list|post|off]` | πάγια που μπαίνουν αυτόματα κάθε μήνα |
| `stoxos` | στόχος εσόδων |
| `episkopisi`, `sygkrisi`, `imeres`, `piges`, `poreia` | ανάλυση |
| `anafora` | αναφορά HTML |
| `import file.csv --kind income|expense` | εισαγωγή από Excel/CSV (στήλες: ημερομηνία, ποσό, πηγή/κατηγορία, tips, ώρες...) |
| `kostologisi` | κοστολόγηση συνταγής (food cost, περιθώριο, τιμή για περιθώριο) |
| `timologio`, `pliromi`, `ypoloipa`, `times` | αγορές, προμηθευτές, υπόλοιπα, ιστορικό τιμών (Business) |
| `proion [add|list|show|price]`, `eidopoiiseis` | κοστολόγιο προϊόντων και ειδοποιήσεις όταν ακριβαίνει υλικό (Business) |
| `xristis` | χρήστες με PIN (Business) |

Κάθε εντολή δέχεται `--json` και `--db path`. `python3 -m metrima <εντολή> -h` για λεπτομέρειες.

## Tests

```bash
python3 -m unittest discover -s tests
```

## Επόμενα βήματα

Το πλάνο για web/κινητό εφαρμογή είναι στο [docs/ROADMAP.md](docs/ROADMAP.md).
