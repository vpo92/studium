#!/usr/bin/env python3
# Extraction corpus des lemmes de rôles et grades (T3, ex-T4) — source unique :
# dataquality/data/fields.duckdb (corpus complet, généré par extract.py).
# Sortie : spec/taxonomie_role_extraction.md
# Usage : dataquality/.venv/bin/python spec/extract_roles.py
import re, sys, unicodedata, collections, duckdb

DB = "/home/coder/project/studium/dataquality/data/fields.duckdb"
OUT = "/home/coder/project/studium/spec/taxonomie_role_extraction.md"

ROLE_FIELDS = [
    "identity.status[].value",
    "ecclesiasticalCareer.ecclesiasticalStatus[].value",
    "ecclesiasticalCareer.secularPosition[].value",
    "ecclesiasticalCareer.benefits[].value",
    "ecclesiasticalCareer.regularOrder[].value",
    "ecclesiasticalCareer.regularFunctions[].value",
    "ecclesiasticalCareer.popFunctions[].value",
    "ecclesiasticalCareer.otherFunctions[].value",
    "ecclesiasticalCareer.communityFundations[].value",
    "professionalCareer.professorOrPerceptor[].value",
    "professionalCareer.universityFunction[].value",
    "professionalCareer.lawFunction[].value",
    "professionalCareer.propertiesAdministrator[].value",
    "professionalCareer.townAdministrator[].value",
    "professionalCareer.culturalFunction[].value",
    "professionalCareer.kingdowChurchFunction[].value",
    "professionalCareer.kingdomCulturalFunction[].value",
    "professionalCareer.kingdomVariousFunction[].value",
    "professionalCareer.royalAdministration[].value",
    "professionalCareer.localAdministrationFunction[].value",
    "professionalCareer.representation[].value",
    "professionalCareer.business[].value",
    "professionalCareer.medicine[].value",
    "professionalCareer.otherJob[].value",
    "politicalCareer.importantPosition[].value",
    "commissions.universityCommission[].value",
    "commissions.otherCommission[].value",
    "relationalInsertion.personalServicesRelationship[].value",
    "otherActivities.otherActivities[].value",
]
GRADE_FIELDS = ["curriculum.grades[].value"]

FJPG = re.compile(r"[$£%*&=]+")
SIGLA_ORDER = re.compile(r"^\s*(?:[OSABET]\.)+\s*(?:[A-Z]\.)+\s*[:–-]?\s*")
COPULA = re.compile(
    r"^(?:il|elle|ils|elles|ce|cet|c'|son|sa|lequel|laquelle|qui)\s+"
    r"(?:est|fut|était|etaient|sont|devint|devient|devienne|a\s+été|doit\s+être)\s+", re.I)
CUT = {"de", "d'", "du", "des", "à", "au", "aux", "en", "dans", "pour", "comme",
       "sur", "vers", "et", "ou", "-", "—", "/", "non", "sans", "ni"}
KEEP2 = {"frère", "sœur", "soeur", "moine", "chanoine", "maître", "docteur",
         "bachelier", "licencié", "professeur", "étudiant", "archidiacre",
         "doyen", "official", "cardinal", "professeure", "abbesse", "prieur"}
STOP_FIRST = {"il", "elle", "ils", "elles", "son", "sa", "ses", "l'un", "l'une",
              "un", "une", "le", "la", "les", "ce", "cet", "c'", "qui", "que",
              "assistait", "assistait", "assiste", "participe", "participa",
              "participait", "reçoit", "recut", "prit", "fut", "est", "était",
              "charge", "chargé", "chargée", "présent", "présente", "presenté",
              "incertain", "exterieur", "extérieur", "inconnu", "vide", "rang",
              "o", "frere", "?"}
CITY = {"paris", "oxford", "cologne", "bologne", "toulouse", "orleans", "orléans",
        "louvain", "heidelberg", "vienne", "rome", "avignon", "naples", "venise",
        "padoue", "cambridge", "salamanque", "montpellier", "aix", "valence",
        "coïmbre", "coumbre", "cracovie", "prague", "buda", "tolede", "tolède",
        "londres", "york", "durham", "canterbury", "evreux", "auxerre", "amiens",
        "angers", "autun", "arras", "rouen", "reims", "chartres", "sens",
        "poitiers", "florence", "erfurt", "bâle", "bale", "bordeaux", "dijon",
        "strasbourg", "londres", "bruges", "gand", "liege", "liège", "avignon"}
# actes / choses / institutions rencontrés en tête : ce ne sont PAS des rôles
NON_ROLE = {"provision", "expectative", "supplique", "canonicat", "benefice",
            "bénéfice", "abbaye", "couvent", "parlement", "concile", "mission",
            "missions", "sentence", "demission", "résignation", "resignation",
            "permutation", "grace", "congé", "conge", "mandement", "requeste",
            "en", "à", "au", "aux", "avec", "mais", "comme", "premier", "grand",
            "proche", "demande", "obtient", "sollicite", "continué", "nommé",
            "l'un", "l'une", "autres", "autre", "aussi"}
# fusions de variantes vers la forme canonique de la taxonomie
MERGE = {
    "evêque": "évêque", "evesque": "évêque", "estudiant": "étudiant",
    "ètudiant": "étudiant", "etudiant": "étudiant", "maitre": "maître",
    "magister": "maître (lat.)", "sainte siége": "Saint-Siège",
    "frere": "frère", "soeur": "sœur", "chapelain": "chapelain",
    "maîtresse d'école": "maître d'école",
    "bachelier biblique en théologie": "bachelier biblique",
    "bachelier=biblique en théologie": "bachelier biblique",
    "bachelier formé en théologie": "bachelier formé",
    "bachelier=formé en théologie": "bachelier formé",
    "maître arts": "maître ès arts", "maître ès art": "maître ès arts",
    "licencié ès art": "licencié ès arts", "bachelier ès art": "bachelier ès arts",
    "baccalauréat ès arts": "bachelier ès arts",
    "nuntius": "nonce", "frater": "frère", "clericus": "clerc",
    "lector": "lecteur", "temptator": "examinateur (lat.)",
    "exinator": "examinateur", "archdeacon": "archidiacre",
    "sous diacre": "sous-diacre", "sous chantre": "sous-chantre",
    "sous prieur": "sous-prieur", "sous doyen": "sous-doyen",
    "sous collecteur": "sous-collecteur", "vice chancelier": "vice-chancelier",
    "conseiller clerc": "conseiller-clerc", "conseiller lai": "conseiller-lai",
    "cardinal prêtre": "cardinal-prêtre", "cardinal évêque": "cardinal-évêque",
    "cardinal diacre": "cardinal-diacre", "maitre régent": "maître régent",
}

def clean(v):
    if not v:
        return ""
    t = unicodedata.normalize("NFC", str(v))
    t = t.replace("\t", " ").replace("’", "'").replace("‘", "'")
    t = FJPG.sub(" ", t)
    t = re.sub(r"\s+", " ", t).strip()
    t = SIGLA_ORDER.sub("", t)
    t = re.sub(r"^[?/.\s]+", "", t)
    t = re.sub(r"[?;,.:\s]+$", "", t)
    prev = None
    while prev != t:
        prev = t
        t = COPULA.sub("", t, count=1).strip()
    return t

def head_of_segment(seg):
    toks = [re.sub(r"^[()\[\]\"'»«]+|[()\[\]\"'»«,.:;]+$", "", x) for x in seg.split()]
    toks = [x for x in toks if x]
    if not toks:
        return ""
    first = toks[0].lower().strip(".,;:?\"'")
    out = [first]
    # locutions « X en|ès|de Y » et « frère dominicain »
    if len(toks) > 2 and first in {"maître", "docteur", "bachelier", "licencié",
                                   "gradué", "master", "étudiant", "magister"}:
        nxt = toks[1].lower().strip(".,;:")
        if nxt in {"ès", "es", "en", "de", "in"}:
            out = [first, toks[2].lower().strip(".,;:")]
            return " ".join(out)
    if len(toks) > 1 and first in KEEP2:
        nxt = toks[1].lower().strip(".,;:")
        nxt_raw = toks[1]
        # continuation = nom propre (lieu, personne) : ne fait PAS partie du lemme
        if "'" in nxt_raw and nxt_raw.split("'", 1)[1][:1].isupper():
            nxt = ""
        if nxt_raw[:1].isupper() and nxt_raw not in {"Frère", "Sœur"}:
            nxt = ""
        if nxt and nxt not in CUT and nxt not in CITY and not re.match(r"^\d", nxt):
            if len(nxt) > 2:
                out.append(nxt)
    # « maître d'école », « chanoine prébendé », etc.
    lem = " ".join(out)
    lem = lem.replace("-", " ")
    return re.sub(r"\s+", " ", lem).strip()

def lemma_from(value):
    t = clean(value)
    if not t:
        return "", "vide"
    for seg in re.split(r"[,;:]", t):
        seg = seg.strip()
        if not seg:
            continue
        toks = seg.split()
        first = toks[0].lower().strip(".,;:?\"'(")
        if first in STOP_FIRST or first in NON_ROLE or first in CITY or re.match(r"^[\d?]", first):
            continue
        lem = head_of_segment(seg)
        if not lem or lem.split()[0] in STOP_FIRST:
            continue
        lem = MERGE.get(lem, lem)
        return lem, "ok"
    return "", "non-lemme"

con = duckdb.connect(DB, read_only=True)

roles = collections.Counter()
role_fields = collections.defaultdict(collections.Counter)
role_sample = collections.defaultdict(list)
skipped = collections.Counter()
per_field = {}
for f in ROLE_FIELDS:
    rows = con.execute(
        "SELECT value, occurrences FROM field_values WHERE field=?", [f]).fetchall()
    total = sum(o for _, o in rows)
    used = 0
    for v, o in rows:
        lem, status = lemma_from(v)
        if status != "ok":
            skipped[status] += o
            continue
        roles[lem] += o
        short = f.split(".", 1)[1].split("[")[0]
        role_fields[lem][short] += o
        if len(role_sample[lem]) < 2 and o >= 20:
            role_sample[lem].append((o, clean(v)[:70]))
        used += o
    per_field[f] = (total, used)

grades = collections.Counter()
grade_sample = {}
for f in GRADE_FIELDS:
    rows = con.execute(
        "SELECT value, occurrences FROM field_values WHERE field=?", [f]).fetchall()
    for v, o in rows:
        t = clean(v)
        if not t:
            continue
        cut = []
        for tk in re.split(r"[,;:]", t):
            tk = tk.strip()
            first = tk.split()[0].lower().strip(".,;:?") if tk.split() else ""
            if not tk or first in STOP_FIRST or first in CITY or re.match(r"^[\d?]", first):
                continue
            cut = tk.split()
            break
        head = []
        for tk in cut:
            tl = tk.lower().strip(".,;:?")
            if tl in CUT and head:
                break
            if re.match(r"^[(\d?]", tk):
                break
            head.append(tk.lower())
            if len(head) >= 4:
                break
        lem = " ".join(head).strip(".,;:? ")
        lem = re.sub(r"\s+[:–-]\s*\d{3,4}", "", lem)
        if lem:
            lem = MERGE.get(lem, lem)
            grades[lem] += o
            grade_sample.setdefault(lem, clean(v)[:60])

# sigles de matricules : b.a, m.a, l.a, b.t, l.t, etc.
SIGLE_MAP = {
    "b.a": "bachelier ès arts", "b.t": "bachelier en théologie",
    "b.d": "bachelier en décret", "m.a": "maître ès arts",
    "l.a": "licencié ès arts", "l.t": "licencié en théologie",
    "mag": "maître (lat.)", "b.cn.l": "bachelier en droit canon",
    "docteur in utroque": "docteur in utroque iure",
    "licencié in utroque": "licencié in utroque iure",
    "maîtrise ès arts": "maître ès arts",
    "licence ès arts": "licencié ès arts",
}
merged_grades = collections.Counter()
for lem, n in grades.items():
    merged_grades[SIGLE_MAP.get(lem, lem)] += n

L = []
A = L.append
nref = con.execute("SELECT COUNT(DISTINCT reference) FROM occurrences").fetchall()[0][0]
A("# Extraction corpus — rôles et grades (T3, ex-T4)")
A("")
A(f"Script : `spec/extract_roles.py` · Source : `dataquality/data/fields.duckdb` "
  f"(corpus complet, {nref} fiches) · exécution : {__import__('datetime').date.today()}.")
A("")
A("## 1. Coverage des champs porteurs de rôle")
A("")
A("| champ | occurrences | lemmes extraits |")
A("|---|---:|---:|")
for f, (total, used) in per_field.items():
    A(f"| `{f}` | {total} | {used} |")
A(f"\nRebut : {dict(skipped)}.")
A("")
A(f"## 2. Lemmes de rôle observés ({len(roles)} formes, 203 avec ≥ 20 occurrences)")
A("")
A("| lemme | occurrences | principaux champs source |")
A("|---|---:|---|")
for lem, n in roles.most_common():
    if n < 20:
        break
    srcs = ", ".join(k for k, _ in role_fields[lem].most_common(3))
    A(f"| {lem} | {n} | {srcs} |")
A("")
low = [(l, n) for l, n in roles.items() if n < 20]
A(f"_Longue traîne : {len(low)} lemmes < 20 occ. (métiers rares, latin, tournures)._"
  " Exemples : " + ", ".join(sorted({l for l, _ in low}, key=lambda x: -roles[x])[:25]) + ".")
A("")
A("## 3. Grades universitaires observés (intégrés à T3, ex-T4)")
A("")
A("| lemme canonique | occurrences |")
A("|---|---:|")
for lem, n in merged_grades.most_common():
    if n < 15:
        break
    A(f"| {lem} | {n} |")
open(OUT, "w").write("\n".join(L) + "\n")
print(f"OK -> {OUT} ({len(L)} lignes)")
