// Shared helpers: classifying location, category, type, and screening out scams.

export const SAUDI_CITIES = [
  ["Riyadh", /riyadh|riyad|الرياض/i],
  ["Jeddah", /jeddah|jedda|jiddah|جدة|جده/i],
  ["Makkah", /makkah|mecca|مكة/i],
  ["Madinah", /madinah|medina|المدينة/i],
  ["Dammam", /dammam|الدمام/i],
  ["Khobar", /khobar|al-khobar|الخبر/i],
  ["Dhahran", /dhahran|الظهران/i],
  ["Jubail", /jubail|الجبيل/i],
  ["Al Ahsa", /ahsa|hofuf|hasa|الأحساء|الاحساء/i],
  ["Qatif", /qatif|القطيف/i],
  ["Yanbu", /yanbu|ينبع/i],
  ["Taif", /taif|الطائف/i],
  ["Tabuk", /tabuk|تبوك/i],
  ["Abha", /abha|أبها|ابها/i],
  ["Khamis Mushait", /khamis/i],
  ["Jazan", /jazan|jizan|جازان/i],
  ["Najran", /najran|نجران/i],
  ["Hail", /\bhail\b|ha'il|حائل/i],
  ["Buraidah", /buraid|qassim|القصيم|بريدة/i],
  ["Al Kharj", /kharj|الخرج/i],
  ["NEOM", /neom|نيوم/i],
  ["KAEC / Rabigh", /kaec|king abdullah economic|rabigh/i],
  ["Al Ula", /al ?ula|العلا/i],
  ["Thuwal (KAUST)", /thuwal|kaust/i],
];

const SAUDI_RE = /saudi|ksa\b|kingdom of saudi|السعودية|المملكة/i;
const GULF_RE = /united arab emirates|\buae\b|dubai|abu dhabi|sharjah|ajman|ras al|qatar|doha|kuwait|bahrain|manama|\boman\b|muscat|الإمارات|دبي|أبوظبي|قطر|الدوحة|الكويت|البحرين|عمان|مسقط/i;
const REMOTE_RE = /remote|anywhere|worldwide|work from home|wfh|عن بعد/i;

export function classifyLocation(locText = "", remoteFlag = false) {
  const text = String(locText || "");
  // "Remote — <long list of countries>" is open to many countries, not a Saudi or Gulf job.
  if (remoteFlag && (text.match(/,/g) || []).length >= 3) return { region: "REMOTE", city: null };
  let city = null;
  for (const [name, re] of SAUDI_CITIES) if (re.test(text)) { city = name; break; }
  if (city || SAUDI_RE.test(text)) return { region: "SA", city };
  if (GULF_RE.test(text)) return { region: "GULF", city: null };
  if (remoteFlag || REMOTE_RE.test(text)) return { region: "REMOTE", city: null };
  return { region: "INTL", city: null };
}

const CATEGORIES = [
  ["Software & IT", /software|developer|programmer|devops|\bdata\b|\bit\b|cloud|cyber|security engineer|front.?end|back.?end|full.?stack|\bqa\b|test automation|\bsre\b|network|system(s)? admin|machine learning|\bml\b|\bai\b|web|mobile|android|\bios\b|database|platform engineer|infrastructure|technical support|helpdesk|help desk|solutions architect|blockchain|برمج|مطور|تقنية/i],
  ["Engineering", /civil|mechanical|electrical|chemical|petroleum|structural|\bhse\b|safety|maintenance|technician|site engineer|project engineer|process engineer|hvac|mep\b|instrument|construction|surveyor|architect\b|piping|reservoir|drilling|engineer|هندس|مهندس/i],
  ["Education", /teacher|lecturer|professor|tutor|instructor|education|curriculum|teaching|academic|معلم|محاضر/i],
  ["Sales", /sales|account executive|business development|account manager|\bbdr\b|\bsdr\b|merchandis|مبيعات/i],
  ["Marketing & Media", /marketing|\bseo\b|content|social media|brand|communications|\bpr\b|copywriter|journalist|editor|media|growth|تسويق/i],
  ["Finance & Accounting", /accountant|accounting|finance|financial|audit|\btax\b|treasury|controller|payroll|bank|credit|actuar|investment|محاسب|مالي/i],
  ["Human Resources", /\bhr\b|human resources|recruit|talent|people (partner|ops|operations)|موارد بشرية|توظيف/i],
  ["Customer Service", /customer|support (agent|specialist|representative)|call cent|service representative|receptionist|front desk|client service|خدمة العملاء/i],
  ["Design & Creative", /designer|\bux\b|\bui\b|graphic|creative|artist|illustrat|animator|video|photograph|تصميم|مصمم/i],
  ["Admin & Office", /admin|assistant|secretary|office|coordinator|clerk|data entry|executive assistant|إداري|سكرتير/i],
  ["Operations & Logistics", /operations|logistic|supply chain|warehouse|driver|delivery|procurement|purchas|inventory|transport|fleet|shipping|courier|planner|لوجست|مشتريات|سائق/i],
  ["Legal & Compliance", /legal|lawyer|counsel|compliance|paralegal|attorney|قانون|محامي/i],
  ["Hospitality & Retail", /hotel|chef|cook|restaurant|barista|retail|store|cashier|hospitality|tourism|waiter|housekeep|guest|فندق|مطعم/i],
  ["Management", /manager|director|head of|\bvp\b|vice president|chief|lead\b|مدير/i],
];

export function classifyCategory(title = "", hint = "") {
  const t = `${title}`;
  for (const [name, re] of CATEGORIES) if (re.test(t)) return name;
  const h = `${hint}`;
  for (const [name, re] of CATEGORIES) if (h && re.test(h)) return name;
  return "Other";
}

export function classifyType(...hints) {
  const h = hints.filter(Boolean).join(" ").toLowerCase();
  if (/intern|trainee|graduate program|co-op|تدريب/.test(h)) return "Internship";
  if (/part.?time|دوام جزئي/.test(h)) return "Part-time";
  if (/contract|contractor|freelance|temporary|temp\b|fixed.?term|consultan/.test(h)) return "Contract";
  return "Full-time";
}

// ---- Scam screening -------------------------------------------------------

const BAD_LINK = /(wa\.me|whatsapp|t\.me\/|telegram|bit\.ly|tinyurl|cutt\.ly|goo\.gl|forms\.gle|docs\.google\.com\/forms|linktr\.ee|mailto:)/i;
const BAD_TEXT = [
  /registration fee|processing fee|application fee|training fee|security deposit|refundable deposit/i,
  /pay (a |the )?(small )?fee|pay to apply|upfront (payment|fee)|send (us )?money|western union|moneygram|gift card/i,
  /visa (processing )?(fee|charges) (is|are|will be) (paid|borne) by (the )?candidate/i,
  /earn \$?\d{3,}[^.]{0,20}(per|a) (day|week) (from home)?|get rich|be your own boss|unlimited earning/i,
  /crypto (trading|investment) (opportunity|signals)|forex signals|binary options|\bmlm\b|network marketing|pyramid/i,
  /no (interview|experience) (needed|required)[^.]{0,40}(\$|usd|sar)\s?\d{3,}/i,
  /contact (us )?(on|via) (whatsapp|telegram)|whatsapp (only|me)|telegram (only|me)/i,
  /رسوم (تسجيل|اشتراك|معالجة)|ادفع|تحويل مبلغ|مبلغ تأمين|للتواصل واتساب/,
];

export function looksLikeScam(job, extraText = "") {
  if (!job.u || !/^https:\/\//i.test(job.u)) return "no secure apply link";
  if (BAD_LINK.test(job.u)) return "chat/short/form link instead of an application page";
  if (!job.t || job.t.length < 3 || job.t.length > 160) return "missing or odd title";
  if (!job.c || job.c.length < 2) return "no company named";
  const text = `${job.t} ${job.c} ${extraText}`;
  for (const re of BAD_TEXT) if (re.test(text)) return `scam pattern: ${re.source.slice(0, 40)}`;
  if (/!!!|\$\$\$|💰|🤑/.test(job.t)) return "spam-style title";
  return null;
}

export function stripHtml(s = "") {
  return String(s).replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

export function toDate(v) {
  if (v === null || v === undefined || v === "") return null;
  let d;
  if (typeof v === "number") d = new Date(v < 1e12 ? v * 1000 : v);
  else d = new Date(v);
  if (isNaN(d)) return null;
  return d.toISOString().slice(0, 10);
}

// Medical and nursing jobs are left out of Director Jobs entirely. Jobs at hospitals or health companies that
// are not clinical (IT, engineering, finance, admin, sales...) stay in.
const CLINICAL = /\b(nurse|nurses|nursing|midwi\w*|physician|doctor|surgeon|surgical|dentist|dental (assistant|hygienist|technician)|orthodont\w*|pharmacist|pharmacy (technician|assistant)|therapist|physiotherap\w*|physical therap\w*|occupational therap\w*|speech (therap\w*|patholog\w*)|respiratory therap\w*|radiograph\w*|radiolog\w*|sonograph\w*|ultrasound technolog\w*|mri technolog\w*|x-ray technician|laboratory technician|lab technician|medical (officer|assistant|technologist|laboratory|doctor|director|practitioner)|clinical (specialist|instructor|pharmacist|nurse|psycholog\w*|dietitian)|paramedic|emt|caregiver|anesthe\w*|cardiolog\w*|oncolog\w*|pediatrician|paediatrician|psychiatr\w*|obstetric\w*|gyn(a)?ecolog\w*|dermatolog\w*|optometr\w*|audiolog\w*|phlebotom\w*|dietitian|nutritionist|resident (physician|doctor)|general practitioner|gp|consultant (physician|surgeon|in \w+ medicine)|specialist (physician|in \w+ medicine)|internal medicine|emergency medicine|family medicine|icu|intensive care)\b|تمريض|ممرض|ممرضة|طبيب|طبيبة|صيدلي|أخصائي علاج|اخصائي علاج|فني مختبر|فني أشعة|أخصائي أشعة|علاج طبيعي/i;
const TECH_OVERRIDE = /software|developer|programmer|data (engineer|analyst|scientist)|information technology|\bit (support|specialist|engineer|manager|officer|analyst)|cyber|network|devops|cloud|system(s)? (administrator|analyst|engineer)|informatics|biomedical engineer|برمج|تقنية المعلومات/i;

export function isClinical(title = "") {
  if (/nurs|ممرض|تمريض/i.test(title)) return true; // anything nursing, including nursing informatics
  return CLINICAL.test(title) && !TECH_OVERRIDE.test(title);
}
