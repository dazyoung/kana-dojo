#!/usr/bin/env python3
"""Build the server's dictionary (My words look-up) from JMdict.

Usage:  python3 -I tools/build_dictionary.py <JMdict_e.gz> server/dict/jmdict.txt

JMdict_e.gz is the English JMdict from EDRDG: https://www.edrdg.org/jmdict/edict_doc.html
(download http://ftp.edrdg.org/pub/Nihongo/JMdict_e.gz). It is the property of the Electronic Dictionary
Research and Development Group and is used under its licence (CC BY-SA 4.0):
https://www.edrdg.org/edrdg/licence.html. Re-run this now and then with a fresh download (the licence asks
for regular updates).

Writes one text file, one line per entry after a few comment lines (source, date, licence):

  rank TAB flags TAB kanji forms TAB readings TAB parts of speech TAB senses

- rank: how common the word is, lower is more common: 1–48 from JMdict's frequency bands (nf01–nf48),
  50 if it's marked common some other way (news1, ichi1, spec1, gai1), 60 for news2/ichi2/spec2/gai2, 99 otherwise.
- flags: "u" if the word is usually written in kana alone.
- kanji forms: separated by ";". A leading "~" marks an irregular, outdated or rare form, and "=" a search-only one:
  both are found when typed, but never shown as the word.
- readings: separated by ";", marked the same way. "@" then comma-separated numbers limits a reading to those kanji
  forms (counting from 0); "@" alone means it isn't a reading of any of them.
- A kanji form or reading less common than the entry's best ends in "#" and its own rank (九 is common read きゅう,
  not ここ: "ここ#99").
- parts of speech: JMdict's codes for the first sense, separated by ",", such as "v5r,vt" or "adj-i".
- senses: up to SENSES senses, separated by "|", each up to GLOSSES English glosses separated by ", ".

The server builds its look-up index from these lines when it first needs it (about half a second), so the file
holds no index. It's plain text on purpose: git stores a refreshed copy as small changes to the previous one,
where a compressed file would add its whole size again each time. Entries keep JMdict's order for the same reason.
"""
import gzip, re, sys, pathlib
import xml.etree.ElementTree as ET

SENSES, GLOSSES = 3, 3
src = pathlib.Path(sys.argv[1])
out = pathlib.Path(sys.argv[2])

ENTITY = re.compile(r'&([\w-]+);')
KEEP = {'amp', 'lt', 'gt', 'quot', 'apos'}
# Irregular, outdated or rare spellings: fine to find, but not to show as the word. (Ateji such as 寿司 and
# special readings such as 今日 → きょう are ordinary, so they aren't here.)
IRREGULAR_K = {'iK', 'oK', 'rK'}
IRREGULAR_R = {'ik', 'ok', 'rk'}
SEARCH_ONLY = {'sK', 'sk'}


def mark(form, inf, irregular):
    return ('=' if inf & SEARCH_ONLY else '~' if inf & irregular else '') + form


def with_rank(text, rank, best):
    # "form#rank" (before any "@" restriction) when the form is less common than the entry's best form
    if rank <= best:
        return text
    head, at, tail = text.partition('@')
    return f'{head}#{rank}{at}{tail}'


def rank_of(tags):
    best = 99
    for t in tags:
        if t.startswith('nf'):
            best = min(best, int(t[2:]))
        elif t.endswith('1'):
            best = min(best, 50)
        elif t.endswith('2'):
            best = min(best, 60)
    return best


def clean(s):
    return re.sub(r'[\t\n|;]', ' ', s or '').strip()


created = None
entries = []  # (rank, flags, kanji, readings, pos, senses)
parser = ET.XMLPullParser(events=('end',))


def handle(el):
    kanji, forms, ranks = [], [], []  # ranks: (kanji or reading, its rank)
    for k in el.findall('k_ele'):
        form = k.findtext('keb')
        forms.append(form)
        kanji.append(mark(form, {i.text for i in k.findall('ke_inf')}, IRREGULAR_K))
        ranks.append(rank_of([p.text for p in k.findall('ke_pri')]))
    readings, rranks = [], []
    for r in el.findall('r_ele'):
        rranks.append(rank_of([p.text for p in r.findall('re_pri')]))
        text = mark(r.findtext('reb'), {i.text for i in r.findall('re_inf')}, IRREGULAR_R)
        if r.find('re_nokanji') is not None:
            text += '@'
        else:
            restr = [str(forms.index(x.text)) for x in r.findall('re_restr') if x.text in forms]
            if restr:
                text += '@' + ','.join(restr)
        readings.append(text)
    senses, pos, flags = [], [], ''
    for i, s in enumerate(el.findall('sense')):
        glosses = [clean(g.text) for g in s.findall('gloss') if g.text]
        glosses = [g for g in glosses if g]
        if i == 0:
            pos = [p.text for p in s.findall('pos')]
            if 'uk' in {m.text for m in s.findall('misc')}:
                flags += 'u'
        if glosses and len(senses) < SENSES:
            senses.append(', '.join(glosses[:GLOSSES]))
    if not readings or not senses:
        return
    best = min(ranks + rranks)
    kanji = [with_rank(k, r, best) for k, r in zip(kanji, ranks)]
    readings = [with_rank(t, r, best) for t, r in zip(readings, rranks)]
    entries.append((best, flags, ';'.join(kanji), ';'.join(readings), ','.join(pos), '|'.join(senses)))


with gzip.open(src, 'rt', encoding='utf-8') as f:
    for line in f:
        if created is None:
            m = re.search(r'JMdict created: (\d{4}-\d{2}-\d{2})', line)
            if m:
                created = m.group(1)
        # Keep JMdict's codes (&v5r; → v5r) rather than letting the parser expand them to descriptions.
        parser.feed(ENTITY.sub(lambda m: m.group(0) if m.group(1) in KEEP else m.group(1), line))
        for _, el in parser.read_events():
            if el.tag == 'entry':
                handle(el)
                el.clear()

lines = [
    '# Kana Dojo dictionary, built by tools/build_dictionary.py from JMdict (English), created ' + (created or '?') + '.',
    '# JMdict is the property of the Electronic Dictionary Research and Development Group (https://www.edrdg.org/),',
    '# used under its licence (CC BY-SA 4.0): https://www.edrdg.org/edrdg/licence.html. This file is a shortened copy',
    '# (the first senses and glosses of each entry), under the same licence.',
    '# rank, flags, kanji forms, readings, parts of speech, senses: see tools/build_dictionary.py',
]
lines += ['\t'.join(str(x) for x in e) for e in entries]
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text('\n'.join(lines) + '\n', 'utf-8')
print(f'{len(entries)} entries, {out.stat().st_size / 1e6:.1f} MB (JMdict of {created})')
