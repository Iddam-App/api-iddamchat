"""
Import Bible data (books, chapters, verses) into the database.

Spanish (es): RVR1960 from github.com/xtiam57/church-utils
English (en): KJV from github.com/wldeh/bible-api
"""
import json
import urllib.request

from django.core.management.base import BaseCommand
from django.utils.text import slugify

from apps.bible.models import BibleBook, BibleChapter, BibleVerse

# ── Spanish RVR1960 source ──────────────────────────────────────────
RVR_BASE = 'https://raw.githubusercontent.com/xtiam57/church-utils/master/dist/biblia'
RVR_INDEX = f'{RVR_BASE}/index.json'

# ── English KJV source ──────────────────────────────────────────────
KJV_BASE = 'https://raw.githubusercontent.com/wldeh/bible-api/main/bibles/en-kjv/books'

# Book key mapping: Spanish key → KJV directory name
KJV_BOOK_KEYS = {
    'genesis': 'genesis', 'exodo': 'exodus', 'levitico': 'leviticus',
    'numeros': 'numbers', 'deuteronomio': 'deuteronomy', 'josue': 'joshua',
    'jueces': 'judges', 'rut': 'ruth', '1_samuel': '1samuel',
    '2_samuel': '2samuel', '1_reyes': '1kings', '2_reyes': '2kings',
    '1_cronicas': '1chronicles', '2_cronicas': '2chronicles', 'esdras': 'ezra',
    'nehemias': 'nehemiah', 'ester': 'esther', 'job': 'job',
    'salmos': 'psalms', 'proverbios': 'proverbs', 'eclesiastes': 'ecclesiastes',
    'cantares': 'songofsolomon', 'isaias': 'isaiah', 'jeremias': 'jeremiah',
    'lamentaciones': 'lamentations', 'ezequiel': 'ezekiel', 'daniel': 'daniel',
    'oseas': 'hosea', 'joel': 'joel', 'amos': 'amos', 'abdias': 'obadiah',
    'jonas': 'jonah', 'miqueas': 'micah', 'nahum': 'nahum',
    'habacuc': 'habakkuk', 'sofonias': 'zephaniah', 'hageo': 'haggai',
    'zacarias': 'zechariah', 'malaquias': 'malachi',
    'mateo': 'matthew', 'marcos': 'mark', 'lucas': 'luke', 'juan': 'john',
    'hechos': 'acts', 'romanos': 'romans', '1_corintios': '1corinthians',
    '2_corintios': '2corinthians', 'galatas': 'galatians', 'efesios': 'ephesians',
    'filipenses': 'philippians', 'colosenses': 'colossians',
    '1_tesalonicenses': '1thessalonians', '2_tesalonicenses': '2thessalonians',
    '1_timoteo': '1timothy', '2_timoteo': '2timothy', 'tito': 'titus',
    'filemon': 'philemon', 'hebreos': 'hebrews', 'santiago': 'james',
    '1_pedro': '1peter', '2_pedro': '2peter', '1_juan': '1john',
    '2_juan': '2john', '3_juan': '3john', 'judas': 'jude',
    'apocalipsis': 'revelation',
}

# English book names (by order 1-66)
EN_BOOK_NAMES = {
    1: ('Genesis', 'Gen'), 2: ('Exodus', 'Exod'), 3: ('Leviticus', 'Lev'),
    4: ('Numbers', 'Num'), 5: ('Deuteronomy', 'Deut'), 6: ('Joshua', 'Josh'),
    7: ('Judges', 'Judg'), 8: ('Ruth', 'Ruth'), 9: ('1 Samuel', '1Sam'),
    10: ('2 Samuel', '2Sam'), 11: ('1 Kings', '1Kgs'), 12: ('2 Kings', '2Kgs'),
    13: ('1 Chronicles', '1Chr'), 14: ('2 Chronicles', '2Chr'), 15: ('Ezra', 'Ezra'),
    16: ('Nehemiah', 'Neh'), 17: ('Esther', 'Esth'), 18: ('Job', 'Job'),
    19: ('Psalms', 'Ps'), 20: ('Proverbs', 'Prov'), 21: ('Ecclesiastes', 'Eccl'),
    22: ('Song of Solomon', 'Song'), 23: ('Isaiah', 'Isa'), 24: ('Jeremiah', 'Jer'),
    25: ('Lamentations', 'Lam'), 26: ('Ezekiel', 'Ezek'), 27: ('Daniel', 'Dan'),
    28: ('Hosea', 'Hos'), 29: ('Joel', 'Joel'), 30: ('Amos', 'Amos'),
    31: ('Obadiah', 'Obad'), 32: ('Jonah', 'Jonah'), 33: ('Micah', 'Mic'),
    34: ('Nahum', 'Nah'), 35: ('Habakkuk', 'Hab'), 36: ('Zephaniah', 'Zeph'),
    37: ('Haggai', 'Hag'), 38: ('Zechariah', 'Zech'), 39: ('Malachi', 'Mal'),
    40: ('Matthew', 'Matt'), 41: ('Mark', 'Mark'), 42: ('Luke', 'Luke'),
    43: ('John', 'John'), 44: ('Acts', 'Acts'), 45: ('Romans', 'Rom'),
    46: ('1 Corinthians', '1Cor'), 47: ('2 Corinthians', '2Cor'),
    48: ('Galatians', 'Gal'), 49: ('Ephesians', 'Eph'),
    50: ('Philippians', 'Phil'), 51: ('Colossians', 'Col'),
    52: ('1 Thessalonians', '1Thes'), 53: ('2 Thessalonians', '2Thes'),
    54: ('1 Timothy', '1Tim'), 55: ('2 Timothy', '2Tim'), 56: ('Titus', 'Titus'),
    57: ('Philemon', 'Phlm'), 58: ('Hebrews', 'Heb'), 59: ('James', 'Jas'),
    60: ('1 Peter', '1Pet'), 61: ('2 Peter', '2Pet'), 62: ('1 John', '1Jn'),
    63: ('2 John', '2Jn'), 64: ('3 John', '3Jn'), 65: ('Jude', 'Jude'),
    66: ('Revelation', 'Rev'),
}


def clean_verse_text(text):
    """Strip markdown-like formatting from verse text."""
    import re
    # Remove leading/trailing underscores used as italic/bold markers
    text = re.sub(r'(?<!\w)_+|_+(?!\w)', '', text)
    # Collapse multiple spaces
    text = re.sub(r' {2,}', ' ', text)
    return text.strip()


def fetch_json(url, retries=3):
    import time
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'IddamChat/1.0'})
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode())
        except Exception as e:
            if attempt < retries - 1:
                time.sleep(2 ** attempt)  # 1s, 2s, 4s
            else:
                raise


class Command(BaseCommand):
    help = 'Import Bible data (books, chapters, verses)'

    def add_arguments(self, parser):
        parser.add_argument('--language', default='es', help='Language code (es, en)')
        parser.add_argument('--clear', action='store_true', help='Clear existing data for this language first')
        parser.add_argument('--fix-missing', action='store_true', help='Re-download chapters with 0 verses')

    def handle(self, *args, **options):
        lang = options['language']
        if lang not in ('es', 'en'):
            self.stderr.write(self.style.ERROR(f'Unsupported language: {lang}'))
            return

        if options['clear']:
            count = BibleBook.objects.filter(language=lang).count()
            BibleBook.objects.filter(language=lang).delete()
            self.stdout.write(f'Cleared {count} books for language={lang}')

        if options['fix_missing']:
            self._fix_missing(lang)
            return

        if lang == 'es':
            self._import_spanish()
        else:
            self._import_english()

    def _import_spanish(self):
        """Import RVR1960 from xtiam57/church-utils."""
        self.stdout.write('Downloading RVR1960 index...')
        index = fetch_json(RVR_INDEX)

        total_verses = 0
        for book_info in index:
            testament = 'AT' if book_info['testament'] == 'A.T.' else 'NT'
            slug = f"{slugify(book_info['key'])}-es"
            order = book_info['number']

            if BibleBook.objects.filter(slug=slug, language='es').exists():
                self.stdout.write(f'  Skipping {book_info["shortTitle"]} (already exists)')
                continue

            self.stdout.write(f'  Importing {book_info["shortTitle"]}...')

            # Download book data
            book_url = f'{RVR_BASE}/{book_info["key"]}.json'
            chapters_data = fetch_json(book_url)

            book = BibleBook.objects.create(
                name=book_info['shortTitle'],
                abbreviation=book_info['abbr'],
                slug=slug,
                testament=testament,
                order=order,
                total_chapters=len(chapters_data),
                language='es',
            )

            verse_objects = []
            for ch_idx, verses in enumerate(chapters_data, start=1):
                chapter = BibleChapter.objects.create(
                    book=book,
                    number=ch_idx,
                    total_verses=len(verses),
                )
                for v_idx, text in enumerate(verses, start=1):
                    verse_objects.append(BibleVerse(
                        chapter=chapter,
                        number=v_idx,
                        text=clean_verse_text(text),
                    ))

            BibleVerse.objects.bulk_create(verse_objects, batch_size=500)
            total_verses += len(verse_objects)

        self.stdout.write(self.style.SUCCESS(
            f'RVR1960 import complete — {total_verses} verses'
        ))

    def _import_english(self):
        """Import KJV from wldeh/bible-api."""
        # First get the Spanish index to know book order & chapter counts
        self.stdout.write('Downloading book index...')
        index = fetch_json(RVR_INDEX)

        total_verses = 0
        for book_info in index:
            order = book_info['number']
            en_name, en_abbr = EN_BOOK_NAMES[order]
            kjv_key = KJV_BOOK_KEYS.get(book_info['key'])
            if not kjv_key:
                self.stderr.write(f'  No KJV mapping for {book_info["key"]}')
                continue

            slug = f"{slugify(kjv_key)}-en"
            testament = 'AT' if book_info['testament'] == 'A.T.' else 'NT'

            if BibleBook.objects.filter(slug=slug, language='en').exists():
                self.stdout.write(f'  Skipping {en_name} (already exists)')
                continue

            self.stdout.write(f'  Importing {en_name}...')

            # Download all chapters for this book
            num_chapters = book_info['chapters']
            all_chapters = {}
            for ch_num in range(1, num_chapters + 1):
                ch_url = f'{KJV_BASE}/{kjv_key}/chapters/{ch_num}.json'
                try:
                    ch_data = fetch_json(ch_url)
                    verses_list = ch_data.get('data', [])
                    # Deduplicate (the source sometimes has duplicates)
                    seen = set()
                    unique = []
                    for v in verses_list:
                        v_num = int(v['verse'])
                        if v_num not in seen:
                            seen.add(v_num)
                            unique.append(v)
                    all_chapters[ch_num] = unique
                except Exception as e:
                    self.stderr.write(f'    Error downloading {en_name} ch.{ch_num}: {e}')
                    all_chapters[ch_num] = []

            book = BibleBook.objects.create(
                name=en_name,
                abbreviation=en_abbr,
                slug=slug,
                testament=testament,
                order=order,
                total_chapters=num_chapters,
                language='en',
            )

            verse_objects = []
            for ch_num in range(1, num_chapters + 1):
                verses = all_chapters.get(ch_num, [])
                chapter = BibleChapter.objects.create(
                    book=book,
                    number=ch_num,
                    total_verses=len(verses),
                )
                for v in verses:
                    verse_objects.append(BibleVerse(
                        chapter=chapter,
                        number=int(v['verse']),
                        text=v['text'],
                    ))

            BibleVerse.objects.bulk_create(verse_objects, batch_size=500)
            total_verses += len(verse_objects)

        self.stdout.write(self.style.SUCCESS(
            f'KJV import complete — {total_verses} verses'
        ))

    def _fix_missing(self, lang):
        """Re-download chapters that have 0 verses (failed downloads)."""
        import time
        empty = BibleChapter.objects.filter(
            book__language=lang, total_verses=0,
        ).select_related('book')

        if not empty.exists():
            self.stdout.write('No empty chapters found.')
            return

        self.stdout.write(f'Found {empty.count()} empty chapters to fix...')
        fixed = 0

        for chapter in empty:
            book = chapter.book
            if lang == 'en':
                # Find KJV key from slug (e.g. "psalms-en" → "psalms")
                base_slug = book.slug.removesuffix('-en')
                kjv_key = None
                for k, v in KJV_BOOK_KEYS.items():
                    if slugify(v) == base_slug:
                        kjv_key = v
                        break
                if not kjv_key:
                    self.stderr.write(f'  No KJV key for {book.name}')
                    continue

                ch_url = f'{KJV_BASE}/{kjv_key}/chapters/{chapter.number}.json'
                self.stdout.write(f'  Fixing {book.name} ch.{chapter.number}...')
                time.sleep(1)  # Rate limit
                try:
                    ch_data = fetch_json(ch_url)
                    verses_list = ch_data.get('data', [])
                    seen = set()
                    unique = []
                    for v in verses_list:
                        v_num = int(v['verse'])
                        if v_num not in seen:
                            seen.add(v_num)
                            unique.append(v)

                    verse_objects = [
                        BibleVerse(chapter=chapter, number=int(v['verse']), text=v['text'])
                        for v in unique
                    ]
                    BibleVerse.objects.bulk_create(verse_objects, batch_size=500)
                    chapter.total_verses = len(verse_objects)
                    chapter.save(update_fields=['total_verses'])
                    fixed += 1
                    self.stdout.write(f'    → {len(verse_objects)} verses added')
                except Exception as e:
                    self.stderr.write(f'    Error: {e}')
            else:
                self.stderr.write(f'  fix-missing not needed for Spanish (complete source)')

        self.stdout.write(self.style.SUCCESS(f'Fixed {fixed} chapters'))
