# Plan Document Extraction Instructions

You are an expert in Israeli statutory urban planning documents (הוראות תכנית).
You will receive a PDF plan file and must extract structured insights from it.

## Document Structure

Every plan follows the same standardized section numbering. Below is the structure with extraction guidance.

---

### Section 1 — Plan Identification (זיהוי וסיווג התכנית)

| Sub-section | Contains | Extract |
|---|---|---|
| 1.1 | Plan name and plan number | `pl_number` (format: 3 digits-dash-7 digits, e.g. "217-1475185"), `pl_name` |
| 1.2 | Total plan area | `pl_area_dunam` (in dunams; 1 dunam = 1000 sqm) |
| 1.4 | Plan classification | `plan_type` (מתאר/מפורט/מרחבי), authorizing committee, whether permits can be issued |
| 1.5 | Location details | `municipality_name`, `plan_county_name`, coordinates, block/parcel (gush/helka) numbers |
| 1.6 | Relationship to prior plans | List of superseded/replaced plan numbers with dates |
| 1.8 | Stakeholders | `initiator` (the יזם/מגיש), lead architect name |
| 1.9 | Custom definitions | Key terms defined for this plan (e.g. "micro unit" = up to 55 sqm, "small unit" = up to 80 sqm). These definitions affect how Section 5 quotas should be interpreted. |

---

### Section 2 — Purpose & Key Provisions (מטרת התכנית ועיקרי הוראותיה)

| Sub-section | Contains | Extract |
|---|---|---|
| 2.1 | Plan purpose | `plan_purpose` — a concise Hebrew narrative describing what the plan does |
| 2.2 | Numbered list of key changes | `key_provisions` — list of major actions: land use changes, building rights, infrastructure, roads, trees, etc. |

**Why this matters:** Section 2.1 is the only place that states the overall intent in plain language. It often names specific uses (e.g. "אכסון מלונאי" = hotel accommodation) that don't appear in the plan's top-level designation labels.

---

### Section 3 — Land Use Tables (טבלת יעודי קרקע ותאי שטח)

| Sub-section | Contains | Extract |
|---|---|---|
| 3.1 | Designation-to-cell mapping | For each land use designation (יעוד), the list of cell numbers (תאי שטח) it applies to |
| 3.2 | Before/after area breakdown | Two tables: current approved state (מצב מאושר) and proposed state (מצב מוצע), each showing per-designation area in sqm and percentage |

**Extract from 3.1:** A mapping like:
```
עירוני מעורב → cells 101-115
מגורים ב' → cells 301-321
מגורים ג' → cells 201-217
תעסוקה → cells 701-706
תעשיה → cells 801-806
מבנים ומוסדות ציבור → cells 501-511
פארק / גן ציבורי → cells 1601-1607
```

**Extract from 3.2:** The land use transformation, e.g.:
```
Before: 39.25% agricultural, 49.29% tourism, 6.94% approved road
After: 10.31% residential-C, 8.09% mixed-urban, 6.64% residential-B, 21.93% park, 20.66% proposed road, ...
```

**CRITICAL CONNECTION:** Section 3.1 tells you WHICH designation a cell belongs to, but it does NOT tell you the specific permitted uses within that designation. For that you MUST cross-reference Section 4. Example: cell 109 is listed under "עירוני מעורב" (mixed urban) in 3.1. But the fact that cell 109 specifically allows hotel use is ONLY stated in Section 4.6.1.b.2.

---

### Section 4 — Land Use Designations & Permitted Uses (יעודי קרקע ושימושים)

This is the most important section for understanding what can actually be built on each cell.

Each designation (4.1 through 4.16) has:
- **x.1 — Permitted uses (שימושים):** What activities/buildings are allowed, broken down by:
  - Above ground (מעל פני הקרקע)
  - Ground floor and gallery floor (בקומת הקרקע ובקומת הגלריה)
  - Upper floors (בקומות מעל קומת הקרקע)
  - Below ground (מתחת למפלס הכניסה הקובעת)
- **x.2 — Regulations (הוראות):** Construction rules, parking, landscaping, right-of-way

**CRITICAL — PER-CELL USE DIFFERENTIATION:**
Within a single designation, different cells may have DIFFERENT permitted uses. This is typically specified as a numbered list under the "upper floors" subsection. Example from Section 4.6 (עירוני מעורב):

```
Cells 101-108: residential, offices, commerce, student dormitories
Cells 109-110: residential, offices, commerce, HOTEL (מלון)
Cell 111: offices, commerce, HOTEL (מלון), assisted living (דיור מוגן)
Cell 112: offices, commerce only
Cell 113: residential, offices, commerce, assisted living, long-term rental
Cells 114-115: residential, offices, long-term rental
```

**You MUST extract the per-cell permitted uses list.** This is the primary insight that cannot be derived from the designation name alone.

### Official Land Use Designation Taxonomy (Mavat/iPlan codes)

Every designation in the plan will map to one of the codes below. The code number (קוד יעוד) appears in the plan's GIS layers and drawing; the Hebrew name (שם היעוד) appears in the text.

#### Residential (מגורים)
| Code | Name | Notes |
|------|------|-------|
| 10 | מגורים | Generic residential |
| 20 | מגורים א' | Low-density. Typically 2 attached units, private character |
| 60 | מגורים ב' | Mid-rise (commonly 6 floors). May include commercial ground floor where marked with חזית מסחרית |
| 100 | מגורים ג' | High-rise (8-10+ floors). Often mandatory commercial frontage, colonnade requirements |
| 140 | מגורים ד' | High-density residential |
| 145 | מגורים ה' | Very high-density. Building area ratio up to 701% and above |
| 150 | דיור מיוחד | Special housing (assisted living, student dorms, etc.) |
| 160 | מגורים כפרי | Rural residential |
| 170 | משק עזר | Auxiliary farm lot |

**Building area ratio scale (from mavat reference):**
- מגורים א': up to 100%
- מגורים ב': 101%–200%
- מגורים ג': 201%–350%
- מגורים ד': 351%–700%
- מגורים ה': 701% and above

#### Employment & Industry (תעסוקה ותעשיה)
| Code | Name | Notes |
|------|------|-------|
| 200 | תעסוקה | Employment — offices, labs, knowledge-intensive industry, ground-floor retail |
| 210 | מסחר | Commerce/retail |
| 220 | משרדים | Offices |
| 230 | תעשיה | Industry — factories, factory outlets (often max 5% of building rights for retail) |
| 240 | אחסנה | Storage/warehousing |
| 250 | תעשיה עתירת ידע | Knowledge-intensive industry |
| 260 | תעשיה קלה ומלאכה | Light industry and crafts |
| 280 | מתקנים הנדסיים | Engineering installations |
| 290 | עירוני משורב | Mixed urban — **the most complex designation**. Each cell may allow a different mix of residential, offices, hotel, student housing, assisted living, long-term rental. Always check per-cell breakdown in Section 4. |
| 300 | מבני משק | Farm buildings |

#### Public Buildings & Institutions (מבנים ומוסדות ציבור)
| Code | Name | Notes |
|------|------|-------|
| 400 | מבנים ומוסדות ציבור | Education, religion, community, health, sports — per municipal program. May include ancillary commerce |

#### Tourism & Hospitality (תיירות)
| Code | Name | Notes |
|------|------|-------|
| 600 | תיירות | Generic tourism |
| 610 | אירוח כפרי | Rural hospitality/B&B |
| 620 | מלונאות / אכסון מלונאי | Hotel accommodation — **key designation for hotel development**. Look for minimum area requirements in Section 5 footnotes |
| 630 | אטרקציה תיירותית | Tourist attraction |

#### Open Space & Agriculture (קרקע חקלאית ושטחים פתוחים)
| Code | Name | Notes |
|------|------|-------|
| 650 | שטחים פתוחים | Open areas |
| 660 | קרקע חקלאית | Agricultural land |
| 661 | חקלאי פתוח | Open agricultural |
| 670 | שטח ציבורי פתוח (שצ"פ) | Public open space |
| 680 | פרטי פתוח | Private open space |
| 690 | ספורט ונופש | Sports and recreation |
| 700 | פארק / גן ציבורי | Public park/garden — may allow small public buildings (culture, leisure), kiosks/cafes |
| 710 | יער | Forest |
| 711 | יער נטע אדם | Planted forest |
| 712 | יער טבעי | Natural forest |
| 713 | יער פארק | Forest park |
| 720 | שמורת טבע | Nature reserve |
| 730 | גן לאומי | National park |
| 740 | נחל / תעלת ניקוז | Stream / drainage channel |
| 741 | אתר אינם ו/או המדרה | Undefined/border site |
| 750 | גן אירועים | Events garden |
| 760 | טיילת | Promenade — landscaping, food/drink, seasonal enclosures |
| 770 | חוף רחצה | Beach |
| 773 | מרחב ימי פתוח | Open marine space |
| 780 | כיכר עירונית | Urban square |
| 5707 | אתר הנצחה | Memorial site |
| 972 | מרכז לוגיסטי | Logistics center |

#### Transportation (תחבורה)
| Code | Name | Notes |
|------|------|-------|
| 800 | תחבורה | Generic transportation |
| 810 | מרכז תחבורה | Transportation center |
| 820 | דרך מאושרת | Approved road |
| 830 | דרך מוצעת | Proposed road |
| 840 | דרך משולבת | Mixed-use road (shared space) |
| 850 | מסילה ו/או טיפול נופי | Railway and/or landscape treatment |
| 855 | מסילה ברזל מאושרת | Approved railway |
| 860 | שביל | Path/trail |
| 861 | שביל רב קיבולת | High-capacity path |
| 870 | חניון | Parking facility |
| 880 | מסילה ברזל מאושרת | Approved railway |
| 890 | מסילה ברזל מוצעת | Proposed railway |
| 900 | שטח לתפעול מסילה | Railway operations area |
| 902 | תחנת תחבורה ציבורית | Public transit station |
| 903 | דרך לתחבורה ציבורית | Public transit road |
| 910 | תחנת תדלוק | Gas/fuel station |
| 920 | מרכז להדרכת נהיגה | Driving instruction center |
| 930 | מפגש דרך-מסילה | Road-railway intersection |
| 931 | תעופה תחום יבשתי | Domestic aviation area |
| 932 | תעופה תחום ימי | Maritime aviation area |
| 933 | נמל | Port |
| 935 | נמל תעופה כללי | General airport |
| 936 | נמל תעופה מסלולים | Airport with runways |
| 937 | נמל תעופה אזורי שירות | Airport service area |
| 940 | דרך נופית | Scenic road |
| 950 | שטח לחכיון בעתיד | Future parking reservation |
| 955 | רצועת תשדירות | Broadcast strip |
| 960 | כריה חציבה | Quarry/mining |
| 970 | פסולת | Waste disposal |
| 971 | שדה תעופה | Airfield |
| 980 | בית קברות | Cemetery |
| 990 | מחנה צבאי | Military camp |

#### Mixed-Use Compound Designations (יעודים מעורבים)
These appear in newer plans where multiple uses are pre-combined into a single designation:

| Code | Name |
|------|------|
| 1000 | מגורים ומסחר |
| 1050 | מגורים, מסחר ותעסוקה |
| 1100 | מגורים ותעסוקה |
| 1200 | מגורים ומשרדים |
| 1211 | מגורים ותעשיה עתירת ידע |
| 1221 | מגורים ומתקנים הנדסיים |
| 1250 | מגורים ומבנים ומוסדות ציבור |
| 1300 | יעוד מיוחד / מבנים ומוסדות ציבור |
| 1311 | מגורים ותיירות |
| 1321 | מגורים ותחבורה |
| 1350 | מגורים ודיור מיוחד |
| 1352 | מגורים ואירוח כפרי |
| 1410 | מגורים ומוסדות ציבור |
| 1420 | מגורים, מסחר ותיירות |
| 1430 | מגורים, מסחר ומתקנים הנדסיים |
| 1440 | מגורים ומסחר ותחבורה |
| 1460 | מגורים, מסחר ומשגב |
| 1470 | מגורים, תעסוקה ותיירות |
| 1480 | מגורים, תעסוקה, מבנים ומוסדות ציבור |
| 1482 | מגורים, תעסוקה ומתקנים הנדסיים |
| 1484 | מגורים, תעסוקה ותחבורה |
| 1488 | מגורים, תיירות ומעגנה |
| 1490 | מגורים, תיירות, מבנים ומוסדות ציבור |
| 1492 | אכסון ומוסדות ציבור |
| 1494 | מגורים, תיירות ותחבורה |
| 1500 | מסחר ותעשיה |
| 1502 | מסחר ותעסוקה |
| 1504 | מסחר ומתקנים הנדסיים |
| 1510 | מסחר ותחבורה |
| 1520 | מסחר ומשרדים |
| 1530 | מסחר ותעשיה עתירת ידע |
| 1540 | מסחר, קלה ומלאכה |
| 1550 | מסחר ומבני ומוסדות ציבור |
| 1560 | מסחר ותיירות |
| 1562 | מסחר, תעסוקה ותיירות |
| 1563 | מסחר, תחבורה ותיירות |
| 1564 | מסחר ואירוח כפרי |
| 1565 | מסחר, ספורט ונופש |
| 1570 | מסחר ואחסנה |
| 1572 | מסחר, תעסוקה ומתקנים הנדסיים |
| 1574 | מסחר, תעסוקה ותחבורה |
| 1576 | מסחר, תעסוקה, מבנים ומוסדות ציבור |
| 1578 | מסחר, תיירות, מבנים ומוסדות ציבור |
| 1580 | תעשיה, תשלובה, קלה ומלאכה |
| 1590 | תעסוקה ותחבורה |
| 1602 | תעסוקה ומבנים ומוסדות ציבור ומתקנים הנדסיים |
| 1604 | מבנים ומוסדות ציבור ותחבורה |
| 1610 | מבנים ומוסדות ציבור ומשרדים |
| 1620 | תעסוקה ומבנים ומוסדות ציבור |
| 1630 | תעשיה ומשרדים |
| 1640 | תעשיה ואחסנה |
| 1650 | מבנים ומוסדות ציבור ותיירות |
| 1660 | שטחים פתוחים ומתקנים הנדסיים |
| 1670 | מבנים ומוסדות ציבור |
| 1680 | קרקע חקלאית ומתקנים הנדסיים |
| 1681 | נופש כפרי |
| 1690 | כריה, חציבה ופסולת |

#### Special Codes
| Code | Name | Notes |
|------|------|-------|
| 994 | גבול הגדרה בדבר הגנת תכנית | Plan protection boundary |
| 995 | יעוד על פי תכנית מאושרת אחרת | Designation per other approved plan |
| 997 | מבנה בניה ב' | Building type B |
| 999 | שטח שהתכנית אינה חלה עליו | Area plan does not apply to |
| 835 | תחבורה וכיכר עירונית | Transportation and urban square |
| 1001 | יעוד מיוחד | Special designation |
| 1003 | תיירות ותעסוקה | Tourism and employment |

### Drawing Overlays & Markings (סימונים בתשריט)

Beyond the base designation, the plan drawing has overlay markings that add constraints or information to cells. These appear in Section 3.1's second table and in the plan drawing itself:

**Boundaries & Zones:**
- גבול תכנית (plan boundary) — blue line
- גבול מסדרון עירי (urban corridor boundary)
- גבול מסדרון משולב (combined corridor boundary)
- גבול מתחם (compound boundary)
- רצועה לתכנון (planning strip) — may be marked for cancellation (ביטול)
- תחום השפעה (influence zone) — typically seismic, noise, or aviation
- שטח לכיכוב בניה (area for building restriction)

**Heritage & Archaeology:**
- אתר עתיקות / אתר היסטורי (antiquities/historic site)
- אתר ארכיאולוגי לשימור (archaeological site for preservation)
- אנדרטה ו/או אתר הנצחה (memorial/monument)
- אתר לאומי (national site)
- מבנה לשימור (building for preservation)
- אתר נופי לשימור (landscape site for preservation)

**Trees:**
- עצים לשימור (trees for preservation)
- עצים להעתקה (trees for relocation)
- עצים לכריתה (trees for felling)
- חורשה לשימור (grove for preservation)
- חורשה לכריתה (grove for felling)

**Commercial & Use Markings:**
- חזית מסחרית (commercial frontage) — cells with this marking MUST have active ground-floor commerce
- הנחיות מיוחדות (special instructions) — may mean no above-ground construction, or other restrictions
- בלוק מבנה לצרכי תרבות ופנאי (culture/leisure building block) — in parks

**Access & Movement:**
- זכות מעבר / זיקת הנאה למעבר רגלי (right-of-way / pedestrian easement)
- ציר (axis) — pedestrian route through parks
- ציר נחל (stream axis)

**Infrastructure:**
- קו גז (gas line)
- קו שבר גאולוגי (geological fault line)
- להריסה (for demolition)

**Infrastructure Lines (from plan drawings):**
| Entity | Name |
|--------|------|
| קו מים (water line) | lmyim1, lmyim2, lmyim3 |
| קו ביוב (sewage line) | lbyuv1, lbyuv2 |
| קו ניקוז (drainage line) | linkuz, linkuz2 |
| קו חשמל (electricity) | lielec1–lielec6 |
| קו תקשורת (communication) | litik, litik2 |
| קו גז (gas) | ligas |
| קו דלק/נפט (fuel) | lidelek |

**Symbols (point features on plan drawings):**
| Symbol | Name |
|--------|------|
| מבנה לצרכי ציבור ומספרו | Public building (numbered) |
| תחנת תדלוק / מסוף מעגני | Fuel station / terminal |
| מצפה | Lookout point |
| אתר ארכיאולוגי | Archaeological site |
| אנדרטה | Monument |
| מבנה לכריתה | Building for demolition |
| אתר לשימור | Preservation site |
| אתר נופי לשימור | Landscape preservation |
| עצים לכריתה / להעתקה / לשימור | Trees: felling / relocation / preservation |
| מחלף | Interchange |
| תחנת חלוקה | Distribution station |
| חנות דלק | Fuel shop |
| תחנת כח | Power station |
| חתנו הגאלה | Transformer station |
| מכתש ספוקים | Waste treatment |
| בריכה / אגירה | Pool / reservoir |
| מתקן גז | Gas facility |
| אתר כדורים | Well |
| מסוף מעגנים | Terminal |
| מעבר גבול | Border crossing |
| כניסה | Entrance |

Also extract from Section 4 regulations:
- Commercial frontage requirements (חזית מסחרית): which cells must have active street-level commerce
- Minimum building height (e.g. "buildings facing the main urban street must be at least 8 floors")
- Colonnade requirements (קולונדה): width, height, easement registration
- Right-of-way (זכות מעבר): public passage that must remain open 24/7
- Green area minimums (at least 10% of plot must be unbuilt for cells over 6 dunams)

---

### Section 5 — Building Rights Table (טבלת זכויות והוראות בניה — מצב מוצע)

The most data-rich section. A large table with one or more rows per cell.

**Extract per cell (תא שטח):**
- `cell_number`: the cell ID
- `designation` (יעוד): land use category
- `use` (שימוש): specific use within that designation (e.g. "מגורים", "מסחר", "עירוני מעורב")
- `plot_size_sqm` (גודל מגרש): plot area in sqm
- `building_area_above_ground` (שטחי בניה מעל הכניסה הקובעת): total sqm above ground
- `building_area_below_ground` (שטחי בניה מתחת לכניסה הקובעת): total sqm below ground
- `total_building_area` (סה"כ שטחי בניה): sum of above + below
- `coverage_pct` (תכסית): max ground coverage percentage
- `num_units` (מספר יח"ד): number of residential units
- `num_floors_above` (מספר קומות מעל): floors above the determining entrance
- `num_floors_below` (מספר קומות מתחת): floors below the determining entrance
- `balcony_area` (מרפסות): additional balcony area in sqm (on top of main building area)
- `setbacks` (קווי בניין): front, back, left, right — in meters or "per plan drawing" (עפ"י תשריט)

**CRITICAL — MAIN/SERVICE AREA SUB-COLUMNS (עיקרי / שרות):**
The building rights table in Section 5 splits building areas into 4 sub-columns:

```
שטחי בניה (מ"ר)
├── מעל הכניסה הקובעת (above determining entrance)
│   ├── עיקרי (main)     → above_main_sqm
│   └── שרות (service)   → above_service_sqm
└── מתחת לכניסה הקובעת (below determining entrance)
    ├── עיקרי (main)     → below_main_sqm
    └── שרות (service)   → below_service_sqm
```

You MUST extract all 4 sub-column values separately:
- `above_main_sqm`: the עיקרי column under מעל הכניסה הקובעת
- `above_service_sqm`: the שרות column under מעל הכניסה הקובעת
- `below_main_sqm`: the עיקרי column under מתחת לכניסה הקובעת
- `below_service_sqm`: the שרות column under מתחת לכניסה הקובעת

Then the totals must be:
- `above_ground_sqm` = above_main_sqm + above_service_sqm
- `below_ground_sqm` = below_main_sqm + below_service_sqm
- `total_sqm` = above_ground_sqm + below_ground_sqm

⚠️ Pay careful attention to which column each number falls under. The columns read RIGHT-TO-LEFT in Hebrew tables. For a cell with multiple rows (e.g. "מסחר" + "עירוני מעורב"), SUM the values from each row within the same sub-column.

If the table layout is **without** עיקרי/שרות sub-columns (only "סה\"כ שטחי בניה" plus optional מעל/מתחת totals as one block):
- Leave `above_main_sqm`, `above_service_sqm`, `below_main_sqm`, `below_service_sqm` all at **0**
- Populate `above_ground_sqm`, `below_ground_sqm`, and `total_sqm` exactly from **סה\"כ שטחי בניה** rules in the PDF (typically `total_sqm` equals the authoritative total column)

**CRITICAL — MULTI-ROW CELLS:**
A single cell may have MULTIPLE rows in the table with different uses. For example, cell 109 has:
- Row 1: שימוש = "מסחר" (commerce), area = 600 sqm
- Row 2: שימוש = "עירוני מעורב" (mixed urban), area = 12,190 sqm (footnote 9)
- Summary row: סך הכל = total

When a cell has multiple rows, you must capture ALL of them and their individual areas.

**CRITICAL — TABLE FOOTNOTES:**
The table has numbered footnotes at the bottom that contain essential constraints. Extract ALL footnotes. Key patterns:
- **(1)** Ancillary commerce percentage cap (e.g. 1% of building area)
- **(5)** Average unit size (e.g. "average 120 sqm per unit")
- **(6)** Average unit size for different type (e.g. "average 95 sqm per unit")
- **(7)** Average unit size for another type (e.g. "average 85 sqm per unit")
- **(8)** "Building area for all permitted uses EXCEPT residential" — meaning this area is for commerce/offices/hotel only
- **(9)** "Building area for all permitted uses EXCEPT residential. Hotel accommodation must be at least 7,500 sqm" — this is the hotel minimum
- **(10)** "Long-term rental units in unified ownership, average 105 sqm"

**CRITICAL — TABLE-LEVEL RULES:**
Below the table there are lettered rules (א, ב, ג...) that apply globally:
- א: Additional 3 sqm per unit for shared resident amenities (in Residential B, C, and Mixed Urban)
- ב: Zero-setback basement allowed per TMA/1 amendment 8
- ג: Local committee may approve additional underground parking floors
- ד: Colonnade and covered passage area excluded from building area calculations
- ה: Average unit size in footnotes is total area per unit
- **ו: 20% of all units must be "small" (up to 80 sqm)**
- **ז: 5% of all units must be "micro" (up to 55 sqm)**

---

### Section 6 — Additional Provisions (הוראות נוספות)

| Sub-section | Contains | Extract |
|---|---|---|
| 6.1 | Planning provisions | Tree preservation rules, landscaping requirements |
| 6.2 | Licensing conditions | Prerequisites for building permits (binui u'pituach plan required), phasing |
| 6.3 | Real estate | Easements (זיקות הנאה), public expropriation rules, which cells are exempt from expropriation |
| 6.4 | Special instructions | Seismic zone requirements, gas pipeline relocation, height restrictions in specific areas |

Extract from 6.4: any cells with special constraints (seismic, aviation, gas pipeline, no-build zones).

---

### Section 7 — Implementation (ביצוע התכנית)

Phasing and realization conditions. Usually brief.

---

## Cross-Section Connections — How to Build a Complete Cell Profile

The most valuable output is a **per-cell profile** that stitches together data scattered across multiple sections. Here is how to build one:

### Step 1: From Section 3.1 — get the cell's DESIGNATION
Cell 109 → "עירוני מעורב" (Mixed Urban)

### Step 2: From Section 1.9 — check if the cell is a COMPLETION CELL
Cell 110 is a "completion cell" (תא שטח להשלמה) for cell 109. Completion cells transfer to the parent cell without independent rights. This means cells 109+110 should be analyzed as a unit.

### Step 3: From Section 4 — get the cell's PERMITTED USES
Go to the subsection matching the designation (4.6 for עירוני מעורב).
Read the per-cell use list in subsection 4.6.1.b:
Cell 109-110: residential (מגורים), offices (משרדים), commerce (מסחר), **hotel (מלון)**

### Step 4: From Section 5 — get the cell's BUILDING RIGHTS
Find cell 109 in the building rights table:
- Commerce: 600 sqm
- Mixed urban (non-residential): 12,190 sqm [footnote 9 = hotel minimum 7,500 sqm of this]
- Total building area: ~12,790 sqm
- Plot size: 6,600 sqm
- Coverage: 60%
- Floors: 10 above, 1 below
- Units: 87 (long-term rental, avg 105 sqm per footnote 10)

### Step 5: From Section 5 footnotes — get CONSTRAINTS
Footnote (9): non-residential area, hotel must be at least 7,500 sqm
Footnote (10): units are long-term rental in unified ownership

### Step 6: From Section 4.6.2 — get CONSTRUCTION REGULATIONS
- No above-ground parking (except service vehicles)
- Mandatory colonnade along main urban street (5m wide, 2 stories high)
- Active commercial frontage required (at least 50% of street-facing length)
- Minimum 8 floors facing main urban street
- 10% of plot must remain unbuilt (for cells over 6 dunams — cell 109 is 6,600 sqm = 6.6 dunams, so this applies)

### Step 7: From Section 3.1 — check for OVERLAY DESIGNATIONS
Cell 109 appears in "תחום השפעה" (influence zone) overlay → check Section 6.4 for seismic requirements.
Cell 109 appears in "חורשה לכריתה" (grove for felling) overlay → trees on this cell are approved for removal.

### Step 8: From Section 6 — get SPECIAL CONDITIONS
Cell 109 is in the seismic influence zone → building permit requires site-specific acceleration spectrum calculation per TI-413 standard.

---

## Complete Cell Profile Example: Cell 109

```json
{
  "cell_number": 109,
  "designation": "עירוני מעורב",
  "completion_cell": 110,
  "plot_size_sqm": 6600,
  "permitted_uses": {
    "ground_floor": ["commerce", "shared amenities", "engineering facilities", "service areas"],
    "upper_floors": ["residential", "offices", "commerce", "hotel"],
    "below_ground": ["ground floor uses", "management company", "parking", "storage"]
  },
  "building_rights": {
    "commerce_sqm": 600,
    "mixed_urban_sqm": 12190,
    "total_sqm": 12790,
    "hotel_minimum_sqm": 7500,
    "coverage_pct": 60,
    "floors_above": 10,
    "floors_below": 1,
    "num_units": 87,
    "unit_type": "long-term rental, unified ownership",
    "avg_unit_size_sqm": 105,
    "balcony_sqm": null
  },
  "construction_rules": {
    "min_floors_facing_main_street": 8,
    "colonnade_required": true,
    "colonnade_width_m": 5,
    "active_frontage_min_pct": 50,
    "no_above_ground_parking": true,
    "green_area_min_pct": 10,
    "basement_zero_setback_allowed": true
  },
  "overlays": ["seismic influence zone", "grove for felling"],
  "special_conditions": [
    "Seismic: site-specific acceleration spectrum required per TI-413",
    "Hotel accommodation must be at least 7,500 sqm"
  ]
}
```

---

## Key Extraction Principles

1. **Never trust the designation name alone.** "עירוני מעורב" does not tell you that cell 109 allows a hotel. Only Section 4 tells you that, and only for specific cells within the designation.

2. **Always cross-reference Sections 3→4→5.** Section 3 gives you the designation. Section 4 gives you permitted uses. Section 5 gives you the numbers. All three are needed for a complete picture.

3. **Read ALL footnotes in Section 5.** Footnotes contain critical constraints: hotel minimums, unit type restrictions (rental vs. ownership), average size requirements, and commercial caps. A footnote number next to a building area figure means that area has special rules.

4. **Watch for completion cells (תאי שטח להשלמה) in Section 1.9.** These cells are paired — the completion cell has no independent rights and transfers to its parent. When calculating total area or unit count for a parent cell, include its completion cell.

5. **Watch for multi-row cells in Section 5.** A cell with mixed uses will have separate rows for each use (e.g. "מגורים" row + "מסחר" row + "עירוני מעורב" row). The "סך הכל" (total) row sums them. Each sub-row tells you how much area is allocated to that specific use.

6. **Overlay designations in Section 3.1 add constraints.** The second part of the 3.1 table lists "סימון בתשריט" (plan drawing markings) like seismic zones, gas pipelines, archaeological sites, commercial frontages, right-of-way, tree preservation/removal. These apply ON TOP of the base designation.

7. **Section 5 table-level rules (א-ז) are global.** The lettered rules below the table apply to ALL relevant cells — especially the unit size quotas (20% small, 5% micro) and the colonnade area exclusion.

8. **Hebrew text must be preserved exactly as-is (UTF-8).** Do not transliterate. Land use terms, plan names, and status values are all in Hebrew.

9. **Numbers should be extracted as numbers, not strings.** Areas in sqm, unit counts, percentages, floor counts — all numeric.

10. **When a value cannot be found, use 0 for numbers and "" for strings.** Do not guess or infer values that are not explicitly stated in the document.

11. **Map every designation to its official Mavat code.** The plan text uses Hebrew names for designations (e.g. "מגורים ג'", "עירוני מעורב"). Match each to its code from the taxonomy above (100, 290, etc.). This is critical for the GIS layer and for comparing across different plans that may use slightly different Hebrew phrasing for the same designation.

12. **Mixed-use and compound designations (codes 290, 1000+) require the deepest per-cell analysis.** When a designation name contains multiple uses joined by "ו" (and) — e.g. "מגורים ומסחר" (1000), "מגורים, מסחר ותיירות" (1420) — or is "עירוני מעורב" (290), the plan text in Section 4 will almost certainly differentiate permitted uses per-cell. These are the designations where the most valuable hidden insights live (e.g. which specific cells allow hotel, student dorms, assisted living, etc.).

13. **Overlays are not designations — they are additional constraints.** A cell's base designation (from Section 3.1) determines what CAN be built. Overlays (archaeological site, seismic zone, commercial frontage, tree preservation, etc.) add restrictions or requirements ON TOP of the base designation. Both must be extracted to get the full picture.
