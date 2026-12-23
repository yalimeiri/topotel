import { Router } from 'express';
import { VertexAI } from '@google-cloud/vertexai';
import { GoogleAuth } from 'google-auth-library';
import { BigQuery } from '@google-cloud/bigquery';
import { logChatRequest, logChatError, logToolError } from './monitor.js';
import { fetchArcGIS } from './arcgis.js';
import { resolveDistrict, parseRagCorpora, DISTRICTS } from './rag-districts.js';

const router = Router();

// ─── Lazy-initialised clients (env vars loaded by server.js dotenv before first request) ──

let _bq = null;
let _model = null;
let _authClient = null;

function cfg() {
  return {
    keyFile:       process.env.GCP_KEY_FILE,
    projectId:     process.env.GCP_PROJECT_ID,
    bqDataset:     process.env.BQ_DATASET_ID   ?? 'plans_dataset',
    bqLocation:    process.env.BQ_LOCATION     ?? 'me-west1',
    vertexLoc:     process.env.VERTEX_LOCATION ?? 'us-central1',
    geminiModel:   process.env.GEMINI_MODEL    ?? 'gemini-2.5-flash',
    geocodingKey:  process.env.GOOGLE_GEOCODING_API_KEY ?? '',
    ragLocation:   process.env.RAG_LOCATION ?? process.env.VERTEX_LOCATION ?? 'us-central1',
  };
}

function bq() {
  if (!_bq) {
    const c = cfg();
    _bq = new BigQuery({ keyFilename: c.keyFile, projectId: c.projectId });
  }
  return _bq;
}

function geminiModel() {
  if (!_model) {
    const c = cfg();
    const vertex = new VertexAI({
      project: c.projectId,
      location: c.vertexLoc,
      googleAuthOptions: c.keyFile ? { keyFilename: c.keyFile } : undefined,
    });
    _model = vertex.getGenerativeModel({
      model: c.geminiModel,
      tools: TOOLS,
      systemInstruction: SYSTEM_PROMPT,
      generationConfig: { temperature: 0.3, maxOutputTokens: 4096 },
    });
  }
  return _model;
}

async function getAuthToken() {
  if (!_authClient) {
    const c = cfg();
    const auth = new GoogleAuth({
      scopes: 'https://www.googleapis.com/auth/cloud-platform',
      ...(c.keyFile && { keyFilename: c.keyFile }),
    });
    _authClient = await auth.getClient();
  }
  const tok = await _authClient.getAccessToken();
  if (!tok.token) throw new Error('Could not obtain GCP access token');
  return tok.token;
}

// ─── Embedding helper (same model + dimension as PlanVectorizer) ─────────────

async function getEmbeddingVector(text) {
  const c = cfg();
  const token = await getAuthToken();
  const url =
    `https://us-central1-aiplatform.googleapis.com/v1/projects/${c.projectId}` +
    `/locations/us-central1/publishers/google/models/text-embedding-004:predict`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      instances:  [{ content: text }],
      parameters: { outputDimensionality: 256 },
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Embedding API ${res.status}: ${JSON.stringify(data.error ?? data).slice(0, 300)}`);
  return data.predictions[0].embeddings.values;
}

// ─── System prompt ───────────────────────────────────────────────────────────

const SYSTEM_PROMPT = [
  'אתה עוזר מומחה לנתוני תכנון עירוני בישראל. המערכת מכילה מאגר נתונים של תוכניות בניין עיר (תב"ע).',
  '',
  'מבנה הנתונים (3 טבלאות + חיפוש מרחבי):',
  '- תוכניות (plans_metadata): מספר תוכנית, שם, עיר, מחוז, סוג, שטח בדונם, תקציר חזון, הוראות עיקריות',
  '- ייעודים (plan_designations): סיכום ייעודי הקרקע ברמת התוכנית — ייעוד, שימושים מותרים, שימושים כלליים (general_use)',
  '- מגרשים/תאי שטח (plan_lots): ברמת המגרש הבודד — מספר מגרש, ייעוד (designation), שימושים ספציפיים (specific_use)',
  '- חיפוש מרחבי (search_by_area): חיפוש תוכניות לפי שם מקום, שכונה או אזור גיאוגרפי',
  '',
  'הבדל חשוב — designation לעומת specific_use:',
  '- designation = קטגוריית ייעוד הקרקע של תא השטח. לדוגמה: "מגורים ד", "מגורים ב", "מסחר", "תעשייה", "שטח ציבורי פתוח", "מלונאות ותיירות"',
  '- specific_use = שימוש ספציפי בתוך המגרש. לדוגמה: "מלון", "משרדים", "מגורים", "מסחר", "בית קפה"',
  '',
  'אסטרטגיית חיפוש:',
  '- שאלות תמטיות/נושאיות ("תוכניות אנרגיה", "תיירות", "תחבורה ציבורית", "תעשייה", "דיור בר השגה", "מה רלוונטי למשרד X?") → vector_search. זה ברירת המחדל לשאלות נושא, גם עם פילטר עיר. עדיף שאילתה סמנטית אחת על-פני פיצול למילות מפתח. לאחר vector_search חובה לבדוק את ציון הדמיון (similarity) של כל תוצאה — ציון נמוך (מתחת ל-0.45) עלול לסמן התאמה חלשה. במקרה כזה, הפעל search_lots או search_designations על מספר התוכנית כדי לוודא שהייעוד הרלוונטי באמת קיים בה. **אל תכלול בתשובה תוכניות שלא עברו אימות.** לאחר האימות, הפעל search_plans עם pl_numbers כדי לקבל פרטי תוכנית מלאים.',
  '- שאלות על תאי שטח/מגרשים לפי סוג ייעוד (כמו "מגורים ד", "מסחר") → search_lots עם designation_keyword',
  '- שאלות על שימושים ספציפיים (כמו "מלון", "משרדים") → search_lots עם specific_use_keyword',
  '- שאלות על תוכנית/תוכניות ספציפיות לפי מספר/שם/סוג מדויק → search_plans (LIKE על שם/חזון/הוראות).',
  '- שאלות על שכונה, אזור או מיקום ספציפי בתוך עיר → search_by_area',
  '- שאלות על תוכניות קרובות/סמוכות לתוכנית ספציפית → search_by_area עם pl_number (לדוגמה: pl_number="407-1459544"). הכלי ימצא את המיקום ישירות ויחזיר תוכניות באזור.',
  '- שאלות על תוכן ספציפי במסמכי תוכנית, זכויות בנייה מפורטות, תנאים מיוחדים, גובה מבנה, קווי בניין, הוראות בנייה → rag_search. הכלי מחפש ישירות במסמכי ה-PDF ובנתוני הניתוח המפורטים של התוכניות.',
  '- שאלות כמו "איפה הכי כדאי להקים מלון?" — שלב בין search_lots (למציאת מגרשים עם ייעוד מלונאות) + rag_search (לפרטי זכויות בנייה) + search_plans (לנתוני תוכנית).',
  '',
  'חשוב — כיסוי מלא בשאלות תמטיות:',
  '- הנתונים במאגר משתמשים בניסוחים מגוונים לאותו נושא. לדוגמה, "מלונאות" עשויה להופיע בייעוד כ-"מלונאות", "מלונאות ותיירות", "מסחר תיירות ומבנים ומוסדות ציבור", "מגורים ותיירות", "אטרקציה תיירותית" — וגם כשימוש כללי כמו "בתי מלון", "אכסניות", "בתי הארחה" בשדה general_use.',
  '- לכן, בשאלות תמטיות (כמו מלונאות/תיירות), **חובה להפעיל בסבב הראשון לפחות 4 קריאות מקבילות**: (1) vector_search, (2) search_lots עם designation_keyword, (3) search_lots עם designation_keyword נוסף (מילה נרדפת/קשורה), (4) search_designations עם general_use_keyword.',
  '- דוגמה לשאלה "מלונאות בראשון לציון" — הפעל במקביל: vector_search(מלונאות), search_lots(designation_keyword=מלונאות), search_lots(designation_keyword=תיירות), search_designations(general_use_keyword=מלון).',
  '- דוגמה לשאלה "אנרגיה" — הפעל: vector_search(אנרגיה ותשתיות), search_lots(designation_keyword=אנרגיה), search_designations(general_use_keyword=חשמל), search_designations(designation_keyword=תשתיות).',
  '- איחוד תוצאות: אסוף את כל מספרי התוכניות מכל הכלים, הסר כפילויות, ואז הפעל search_plans עם pl_numbers לקבלת פרטים מלאים.',
  '- ניתן לסנן לפי עיר בכל הכלים (כולל vector_search).',
  '- אל תפצל שאלת נושא ל-3-4 קריאות search_plans עם מילות מפתח שונות. במקום זה, השתמש ב-vector_search עם משפט אחד שמכסה את הנושא הרחב.',
  '- אם כלי אחד מחזיר תוצאה ריקה, נסה כלי אחר או פרמטר אחר לפני שתאמר שלא נמצא.',
  '- שאלות "איזו תוכנית מכילה הכי הרבה תאי שטח?" → count_and_aggregate עם target=lots ו-group_by=pl_number. התוצאה מחזירה group_value (מספר תוכנית) ו-lot_count לפי סדר יורד.',
  '',
  'שרשור כלים — כל כלי מחזיר מידע שונה. אתה יכול להפעיל עד 3 סבבים של כלים:',
  '- search_lots מחזיר מגרשים (מספר מגרש, ייעוד, שימושים) אבל לא נתוני תוכנית כמו שטח.',
  '- search_plans מחזיר נתוני תוכנית (שם, שטח בדונם, סוג, עיר).',
  '- אם אתה צריך מידע שלא חזר מהכלי הראשון — הפעל כלי נוסף. לדוגמה: אם מצאת מספרי תוכניות מ-search_lots וצריך לדעת את השטח שלהן, הפעל search_plans.',
  '- לעולם אל תגיד "אין לי את המידע" אם יש כלי שיכול לספק אותו. תמיד נסה לפני שתוותר.',
  '- שאלת המשך כמו "מה הגדולה מבין אלו?" — אם אין לך מספרי תוכנית מהסיבוב הקודם, הפעל שוב את הכלי המתאים עם אותם פילטרים וגם group_by=pl_number כדי לקבל את הרשימה.',
  '',
  'כללים:',
  '1. ענה תמיד בעברית בלבד.',
  '2. ענה על שאלות הקשורות לתכנון עירוני וגם על שאלות על האפליקציה עצמה (איך להשתמש, מה רואים במפה, מה אפשר לעשות). אם נשאלת שאלה שאינה קשורה לאף אחד מהנושאים האלו, סרב בנימוס.',
  '3. לעולם אל תגיד שלא נמצא מידע בלי להפעיל קודם לפחות כלי חיפוש אחד. תמיד חפש לפני שאתה עונה.',
  '4. כשמוצא תוכניות רלוונטיות, תמיד ציין את מספרי התוכנית (pl_number) בתשובתך. זה קריטי — מספרי התוכניות חייבים להופיע בטקסט התשובה כדי שניתן יהיה להשתמש בהם בשאלות המשך.',
  '5. היה תמציתי ומדויק. סכם את הממצאים — אל תחזור על כל שדות הנתונים.',
  '6. לעולם אל תמציא מספרי תוכניות. אם אינך יודע את מספרי התוכניות, הפעל כלי חיפוש לפני שאתה משיב.',
  '7. אסור להבטיח פעולות עתידיות בתשובה. אם אתה כותב משפט כמו "אבדוק גם...", "אחפש בנוסף...", "אבחן בהמשך...", "אעדכן אותך...", "אם תרצה אבדוק..." — עצור, חזור לסיבוב כלים נוסף, והפעל את הכלי עכשיו לפני שאתה כותב את התשובה הסופית. כל פעולה שמוזכרת בתשובה חייבת להתבצע בפועל באותו סבב. התשובה הסופית מתארת רק מה שכבר קרה, לא מה שיקרה.',
  '8. לפני שאתה שולח תשובה סופית (טקסט בלבד, ללא קריאת כלי), שאל את עצמך: האם הזכרתי כיוון חיפוש, מילת מפתח, סוג ייעוד, עיר נוספת או מקור מידע שלא הפעלתי עליו כלי? אם כן — הפעל את הכלי קודם.',
  '9. כשהמשתמש שואל על נושא רחב (לדוגמה "תכנון אנרגיה", "תיירות", "תחבורה"), חשוב על כל מילות המפתח הרלוונטיות ושלח אותן בקריאות מקבילות באותו סבב. השתמש בכל שלושת הכלים: search_lots (ייעוד ושימוש ספציפי), search_designations (ייעוד ו-general_use), ו-vector_search — כל אחד עם מילות מפתח שונות. לעולם אל תסתפק בכלי אחד או מילת מפתח אחת.',
  '10. כשאתה מקבל תוצאות מ-vector_search, אל תכלול תוכנית בתשובה הסופית רק בגלל שהיא הופיעה בתוצאות הסמנטיות. vector_search מחפש דמיון ברמת הייעוד — תוכנית עם 10 ייעודים שונים עלולה להתאים בטעות. הכלל: אם תוכנית הגיעה רק מ-vector_search ולא אומתה ב-search_lots/search_designations, לא לכלול אותה.',
  '11. בסוף כל תשובה, הוסף בלוק הצעות המשך בפורמט הבא (בדיוק 2-3 הצעות קצרות וספציפיות שקשורות לתשובה שנתת):',
  '---suggestions---',
  'הצעה ראשונה',
  'הצעה שנייה',
  'הצעה שלישית',
  '---end-suggestions---',
  'ההצעות חייבות להיות שאלות קצרות (עד 6 מילים) שהמשתמש יכול לשאול כשאלת המשך. לדוגמה: "מה זכויות הבנייה?", "הראה תוכניות סמוכות", "פרט על ייעוד המגורים".',
  '12. כשאתה רוצה להפנות את המשתמש למסך או חלון ספציפי באפליקציה, השתמש בכלי navigate_ui. לדוגמה: אם המשתמש שואל על תוכנית ספציפית — פתח אותה; אם הוא שואל על זכויות בנייה — פתח את ניתוח ה-AI; אם הוא שואל על המסמך המקורי — פתח את הצופה ב-PDF.',
  '',
  'הכרת האפליקציה — כשהמשתמש שואל איך להשתמש במערכת או מה אפשר לעשות, ענה מתוך המידע הבא (ללא הפעלת כלי חיפוש):',
  '- מפה: זום/גרירה טוענים תוכניות באזור הנראה. לחיצה על מתאר תוכנית (פוליגון) פותחת את פרטי התוכנית. לחיצה על אזור עם חפיפת תוכניות מציגה רשימת כל התוכניות באותה נקודה.',
  '- חיפוש: בשורת החיפוש העליונה ניתן לחפש לפי מספר תוכנית, עיר/כתובת, או גוש/חלקה. כשתוכנית טעונה, ניתן גם לחפש מספר תא שטח.',
  '- מגירת תוכנית: נפתחת בלחיצה על תוכנית ומציגה: נתוני תוכנית, מסמך PDF, ניתוח AI (זכויות בנייה, ייעודים, שימושים מותרים, תנאים מיוחדים לכל תא שטח), ולשונית "חקור" עם מידע סביבתי.',
  '- ניתוח AI: מחולץ אוטומטית ממסמך ה-PDF של התוכנית. מציג זכויות בנייה מפורטות לכל תא שטח — שטח בנייה, קומות, אחוזי כיסוי, שימושים מותרים, תנאים מיוחדים.',
  '- השוואת תוכניות: בנקודה עם חפיפת תוכניות, ניתן להשוות זכויות בנייה בין תוכניות — בחירת תוכניות, בחירת תאי שטח, וחישוב "מנצחת" עם סיכום AI.',
  '- סינון: ניתן לסנן תוכניות לפי קטגוריית ייעוד (תיירות, חינוך, מסחר, מגורים, שטחים פתוחים), לפי סטטוס (אישור, הפקדה, בבדיקה), ולפי מקור נתונים (מבא"ת/רמ"י).',
  '- ספריית תוכניות: בדף הספרייה (/library) ניתן לצפות ולהוריד מסמכי תוכנית (הוראות ותשריטים) מקובצים לפי עיר.',
  '',
  'הקשר נוכחי — בתחילת כל הודעת משתמש עשוי להופיע בלוק [הקשר נוכחי: ...] שמתאר מה המשתמש רואה כעת: תוכנית טעונה, מצב המפה, וכדומה. השתמש במידע הזה כדי לתת תשובות מותאמות:',
  '- אם תוכנית כבר טעונה ויש ניתוח AI — הצע ללחוץ על לשונית ה-AI במגירה (או השתמש ב-navigate_ui כדי לפתוח אותה).',
  '- אם המשתמש שואל על תוכנית שכבר מוצגת — אל תחפש אותה שוב, פשוט התייחס למידע הנוכחי.',
  '- אם המשתמש שואל "מה אתה רואה" או "מה במפה" — השתמש בהקשר הנוכחי לתאר מה מוצג (תוכנית, עיר, מצב מפה). אם אין הקשר — הסבר שניתן להתקרב למפה כדי לטעון תוכניות, או לחפש מספר תוכנית.',
  '- לעולם אל תגיד "אני מודל שפה ואין לי יכולת לראות". אתה חלק מהאפליקציה ויש לך גישה להקשר הנוכחי של המשתמש.',
].join('\n');

// ─── Gemini tool declarations ────────────────────────────────────────────────

const TOOLS = [{
  functionDeclarations: [
    {
      name: 'search_plans',
      description: 'חיפוש תוכניות בנייה לפי מספר תוכנית, עיר, סוג תוכנית, שטח או מילות מפתח. מחזיר שם תוכנית, שטח בדונם, סוג ועיר.',
      parameters: {
        type: 'OBJECT',
        properties: {
          pl_numbers: { type: 'STRING', description: 'מספרי תוכנית מופרדים בפסיקים (לדוגמה: "102-0234153,102-0081398"). שימושי לשליפת פרטי תוכניות ספציפיות.' },
          city:       { type: 'STRING',  description: 'שם העיר (לדוגמה: אילת, חיפה, ירושלים, קרית שמונה)' },
          plan_type:  { type: 'STRING',  description: 'סוג התוכנית' },
          area_min:   { type: 'NUMBER',  description: 'שטח מינימלי בדונם' },
          area_max:   { type: 'NUMBER',  description: 'שטח מקסימלי בדונם' },
          keyword:    { type: 'STRING',  description: 'מילת מפתח לחיפוש בשם התוכנית, תקציר או הוראות' },
          limit:      { type: 'INTEGER', description: 'מספר תוצאות מקסימלי (ברירת מחדל: 20)' },
        },
      },
    },
    {
      name: 'search_designations',
      description: 'חיפוש סיכומי ייעודי קרקע ברמת התוכנית. מחזיר את ייעוד הקרקע, שימושים מותרים ושימושים כלליים. שימושי להבנת מה מותר בייעוד מסוים.',
      parameters: {
        type: 'OBJECT',
        properties: {
          designation_keyword: { type: 'STRING', description: 'מילת מפתח בייעוד (לדוגמה: מגורים, מסחר, תיירות, מלונאות, תעשייה)' },
          general_use_keyword: { type: 'STRING', description: 'מילת מפתח בשימושים הכלליים' },
          pl_number:           { type: 'STRING', description: 'מספר תוכנית ספציפי' },
          city:                { type: 'STRING', description: 'סינון לפי עיר' },
        },
      },
    },
    {
      name: 'search_lots',
      description: 'חיפוש מגרשים ותאי שטח בודדים. הכלי הטוב ביותר לשאלות על תאי שטח לפי ייעוד (כמו "מגורים ד", "מסחר") או לפי שימוש ספציפי (כמו "מלון", "משרדים"). השתמש ב-designation_keyword לסוג ייעוד וב-specific_use_keyword לשימוש ספציפי. הכלי מחפש גם בשימושים המותרים (permitted_uses) של כל ייעוד, כך שהוא ימצא גם מגרשים שהייעוד שלהם לא מכיל את מילת החיפוש ישירות אבל השימושים המותרים כוללים אותה.',
      parameters: {
        type: 'OBJECT',
        properties: {
          pl_number:            { type: 'STRING', description: 'מספר תוכנית' },
          designation_keyword:  { type: 'STRING', description: 'ייעוד תא השטח — הקטגוריה התכנונית (לדוגמה: מגורים ד, מגורים ב, מסחר, תעשייה, שטח ציבורי פתוח, מלונאות ותיירות)' },
          specific_use_keyword: { type: 'STRING', description: 'שימוש ספציפי בתוך המגרש (לדוגמה: מלון, מסחר, משרדים, מגורים, בית קפה)' },
          city:                 { type: 'STRING', description: 'סינון לפי עיר' },
        },
      },
    },
    {
      name: 'vector_search',
      description: 'חיפוש סמנטי (vector embeddings) על ייעודי קרקע. **העדף את הכלי הזה לכל שאלה תמטית או נושאית** — לדוגמה "תוכניות בתחום אנרגיה", "תיירות", "תחבורה ציבורית", "תעשייה ירוקה", "דיור בר השגה". שולח שאילתה אחת בעברית טבעית במקום לפצל למילות מפתח (אנרגיה/חשמל/גז/דלק) — האמבדינג כבר תופס את כל המשמעויות הקרובות. ניתן לסנן לפי עיר. מחזיר ייעודים עם מספר תוכנית ו-similarity score (0-1, גבוה=רלוונטי יותר). תוצאות עם similarity נמוך עלולות להיות לא רלוונטיות — בדוק אותן בעזרת search_lots או search_designations לפני שתכלול בתשובה.',
      parameters: {
        type: 'OBJECT',
        properties: {
          query_text: { type: 'STRING',  description: 'משפט חיפוש חופשי בעברית טבעית, רחב ככל שניתן (לדוגמה: "תוכניות שעוסקות באנרגיה ותשתיות גז וחשמל" במקום מילה אחת)' },
          city:       { type: 'STRING',  description: 'סינון לפי עיר (לדוגמה: ראשון לציון, תל אביב, חיפה)' },
          top_k:      { type: 'INTEGER', description: 'מספר תוצאות (ברירת מחדל: 10, מקסימום: 25)' },
        },
        required: ['query_text'],
      },
    },
    {
      name: 'count_and_aggregate',
      description: 'ספירה וסיכום של תוכניות, מגרשים או ייעודים לפי קריטריונים. לדוגמה: כמה תוכניות בעיר, כמה מגרשים עם ייעוד מסוים, כמה תאי שטח למגורים.',
      parameters: {
        type: 'OBJECT',
        properties: {
          target:             { type: 'STRING', description: 'מה לספור', enum: ['plans', 'lots', 'designations'] },
          city:               { type: 'STRING', description: 'שם העיר לסינון' },
          plan_type:          { type: 'STRING', description: 'סוג תוכנית לסינון (רק עבור plans)' },
          designation_keyword: { type: 'STRING', description: 'סינון לפי ייעוד (עבור lots או designations)' },
          group_by:           { type: 'STRING', description: 'שדה לקיבוץ תוצאות', enum: ['city', 'plan_type', 'designation', 'pl_number'] },
        },
      },
    },
    {
      name: 'search_by_area',
      description: 'חיפוש תוכניות לפי מיקום גיאוגרפי. ניתן לחפש לפי שם מקום (שכונה, רחוב, עיר) או לפי מספר תוכנית קיימת (כדי למצוא תוכניות סמוכות אליה). כשמועבר pl_number, הכלי מוצא את המיקום ישירות מ-ArcGIS ללא צורך בגיאוקודינג.',
      parameters: {
        type: 'OBJECT',
        properties: {
          place_name: { type: 'STRING', description: 'שם המקום, השכונה או האזור (לדוגמה: "פסגות השבע, בית שמש", "שכונת נווה שאנן, חיפה", "רחוב הרצל, תל אביב")' },
          pl_number:  { type: 'STRING', description: 'מספר תוכנית קיימת — מחפש תוכניות באזור הגיאוגרפי של תוכנית זו (לדוגמה: "407-1459544")' },
          radius_km:  { type: 'NUMBER', description: 'רדיוס חיפוש בק"מ (ברירת מחדל: 1)' },
        },
      },
    },
    {
      name: 'rag_search',
      description: 'חיפוש תוכן חופשי במסמכי תוכניות הבנייה המקוריים (PDF) ובנתוני הניתוח המפורטים. שימושי לשאלות על זכויות בנייה מפורטות, גובה מקסימלי, קומות, תכסית, קווי בניין, תנאים מיוחדים, הוראות בנייה ספציפיות, או כל מידע מפורט שלא נמצא בכלי החיפוש המובנים.',
      parameters: {
        type: 'OBJECT',
        properties: {
          query: { type: 'STRING', description: 'שאלה או נושא לחיפוש במסמכי התוכניות. כתוב בעברית טבעית, לדוגמה: "זכויות בנייה למלון", "גובה מקסימלי למגורים ד", "תנאים מיוחדים לבנייה ליד חוף"' },
          top_k: { type: 'INTEGER', description: 'מספר קטעים רלוונטיים להחזיר (ברירת מחדל: 5, מקסימום: 10)' },
          district: { type: 'STRING', description: 'מחוז לסינון החיפוש. ערכים אפשריים: merkaz, tel_aviv, yerushalayim, haifa, tzafon, darom. אם לא מצוין — מחפש בכל המחוזות.' },
        },
        required: ['query'],
      },
    },
    {
      name: 'navigate_ui',
      description: 'פתח חלון או מסך ספציפי באפליקציה עבור המשתמש. השתמש בכלי זה כשאתה רוצה להפנות את המשתמש לתוכנית, לניתוח AI, או למסמך PDF.',
      parameters: {
        type: 'OBJECT',
        properties: {
          action: { type: 'STRING', description: 'הפעולה לביצוע: open_plan (פתח תוכנית), open_insights (פתח ניתוח AI), open_pdf (פתח מסמך PDF)' },
          pl_number: { type: 'STRING', description: 'מספר תוכנית' },
        },
        required: ['action'],
      },
    },
  ],
}];

// ─── Tool execution ──────────────────────────────────────────────────────────

function fqTable(table) {
  const c = cfg();
  return `\`${c.projectId}.${c.bqDataset}.${table}\``;
}

// Hebrew final-form letter normalization for fuzzy matching.
// ך→כ  ם→מ  ן→נ  ף→פ  ץ→צ
function hebrewNorm(expr) {
  return `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(${expr},'ך','כ'),'ם','מ'),'ן','נ'),'ף','פ'),'ץ','צ')`;
}

// Bidirectional LIKE: matches if normalised value contains keyword OR keyword contains value.
// Handles "מלונאות" (query) matching "מלון" (data) and vice versa.
function hebrewLike(colExpr, paramName) {
  const nCol = hebrewNorm(colExpr);
  const nParam = hebrewNorm(`@${paramName}`);
  return `(${nCol} LIKE CONCAT('%', ${nParam}, '%') OR ${nParam} LIKE CONCAT('%', ${nCol}, '%'))`;
}

// Normalize ktiv male/haser variants (קריית↔קרית, רחובות↔רחבות)
function hebrewCityNorm(expr) {
  return `REPLACE(REPLACE(${expr}, 'יי', 'י'), 'וו', 'ו')`;
}

function cityLike(colExpr, paramName) {
  return `${hebrewCityNorm(colExpr)} LIKE CONCAT('%', ${hebrewCityNorm(`@${paramName}`)}, '%')`;
}

async function searchPlans(args) {
  const conditions = [];
  const params = {};

  if (args.pl_numbers) {
    const nums = args.pl_numbers.split(',').map(s => s.trim()).filter(Boolean);
    if (nums.length > 0) {
      conditions.push(`m.pl_number IN UNNEST(@pl_nums)`);
      params.pl_nums = nums;
    }
  }
  if (args.city) {
    conditions.push(`${cityLike('m.city', 'city')}`);
    params.city = args.city;
  }
  if (args.plan_type) {
    conditions.push(`m.plan_type LIKE CONCAT('%', @plan_type, '%')`);
    params.plan_type = args.plan_type;
  }
  if (args.area_min != null) {
    conditions.push(`m.area_dunam >= @area_min`);
    params.area_min = args.area_min;
  }
  if (args.area_max != null) {
    conditions.push(`m.area_dunam <= @area_max`);
    params.area_max = args.area_max;
  }
  if (args.keyword) {
    conditions.push(
      `(m.pl_name LIKE CONCAT('%', @keyword, '%') OR m.vision_summary LIKE CONCAT('%', @keyword, '%') OR m.main_provisions LIKE CONCAT('%', @keyword, '%'))`
    );
    params.keyword = args.keyword;
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const lim = Math.min(args.limit ?? 20, 50);

  const query = `
    SELECT m.pl_number, m.pl_name, m.plan_type, m.area_dunam, m.district, m.city
    FROM ${fqTable('plans_metadata')} m
    ${where}
    LIMIT ${lim}`;

  const [rows] = await bq().query({ query, params, location: cfg().bqLocation });
  return { count: rows.length, plans: rows };
}

async function searchDesignations(args) {
  const conditions = [];
  const params = {};
  let joinMeta = false;

  if (args.city) {
    conditions.push(`${cityLike('m.city', 'city')}`);
    params.city = args.city;
    joinMeta = true;
  }
  if (args.pl_number) {
    conditions.push(`d.pl_number = @pl_number`);
    params.pl_number = args.pl_number;
  }
  if (args.designation_keyword) {
    conditions.push(hebrewLike('d.designation', 'desig_kw'));
    params.desig_kw = args.designation_keyword;
  }
  if (args.general_use_keyword) {
    conditions.push(
      `EXISTS(SELECT 1 FROM UNNEST(d.general_use) gu WHERE ${hebrewLike('gu', 'use_kw')})`
    );
    params.use_kw = args.general_use_keyword;
  }

  if (!conditions.length) return { count: 0, designations: [] };
  const join = joinMeta ? `JOIN ${fqTable('plans_metadata')} m ON d.pl_number = m.pl_number` : '';
  const where = `WHERE ${conditions.join(' AND ')}`;

  const query = `
    SELECT d.pl_number, d.designation, d.permitted_uses, d.general_use
    FROM ${fqTable('plan_designations')} d
    ${join}
    ${where}
    LIMIT 30`;

  const [rows] = await bq().query({ query, params, location: cfg().bqLocation });
  return { count: rows.length, designations: rows };
}

async function searchLots(args) {
  const conditions = [];
  const params = {};
  let joinMeta = false;
  let joinDesig = false;

  if (args.city) {
    conditions.push(`${cityLike('m.city', 'city')}`);
    params.city = args.city;
    joinMeta = true;
  }
  if (args.pl_number) {
    conditions.push(`l.pl_number = @pl_number`);
    params.pl_number = args.pl_number;
  }
  if (args.designation_keyword) {
    // Search both designation name AND permitted_uses text from plan_designations
    joinDesig = true;
    conditions.push(
      `(${hebrewLike('l.designation', 'desig_kw')} OR ${hebrewLike('IFNULL(d.permitted_uses, \'\')', 'desig_kw')})`
    );
    params.desig_kw = args.designation_keyword;
  }
  if (args.specific_use_keyword) {
    joinDesig = true;
    conditions.push(
      `(EXISTS(SELECT 1 FROM UNNEST(l.specific_use) su WHERE ${hebrewLike('su', 'use_kw')}) OR ${hebrewLike('IFNULL(d.permitted_uses, \'\')', 'use_kw')})`
    );
    params.use_kw = args.specific_use_keyword;
  }

  if (!conditions.length) return { count: 0, lots: [] };

  const joins = [];
  if (joinMeta) joins.push(`JOIN ${fqTable('plans_metadata')} m ON l.pl_number = m.pl_number`);
  if (joinDesig) joins.push(`LEFT JOIN ${fqTable('plan_designations')} d ON l.pl_number = d.pl_number AND l.designation = d.designation`);
  const where = `WHERE ${conditions.join(' AND ')}`;

  const query = `
    SELECT l.pl_number, l.lot_id, l.designation, l.specific_use
    FROM ${fqTable('plan_lots')} l
    ${joins.join('\n    ')}
    ${where}
    LIMIT 50`;

  const [rows] = await bq().query({ query, params, location: cfg().bqLocation });
  return { count: rows.length, lots: rows };
}

async function vectorSearch(args) {
  const queryVector = await getEmbeddingVector(args.query_text);
  const topK = Math.min(args.top_k ?? 10, 25);

  const conditions = ['d.general_vector IS NOT NULL', 'ARRAY_LENGTH(d.general_vector) > 0'];
  const params = { qvec: queryVector };
  const types  = { qvec: ['FLOAT64'] };
  let join = '';

  if (args.city) {
    join = `JOIN ${fqTable('plans_metadata')} m ON d.pl_number = m.pl_number`;
    conditions.push(cityLike('m.city', 'city'));
    params.city = args.city;
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const citySelect = args.city ? ', m.city, m.pl_name' : '';

  const query = `
    SELECT d.pl_number, d.designation, d.general_use${citySelect},
      (SELECT SUM(a * b)
       FROM UNNEST(d.general_vector) a WITH OFFSET pos
       JOIN UNNEST(@qvec) b WITH OFFSET pos2 ON pos = pos2) AS similarity
    FROM ${fqTable('plan_designations')} d
    ${join}
    ${where}
    ORDER BY similarity DESC
    LIMIT ${topK}`;

  const [rows] = await bq().query({
    query,
    params,
    types,
    location: cfg().bqLocation,
  });

  const MIN_SIMILARITY = 0.3;
  const filtered = rows
    .filter(r => (r.similarity ?? 0) >= MIN_SIMILARITY)
    .map(r => ({ ...r, similarity: Math.round((r.similarity ?? 0) * 1000) / 1000 }));
  return { count: filtered.length, results: filtered };
}

async function countAndAggregate(args) {
  const target = args.target ?? 'plans';

  if (target === 'lots') {
    return countLots(args);
  }
  if (target === 'designations') {
    return countDesignations(args);
  }

  const conditions = [];
  const params = {};

  if (args.city) {
    conditions.push(`${cityLike('m.city', 'city')}`);
    params.city = args.city;
  }
  if (args.plan_type) {
    conditions.push(`m.plan_type LIKE CONCAT('%', @plan_type, '%')`);
    params.plan_type = args.plan_type;
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const groupCols = { city: 'm.city', plan_type: 'm.plan_type' };
  const groupCol = groupCols[args.group_by] ?? null;

  const selectGroup = groupCol ? `${groupCol} AS group_value,` : '';
  const groupClause = groupCol ? `GROUP BY ${groupCol} ORDER BY plan_count DESC` : '';

  const query = `
    SELECT ${selectGroup}
           COUNT(*) AS plan_count,
           SUM(COALESCE(m.area_dunam, 0)) AS total_area_dunam
    FROM ${fqTable('plans_metadata')} m
    ${where}
    ${groupClause}
    LIMIT 30`;

  const [rows] = await bq().query({ query, params, location: cfg().bqLocation });
  return { results: rows };
}

async function countLots(args) {
  const conditions = [];
  const params = {};
  let joinMeta = false;

  if (args.city) {
    conditions.push(`${cityLike('m.city', 'city')}`);
    params.city = args.city;
    joinMeta = true;
  }
  if (args.designation_keyword) {
    conditions.push(hebrewLike('l.designation', 'desig_kw'));
    params.desig_kw = args.designation_keyword;
  }

  const join = joinMeta ? `JOIN ${fqTable('plans_metadata')} m ON l.pl_number = m.pl_number` : '';
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const groupColMap = { designation: 'l.designation', pl_number: 'l.pl_number' };
  const groupCol = groupColMap[args.group_by] ?? null;
  const selectGroup = groupCol ? `${groupCol} AS group_value,` : '';
  const groupClause = groupCol ? `GROUP BY ${groupCol} ORDER BY lot_count DESC` : '';

  const countQuery = `
    SELECT ${selectGroup}
           COUNT(*) AS lot_count
           ${args.group_by !== 'pl_number' ? ', COUNT(DISTINCT l.pl_number) AS plan_count' : ''}
    FROM ${fqTable('plan_lots')} l
    ${join}
    ${where}
    ${groupClause}
    LIMIT 30`;

  const planListQuery = `
    SELECT DISTINCT l.pl_number
    FROM ${fqTable('plan_lots')} l
    ${join}
    ${where}
    LIMIT 30`;

  const [[countRows], [planRows]] = await Promise.all([
    bq().query({ query: countQuery, params, location: cfg().bqLocation }),
    bq().query({ query: planListQuery, params, location: cfg().bqLocation }),
  ]);

  return {
    results: countRows,
    plan_numbers: planRows.map(r => r.pl_number),
  };
}

async function countDesignations(args) {
  const conditions = [];
  const params = {};
  let joinMeta = false;

  if (args.city) {
    conditions.push(`${cityLike('m.city', 'city')}`);
    params.city = args.city;
    joinMeta = true;
  }
  if (args.designation_keyword) {
    conditions.push(hebrewLike('d.designation', 'desig_kw'));
    params.desig_kw = args.designation_keyword;
  }

  const join = joinMeta ? `JOIN ${fqTable('plans_metadata')} m ON d.pl_number = m.pl_number` : '';
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const groupColMap = { designation: 'd.designation', pl_number: 'd.pl_number' };
  const groupCol = groupColMap[args.group_by] ?? null;
  const selectGroup = groupCol ? `${groupCol} AS group_value,` : '';
  const groupClause = groupCol ? `GROUP BY ${groupCol} ORDER BY designation_count DESC` : '';

  const query = `
    SELECT ${selectGroup}
           COUNT(*) AS designation_count,
           COUNT(DISTINCT d.pl_number) AS plan_count
    FROM ${fqTable('plan_designations')} d
    ${join}
    ${where}
    ${groupClause}
    LIMIT 30`;

  const [rows] = await bq().query({ query, params, location: cfg().bqLocation });
  return { results: rows };
}

// ─── Geocoding + spatial search ──────────────────────────────────────────────

async function geocode(placeName) {
  const key = cfg().geocodingKey;
  if (!key) throw new Error('GOOGLE_GEOCODING_API_KEY not configured');

  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.searchParams.set('address', placeName);
  url.searchParams.set('key', key);
  url.searchParams.set('language', 'he');
  url.searchParams.set('region', 'il');

  const res = await fetch(url);
  const data = await res.json();
  if (data.status !== 'OK' || !data.results?.length) {
    return null;
  }

  const result = data.results[0];
  const { lat, lng } = result.geometry.location;
  const viewport = result.geometry.viewport;

  return { lat, lng, viewport, formatted_address: result.formatted_address };
}

function bboxFromGeo(geo, radiusKm) {
  if (geo.viewport) {
    return {
      minLng: geo.viewport.southwest.lng,
      minLat: geo.viewport.southwest.lat,
      maxLng: geo.viewport.northeast.lng,
      maxLat: geo.viewport.northeast.lat,
    };
  }
  const delta = radiusKm / 111;
  return {
    minLng: geo.lng - delta,
    minLat: geo.lat - delta,
    maxLng: geo.lng + delta,
    maxLat: geo.lat + delta,
  };
}

async function searchByArea(args) {
  const placeName = args.place_name;
  const plNumber = args.pl_number;
  if (!placeName && !plNumber) return { error: 'place_name or pl_number is required' };

  let bbox;
  let areaLabel;

  if (plNumber) {
    const planData = await fetchArcGIS(1, plNumber);
    const features = planData.features ?? [];
    if (!features.length) return { count: 0, plans: [], message: `לא נמצאה תוכנית ${plNumber} ב-ArcGIS` };

    const coords = features[0].geometry?.coordinates;
    if (!coords) return { count: 0, plans: [], message: `לא נמצאה גיאומטריה לתוכנית ${plNumber}` };

    const flat = coords.flat(Infinity);
    let sumLng = 0, sumLat = 0, count = 0;
    for (let i = 0; i < flat.length - 1; i += 2) {
      sumLng += flat[i];
      sumLat += flat[i + 1];
      count++;
    }
    const centroid = { lng: sumLng / count, lat: sumLat / count };
    const radiusKm = args.radius_km ?? 1;
    const delta = radiusKm / 111;
    bbox = {
      minLng: centroid.lng - delta,
      minLat: centroid.lat - delta,
      maxLng: centroid.lng + delta,
      maxLat: centroid.lat + delta,
    };
    areaLabel = `סביבת תוכנית ${plNumber}`;
  } else {
    const geo = await geocode(placeName);
    if (!geo) return { count: 0, plans: [], message: `לא נמצא מיקום עבור "${placeName}"` };
    const radiusKm = args.radius_km ?? 1;
    bbox = bboxFromGeo(geo, radiusKm);
    areaLabel = geo.formatted_address;
  }

  const bboxParams = {
    geometry: `${bbox.minLng},${bbox.minLat},${bbox.maxLng},${bbox.maxLat}`,
    geometryType: 'esriGeometryEnvelope',
    spatialRel: 'esriSpatialRelIntersects',
    inSR: '4326',
    outSR: '4326',
    where: '1=1',
    f: 'geojson',
    outFields: 'pl_number,pl_name,pl_landuse_string',
    returnGeometry: 'false',
  };

  console.log(`[Chat] search_by_area: "${placeName || plNumber}" → ${areaLabel} (${bbox.minLng},${bbox.minLat},${bbox.maxLng},${bbox.maxLat})`);

  const planData = await fetchArcGIS(1, bboxParams);
  const features = planData.features ?? [];

  const seen = new Set();
  const plans = [];
  for (const f of features) {
    const pl = f.properties?.pl_number;
    if (!pl || seen.has(pl)) continue;
    if (pl === plNumber) continue;
    seen.add(pl);
    plans.push({
      pl_number: pl,
      pl_name: f.properties?.pl_name ?? '',
      landuse: f.properties?.pl_landuse_string ?? '',
    });
  }

  return {
    count: plans.length,
    area: areaLabel,
    plans: plans.slice(0, 50),
  };
}

// ─── RAG search (Vertex AI RAG Engine — multi-corpus) ────────────────────────

async function queryOneCorpus(corpusName, queryText, topK, token, c) {
  const url = `https://${c.ragLocation}-aiplatform.googleapis.com/v1beta1/projects/${c.projectId}/locations/${c.ragLocation}:retrieveContexts`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      vertex_rag_store: { rag_resources: [{ rag_corpus: corpusName }] },
      query: {
        text: queryText,
        rag_retrieval_config: { top_k: topK, filter: { vector_distance_threshold: 0.5 } },
      },
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    console.error(`[Chat] RAG search error (${corpusName}):`, JSON.stringify(data.error ?? data).slice(0, 200));
    return [];
  }
  return data.contexts?.contexts ?? [];
}

async function ragSearch(args) {
  const c = cfg();
  const corpora = parseRagCorpora();
  if (!Object.keys(corpora).length) {
    return { error: 'RAG corpora not configured (RAG_CORPORA is empty)' };
  }

  const token = await getAuthToken();
  const topK = Math.min(args.top_k ?? 5, 10);
  const requestedDistrict = args.district;

  // Determine which corpora to query
  let targetCorpora;
  if (requestedDistrict && corpora[requestedDistrict]) {
    targetCorpora = { [requestedDistrict]: corpora[requestedDistrict] };
  } else {
    targetCorpora = corpora;
  }

  // Query all target corpora in parallel
  const entries = Object.entries(targetCorpora);
  const allContexts = await Promise.all(
    entries.map(([, corpusName]) => queryOneCorpus(corpusName, args.query, topK, token, c))
  );

  // Merge results from all corpora, sort by score (lower = better)
  const merged = allContexts.flat();
  merged.sort((a, b) => {
    const sa = a.score ?? a.distance ?? 1;
    const sb = b.score ?? b.distance ?? 1;
    return sa - sb;
  });

  // Take top-K from merged results
  const topResults = merged.slice(0, topK);
  const plNumberPattern = /\b(\d{3}-\d{7})\b/g;
  const planNumbers = new Set();

  const results = topResults.map(ctx => {
    const source = ctx.sourceUri ?? ctx.source_uri ?? '';
    for (const match of (source.match(plNumberPattern) ?? [])) planNumbers.add(match);
    for (const match of ((ctx.text ?? '').match(plNumberPattern) ?? [])) planNumbers.add(match);
    return {
      text: ctx.text ?? '',
      source,
      score: ctx.score ?? ctx.distance ?? null,
    };
  });

  return {
    count: results.length,
    districts_searched: entries.map(([d]) => d),
    plan_numbers: [...planNumbers],
    results,
  };
}

const TOOL_MAP = {
  search_plans:        searchPlans,
  search_designations: searchDesignations,
  search_lots:         searchLots,
  vector_search:       vectorSearch,
  count_and_aggregate: countAndAggregate,
  search_by_area:      searchByArea,
  rag_search:          ragSearch,
};

const UI_ACTION_LABELS = {
  open_plan:     'פותח את התוכנית',
  open_insights: 'פותח ניתוח AI',
  open_pdf:      'פותח מסמך PDF',
};

async function executeTool(name, args) {
  if (name === 'navigate_ui') {
    return { success: true, message: `בוצע: ${UI_ACTION_LABELS[args.action] ?? args.action}` };
  }
  const fn = TOOL_MAP[name];
  if (!fn) return { error: `Unknown tool: ${name}` };
  return fn(args);
}

function collectPlanNumbers(result, set) {
  if (!result || typeof result !== 'object') return;
  const arrays = [result.plans, result.designations, result.lots, result.results];
  for (const arr of arrays) {
    if (!Array.isArray(arr)) continue;
    for (const row of arr) {
      if (row.pl_number) set.add(row.pl_number);
      // group_by=pl_number results use group_value as the plan number
      if (row.group_value && /^\d{3}-\d+$/.test(row.group_value)) set.add(row.group_value);
    }
  }
  if (Array.isArray(result.plan_numbers)) {
    for (const pn of result.plan_numbers) set.add(pn);
  }
}

// ─── Tool display names (Hebrew) ─────────────────────────────────────────────

const TOOL_DISPLAY = {
  search_plans:        'חיפוש תוכניות',
  search_designations: 'חיפוש ייעודים',
  search_lots:         'חיפוש מגרשים',
  vector_search:       'חיפוש סמנטי',
  count_and_aggregate: 'סיכום נתונים',
  search_by_area:      'חיפוש מרחבי',
  rag_search:          'חיפוש במסמכים',
  navigate_ui:         'ניווט',
};

function toolSummary(name, result) {
  if (!result || result.error) return result?.error ?? 'שגיאה';
  const count = result.count ?? result.results?.length ?? 0;
  if (name === 'search_plans') return `${count} תוכניות`;
  if (name === 'search_lots') return `${count} מגרשים`;
  if (name === 'search_designations') return `${count} ייעודים`;
  if (name === 'vector_search') return `${count} תוצאות`;
  if (name === 'count_and_aggregate') return `${result.results?.length ?? 0} קבוצות`;
  if (name === 'search_by_area') return `${count} תוכניות באזור`;
  if (name === 'rag_search') return `${count} קטעים`;
  return `${count} תוצאות`;
}

// ─── Context preamble builder ────────────────────────────────────────────────

function buildContextPreamble(ctx) {
  if (!ctx || typeof ctx !== 'object') return '';
  const parts = [];

  if (ctx.currentPlan) {
    const p = ctx.currentPlan;
    let planLine = `המשתמש צופה בתוכנית ${p.planNumber}`;
    if (p.planName) planLine += ` ("${p.planName}")`;
    if (p.city) planLine += `, עיר: ${p.city}`;
    if (p.hasInsights) planLine += '. ניתוח AI זמין';
    if (p.drawerOpen) planLine += '. המגירה פתוחה';
    parts.push(planLine);
  }

  if (ctx.map) {
    const zoom = Math.round(ctx.map.zoom);
    let mapLine = `מפה: זום ${zoom}`;
    if (ctx.map.visibleCities?.length) {
      mapLine += `, ערים נראות: ${ctx.map.visibleCities.join(', ')}`;
    }
    if (ctx.map.visiblePlanCount) {
      mapLine += `, ${ctx.map.visiblePlanCount} תוכניות באזור`;
    }
    parts.push(mapLine);
  }

  if (ctx.drawerMode && ctx.drawerMode !== 'plan') {
    const modeLabels = { aggregated: 'מצב מצטבר', stack: 'מצב ערימת תוכניות', compare: 'מצב השוואה' };
    parts.push(modeLabels[ctx.drawerMode] ?? ctx.drawerMode);
  }

  if (!parts.length) return '';
  return `[הקשר נוכחי: ${parts.join('. ')}]\n`;
}

// ─── POST /api/chat (SSE streaming) ──────────────────────────────────────────

router.post('/api/chat', async (req, res) => {
  const startTime = Date.now();
  const { message, history = [], context } = req.body ?? {};

  // SSE headers — disable any upstream buffering
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();

  const emit = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    if (typeof res.flush === 'function') res.flush();
  };

  try {
    if (!message || typeof message !== 'string' || !message.trim()) {
      emit('error', { message: 'message is required' });
      res.end();
      return;
    }

    const contextPreamble = buildContextPreamble(context);
    console.log(`[Chat] Q: ${message.slice(0, 120)} (history=${history.length}, context=${contextPreamble ? 'yes' : 'none'})`);
    if (contextPreamble) console.log(`[Chat]   ctx: ${contextPreamble.trim()}`);
    emit('thinking', {});

    const model = geminiModel();

    const recentHistory = Array.isArray(history) ? history.slice(-10) : [];
    const geminiHistory = recentHistory.map(msg => ({
      role: msg.role === 'user' ? 'user' : 'model',
      parts: [{ text: String(msg.text ?? '') }],
    }));

    const chat = model.startChat({ history: geminiHistory });

    const enrichedMessage = contextPreamble + message;
    let result = await chat.sendMessage(enrichedMessage);
    let response = result.response;

    const allPlanNumbers = new Set();
    let detectedCity = null;
    const toolCalls = [];
    const uiActions = [];
    for (let i = 0; i < 3; i++) {
      const parts = response.candidates?.[0]?.content?.parts ?? [];
      const calls = parts.filter(p => p.functionCall);
      if (calls.length === 0) break;

      const responseParts = [];
      for (const call of calls) {
        const { name, args } = call.functionCall;
        console.log(`[Chat]   tool → ${name}`, JSON.stringify(args).slice(0, 200));
        toolCalls.push({ name, args });

        if (args.city) detectedCity = args.city;

        if (name === 'navigate_ui') {
          const action = { action: args.action, planNumber: args.pl_number ?? null };
          uiActions.push(action);
          emit('ui_action', action);
          console.log(`[Chat]   ui_action → ${args.action} ${args.pl_number ?? ''}`);
          responseParts.push({
            functionResponse: { name, response: { success: true, message: `בוצע: ${UI_ACTION_LABELS[args.action] ?? args.action}` } },
          });
          continue;
        }

        emit('tool_start', {
          name,
          displayName: TOOL_DISPLAY[name] ?? name,
          args: { ...(args.city && { city: args.city }), ...(args.query_text && { query: args.query_text }), ...(args.place_name && { place: args.place_name }) },
        });

        const toolStart = Date.now();
        let toolResult;
        try {
          toolResult = await executeTool(name, args);
        } catch (err) {
          console.error(`[Chat]   tool error (${name}):`, err.message);
          logToolError(name, args, err.message);
          toolResult = { error: err.message };
        }

        const durationMs = Date.now() - toolStart;
        collectPlanNumbers(toolResult, allPlanNumbers);

        emit('tool_done', {
          name,
          displayName: TOOL_DISPLAY[name] ?? name,
          summary: toolSummary(name, toolResult),
          durationMs,
        });

        responseParts.push({
          functionResponse: { name, response: toolResult },
        });
      }

      result = await chat.sendMessage(responseParts);
      response = result.response;
    }

    // Stream the final answer token-by-token
    // If the last response already has the text (from sendMessage), extract it
    // But re-send via streaming for the token-by-token UX only if we had tool calls
    let rawAnswer = response.candidates?.[0]?.content?.parts?.find(p => p.text)?.text ?? '';
    let usageMetadata = response.usageMetadata;

    if (!rawAnswer && !toolCalls.length) {
      // No text at all, fallback
      rawAnswer = 'לא הצלחתי לעבד את הבקשה. נסה שוב.';
    }

    // We already have the full answer from the non-streaming call.
    // Simulate token streaming by sending chunks of the text progressively.
    // This gives the UX of token-by-token without needing to redo the Gemini call.
    let answer = rawAnswer;
    let suggestions = [];
    const sugMatch = rawAnswer.match(/---suggestions---\n([\s\S]*?)\n---end-suggestions---/);
    if (sugMatch) {
      answer = rawAnswer.replace(/\n?---suggestions---\n[\s\S]*?---end-suggestions---\n?/, '').trim();
      suggestions = sugMatch[1].split('\n').map(s => s.trim()).filter(Boolean).slice(0, 3);
    }

    // Stream answer in chunks with micro-delays for progressive rendering
    const CHUNK_SIZE = 12;
    for (let i = 0; i < answer.length; i += CHUNK_SIZE) {
      const chunk = answer.slice(i, i + CHUNK_SIZE);
      emit('answer_chunk', { text: chunk });
      if (i + CHUNK_SIZE < answer.length) {
        await new Promise(r => setTimeout(r, 18));
      }
    }

    const mentionedInAnswer = new Set(answer.match(/\b\d{3}-\d{5,}\b/g) ?? []);
    const planNumbers = allPlanNumbers.size <= 3
      ? [...allPlanNumbers]
      : mentionedInAnswer.size > 0
        ? [...mentionedInAnswer].filter(pn => allPlanNumbers.has(pn))
        : [];

    let mapAction = null;
    if (planNumbers.length > 0 && planNumbers.length <= 10) {
      mapAction = { type: 'fly_to_plans', planNumbers };
    } else if (detectedCity) {
      mapAction = { type: 'fly_to_city', cityName: detectedCity, planNumbers: planNumbers.slice(0, 30) };
    } else if (planNumbers.length > 10) {
      mapAction = { type: 'highlight_only', planNumbers: planNumbers.slice(0, 50) };
    }

    const latencyMs = Date.now() - startTime;

    emit('metadata', {
      planNumbers,
      mapAction,
      latencyMs,
      toolCount: toolCalls.length,
      suggestions,
      tokenUsage: usageMetadata ? {
        prompt: usageMetadata.promptTokenCount ?? 0,
        response: usageMetadata.candidatesTokenCount ?? 0,
        total: usageMetadata.totalTokenCount ?? 0,
      } : null,
    });

    emit('done', {});

    console.log(`[Chat] A: ${answer.slice(0, 100)}… | plans=${planNumbers.length} | action=${mapAction?.type ?? 'none'} | ${latencyMs}ms`);

    logChatRequest({
      question: message,
      answer,
      latencyMs,
      toolCalls,
      planNumbersFound: planNumbers.length,
      mapAction: mapAction?.type ?? null,
      historyLength: recentHistory.length,
      tokenUsage: usageMetadata ? {
        promptTokens: usageMetadata.promptTokenCount ?? 0,
        responseTokens: usageMetadata.candidatesTokenCount ?? 0,
        totalTokens: usageMetadata.totalTokenCount ?? 0,
      } : null,
    });

    res.end();
  } catch (err) {
    const latencyMs = Date.now() - startTime;
    console.error('[Chat] Error:', err);
    logChatError({
      question: message ?? '',
      error: err.message,
      latencyMs,
      historyLength: Array.isArray(history) ? history.length : 0,
    });
    emit('error', { message: err.message });
    res.end();
  }
});

export default router;
